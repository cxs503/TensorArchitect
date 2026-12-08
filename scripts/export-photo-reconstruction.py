"""Create editable Rhino geometry and a review drawing book from one JS snapshot.

Usage:
  python scripts/export-photo-reconstruction.py --project input.json --out output
  Add --render for actual Blender renders and --photos DIRECTORY for a private
  evidence appendix. Photos are never copied into the public platform by this tool.
"""
from __future__ import annotations
import argparse
import hashlib
import io
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def rgb(color):
    if isinstance(color, str):
        value = color.lstrip('#')
        return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4)) + (255,)
    vals = color[:3]
    return tuple(round(v * 255 if max(vals) <= 1 else v) for v in vals) + (255,)


def rhino_export(model, project, destination):
    import numpy as np
    import rhino3dm as r
    import trimesh
    doc = r.File3dm()
    doc.Settings.ModelUnitSystem = r.UnitSystem.Millimeters
    doc.Settings.ModelAbsoluteTolerance = 0.01
    doc.Settings.ModelAngleToleranceRadians = math.radians(0.1)
    doc.ApplicationName = 'TensorArchitect photo reconstruction'
    doc.ApplicationDetails = 'Parametric reconstruction hypothesis; not for construction.'
    doc.Strings['project_snapshot'] = json.dumps(project, ensure_ascii=False)
    doc.Strings['construction_ready'] = 'false'
    doc.Strings['units'] = 'mm'
    layers = {}
    rows = []
    for item in model['objects']:
        vertices = np.asarray(item['vertices'], dtype=float)
        faces = np.asarray(item['faces'], dtype=int)
        tm = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
        if not tm.is_watertight or not tm.is_winding_consistent or tm.volume <= 0:
            raise ValueError('Invalid or inverted source solid: ' + item['id'])
        kind = item['kind']
        if kind not in layers:
            layer = r.Layer()
            layer.Name, layer.Color = kind, rgb(item.get('color', '#999999'))
            layers[kind] = doc.Layers.Add(layer)
        attr = r.ObjectAttributes()
        attr.Name, attr.LayerIndex = item['id'], layers[kind]
        attr.ObjectColor = rgb(item.get('color', '#999999'))
        attr.SetUserString('semantic_kind', kind)
        attr.SetUserString('label', item.get('name', item['id']))
        attr.SetUserString('dimension_status', 'See source parameter evidence; not surveyed')
        attr.SetUserString('construction_ready', 'false')
        primitive = item.get('solid', {})
        geometry = None
        mode = 'faceted-brep'
        if primitive.get('type') == 'extrusion':
            points = np.asarray(primitive['profile'], dtype=float)
            vector = np.asarray(primitive['vector'], dtype=float)
            edge = points[1] - points[0]
            edge /= np.linalg.norm(edge)
            normal = None
            for point in points[2:]:
                candidate = np.cross(edge, point-points[0])
                if np.linalg.norm(candidate)>1e-7:
                    normal=candidate/np.linalg.norm(candidate)
                    break
            if normal is None:
                raise ValueError('Degenerate source extrusion profile')
            if np.dot(vector,normal)<0:
                normal=-normal
            height=float(np.dot(vector,normal))
            vertical = np.cross(normal, edge)
            # Keep a shear prism exact: create a proper solid first, then shear
            # its BRep. Mesh-to-BRep leaves unset edge tolerances in rhino3dm 8.x.
            planar = height>1e-7 and np.max(np.abs((points - points[0]) @ normal)) < 1e-7
            if planar:
                coordinates = [(float(np.dot(p-points[0], edge)), float(np.dot(p-points[0], vertical))) for p in points]
                area2 = sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(coordinates, coordinates[1:]+coordinates[:1]))
                if area2 < 0:
                    coordinates.reverse()
                local = [r.Point3d(x,y,0) for x,y in coordinates]
                local.append(local[0])
                curve = r.PolylineCurve(local)
                ext = r.Extrusion.CreateWithPlane(curve, r.Plane.WorldXY(), float(height), True)
                if ext and ext.IsValid:
                    perpendicular=np.linalg.norm(vector-normal*height)<1e-7
                    if perpendicular:
                        plane = r.Plane(r.Point3d(*points[0]), r.Vector3d(*edge), r.Vector3d(*vertical))
                        ext.Transform(r.Transform.PlaneToPlane(r.Plane.WorldXY(), plane))
                        if ext.IsSolid:
                            geometry, mode = ext, 'native-extrusion'
                    else:
                        transform=r.Transform.Identity()
                        matrix=np.eye(4);matrix[:3,0]=edge;matrix[:3,1]=vertical
                        matrix[:3,2]=vector/height;matrix[:3,3]=points[0]
                        for row in range(4):
                            for col in range(4):
                                setattr(transform,'M'+str(row)+str(col),float(matrix[row,col]))
                        brep=ext.ToBrep(True)
                        if brep and brep.Transform(transform):
                            geometry,mode=brep,'native-sheared-brep'
        if geometry is None:
            mesh = r.Mesh()
            for p in vertices:
                mesh.Vertices.Add(*p)
            for f in faces:
                mesh.Faces.AddFace(*[int(i) for i in f])
            mesh.Normals.ComputeNormals()
            mesh.Compact()
            geometry = r.Brep.CreateFromMesh(mesh, True)
        if geometry is None or not geometry.IsValid or not geometry.IsSolid:
            raise ValueError('Rhino solid creation failed: ' + item['id'])
        box = geometry.GetBoundingBox()
        actual = np.array([[box.Min.X,box.Min.Y,box.Min.Z],[box.Max.X,box.Max.Y,box.Max.Z]])
        expected = np.array([vertices.min(axis=0),vertices.max(axis=0)])
        error = float(np.abs(actual-expected).max())
        if error > 0.02:
            raise ValueError('Rhino source bounds mismatch: ' + item['id'])
        if mode == 'native-extrusion':
            doc.Objects.AddExtrusion(geometry, attr)
        else:
            doc.Objects.AddBrep(geometry, attr)
        rows.append({'id':item['id'],'kind':kind,'geometry':mode,'sourceMeshClosed':True,
                     'sourceVolumeMm3':float(tm.volume),'maximumBoundsDifferenceMm':error})
    if not doc.Write(str(destination), 7):
        raise ValueError('Writing Rhino archive failed')
    reread = r.File3dm.Read(str(destination))
    if not reread or len(reread.Objects) != len(rows) or reread.Settings.ModelUnitSystem != r.UnitSystem.Millimeters:
        raise ValueError('Rhino archive readback failed')
    if any(not obj.Geometry.IsValid or not obj.Geometry.IsSolid for obj in reread.Objects):
        raise ValueError('Rhino readback contains invalid or open geometry')
    return {'executed':True,'library':'rhino3dm','libraryVersion':r.__version__,
            'fileVersion':7,'units':'mm','objects':rows,'objectCount':len(rows),
            'nativeExtrusions':sum(x['geometry']=='native-extrusion' for x in rows),
            'archiveReadback':'passed','rhinoDesktopOpened':False,'constructionReady':False}


def drawing_book(output, project, photos):
    import cairosvg
    import fitz
    from reportlab.pdfgen import canvas
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.lib.utils import ImageReader
    from PIL import Image
    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    width, height = 1190.55, 841.89  # A3 landscape, points
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(width,height))
    c.setTitle('楼梯照片重建与复测图 | TensorArchitect')
    dark, green, amber = '#213b36', '#176457', '#9c5c19'

    def text(x, y, value, size=12, color=dark):
        c.setFont('STSong-Light', size)
        c.setFillColor(color)
        c.drawString(x,y,str(value))

    def wrap(value, x, y, line_width, size=12, leading=20, color=dark):
        line = ''
        for character in str(value):
            if character == '\n' or pdfmetrics.stringWidth(line+character, 'STSong-Light', size) > line_width:
                text(x,y,line,size,color)
                line, y = '', y-leading
            if character != '\n':
                line += character
        if line:
            text(x,y,line,size,color)
            y -= leading
        return y

    def base(title, number, subtitle):
        c.setFillColor('#fbfaf7');c.rect(0,0,width,height,fill=1,stroke=0)
        c.setStrokeColor('#d4dbd4');c.line(40, height-91,width-40,height-91)
        text(40,height-42,'TENSOR / ARCHITECT',12,green)
        text(40,height-72,title,24)
        text(width-290,height-47,number,12,green)
        text(40,37,subtitle,10)
        text(width-360,37,'照片重建复测版 · 未经施工审签',11,amber)

    base('楼梯照片重建与复测图', '案例 01 / 审阅交付', '2026-12-08 · 由同一参数化模型生成 · 图纸单位 mm')
    render = output/'stair-overview.png'
    if render.exists():
        c.drawImage(ImageReader(str(render)),35,150,760,570,preserveAspectRatio=True,anchor='c',mask='auto')
    y=height-133
    for title, body in [
        ('已复原的对象','双跑折返梯段、中间平台、中央实体墙、密竖杆栏杆、独立扶手与支承参考体。'),
        ('本版尺寸状态','整体尺度、踏步级数及结构厚度仍为建模假设。数字用于检验建模和出图流程，不代表现场测量。'),
        ('照片证据疑点','两张尺照的木格柜背景与楼梯总览不同，尚未确认同一部位。约40 mm只能登记为局部估读候选。'),
        ('交付目的','供建筑师检查形体、修改尺寸、补充测量与深化条件。配筋、锚固、焊缝及结构承载力没有从照片补造。')]:
        text(820,y,title,16,green);y-=29
        y=wrap(body,820,y,315,12,20)-22
    text(45,112,'真实模型渲染 / 非照片测量结果',12,amber)
    text(45,88,'可编辑 3DM · SketchUp 导入 DAE · 同源 DXF / SVG · 参数与证据清单',14)
    c.showPage()

    base('参数来源与现场补测', 'R-01 / 复测依据', '数值为当前模型快照；更新参数应重新生成全部三维与二维文件。')
    rows=list(project['parameters'].items())
    x0=45;y=height-125
    text(x0,y,'参数',12,green);text(245,y,'当前值',12,green);text(345,y,'证据状态',12,green)
    text(480,y,'来源',12,green);y-=23
    labels={'assumed':'模型暂定','photo-estimated':'照片估读','measured':'用户录入测量'}
    for key,p in rows:
        c.setStrokeColor('#e3e5de');c.line(x0,y-8,715,y-8)
        text(x0,y,key,10);text(245,y,p['value'],11)
        text(345,y,labels.get(p['status'],p['status']),11,amber if p['status']!='measured' else green)
        source=str(p.get('source',''))
        while pdfmetrics.stringWidth(source,'STSong-Light',9)>230 and len(source)>2:
            source=source[:-2]
        text(480,y,source,9);y-=27
    y=height-129
    for title,body in [
        ('P0 · 锁定几何尺度','1. 上下层完成面总高差与平台标高。\n2. 两跑各自准确踢面数量。\n3. 踏步进深、踏高和梯段净宽。\n4. 平台两个正交尺寸。\n5. 中央墙厚与墙端位置。'),
        ('P1 · 栏杆和构造','6. 栏杆顶高与独立扶手高度。\n7. 竖杆完整截面、净距与固定点。\n8. 梯段腰板、平台板与饰面厚度。\n9. 支承、栏杆底座和扶手支托定位。'),
        ('施工深化仍需输入','原图或现场探测、材料性能、荷载和用途、适用规范、连接设计及专业复核。照片不能确认隐蔽结构。'),
        ('图纸使用约定','本册为按页适配的复测审阅图，非固定打印比例。只采用已标注并核实的尺寸，不从屏幕或PDF量取实体尺寸。')]:
        text(770,y,title,15,green);y-=27
        y=wrap(body,770,y,365,11,20)-21
    c.showPage()

    photo_entries=[]
    if photos:
        for evidence in project.get('evidence',[]):
            candidate=photos / evidence.get('fileName','')
            if evidence.get('kind')=='photo' and candidate.is_file() and candidate.suffix.lower() in ('.jpg','.jpeg','.png'):
                # Prevent evidence names from escaping the explicitly selected folder.
                if candidate.resolve().parent != photos.resolve():
                    raise ValueError('Photo evidence must be directly in the selected directory')
                if evidence.get('sha256') and sha(candidate)!=evidence['sha256']:
                    raise ValueError('Photo evidence hash mismatch')
                photo_entries.append((evidence,candidate))
    if photo_entries:
        for start in range(0,len(photo_entries),8):
            base('原始照片证据索引', 'E-'+str(start//8+1).zfill(2), '尺照归属尚未确认；图像本身没有提供全局尺度或隐蔽结构。')
            for i,(e,p) in enumerate(photo_entries[start:start+8]):
                col,row=i%4,i//4
                xx=45+col*282;yy=height-355-row*327
                im=Image.open(p);iw,ih=im.size
                boxw,boxh=255,219
                scale=min(boxw/iw,boxh/ih)
                c.drawImage(ImageReader(im),xx+(boxw-iw*scale)/2,yy,iw*scale,ih*scale)
                text(xx,yy-19,e['id']+' · '+p.name,8.6,green)
                wrap(e.get('description',''),xx,yy-40,257,10,16)
            c.showPage()
    c.save()
    book=fitz.open(stream=buf.getvalue(),filetype='pdf')
    views=[('plan','A-01','楼梯平面 / 参数化复测'),('elevation','A-02','梯段立面 / 参数化复测'),
           ('section','A-03','梯段剖面 / 未含配筋'),('railing','A-04','栏杆详图 / 未含锚固设计'),
           ('isometric','A-05','三维轴测 / 形体校核')]
    for view,code,title in views:
        source=(output/('stair-'+view+'.svg')).read_text()
        source=source.replace('font-family="sans-serif"','font-family="Noto Sans CJK SC"')
        source=source.replace('<svg ', '<svg style="font-family:Noto Sans CJK SC,sans-serif" ',1)
        data=cairosvg.svg2pdf(bytestring=source.encode())
        drawing=fitz.open(stream=data,filetype='pdf')
        frame_buf=io.BytesIO()
        c=canvas.Canvas(frame_buf,pagesize=(width,height))
        base(title,code,'单位 mm · 按页适配 / 非固定比例 · 推定尺寸须现场复核')
        c.save()
        frame=fitz.open(stream=frame_buf.getvalue(),filetype='pdf')
        frame[0].show_pdf_page(fitz.Rect(38,102,width-38,height-75),drawing,0,keep_proportion=True)
        book.insert_pdf(frame)
    path=output/'stair-drawings-review.pdf'
    book.save(path,garbage=4,deflate=True)
    checked=fitz.open(path)
    return {'pageCount':len(checked),'format':'A3 landscape','fixedPrintScale':False,
            'constructionReady':False,'source':'same SVG files exported by the shared JS geometry kernel'}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project',required=True,type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--render',action='store_true')
    parser.add_argument('--photos',type=Path)
    args=parser.parse_args()
    out=args.out.resolve();out.mkdir(parents=True,exist_ok=True)
    (out/'stair-independent-validation.json').write_text(json.dumps({'status':'export-in-progress','constructionReady':False})+'\n')
    subprocess.run(['node',str(ROOT/'scripts/export-photo-reconstruction.mjs'),'--project',str(args.project.resolve()),'--out',str(out)],check=True,capture_output=True,text=True)
    model=json.loads((out/'stair-model.json').read_text())
    project=json.loads((out/'stair-project.json').read_text())
    render_files=['stair-overview.png','stair-cutaway.png','stair-model.glb','stair-editable.blend','stair-render.json']
    if not args.render and any((out/name).exists() for name in render_files):
        try:
            render_record=json.loads((out/'stair-render.json').read_text())
            current_render=render_record.get('executed') is True and render_record.get('sourceSHA256')==sha(out/'stair-model.json')
        except (OSError,ValueError):
            current_render=False
        if not current_render:
            raise ValueError('Existing rendered assets do not match this model; use --render or a fresh output directory. No completed validation was written.')
    native=rhino_export(model,project,out/'stair-photo-reconstruction.3dm')
    if args.render:
        blender=shutil.which('blender')
        if not blender:
            raise RuntimeError('Blender is required for --render; no rendering was executed.')
        with (out/'blender-execution.log').open('w') as log:
            subprocess.run([blender,'-b','-t','4','--python',str(ROOT/'scripts/render-photo-reconstruction.py'),'--',str(out/'stair-model.json'),str(out)],stdout=log,stderr=subprocess.STDOUT,check=True)
    book=drawing_book(out,project,args.photos)
    import ezdxf
    dxf=ezdxf.readfile(out/'stair-drawings.dxf')
    audit=dxf.audit()
    if audit.has_errors or dxf.units!=4:
        raise ValueError('DXF independent readback failed')
    import collada
    dae=collada.Collada(str(out/'stair-model.dae'))
    if not dae.geometries:
        raise ValueError('COLLADA readback returned no geometry')
    report={'format':'tensorarchitect-photo-stair-independent-readback','executed':True,
            'sourceProjectSHA256':sha(out/'stair-project.json'),'nativeRhino':native,'pdf':book,
            'dxf':{'reader':'ezdxf','version':ezdxf.__version__,'auditErrors':len(audit.errors),'auditFixes':len(audit.fixes),'units':'mm','entities':len(dxf.modelspace())},
            'dae':{'reader':'pycollada','geometries':len(dae.geometries),'unitMeter':dae.assetInfo.unitmeter,'sketchUpDesktopOpened':False},
            'constructionReady':False,
            'files':{p.name:{'bytes':p.stat().st_size,'sha256':sha(p)} for p in sorted(out.iterdir()) if p.is_file() and p.name!='stair-independent-validation.json'}}
    (out/'stair-independent-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'status':'exported-and-read-back','objects':native['objectCount'],'nativeExtrusions':native['nativeExtrusions'],'pdfPages':book['pageCount'],'outputDirectory':str(out),'constructionReady':False}))


if __name__ == '__main__':
    main()
