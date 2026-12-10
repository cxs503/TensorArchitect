"""Print and read back true plan projections of the four source IFC candidates."""
import hashlib, json, sys
from pathlib import Path

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import matplotlib
matplotlib.use('Agg')
from matplotlib import pyplot as plt
from matplotlib.font_manager import FontProperties
import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union

def project(model, guid, settings):
    obj=model.by_guid(guid)
    shape=ifcopenshell.geom.create_shape(settings,obj)
    verts=np.array(shape.geometry.verts).reshape(-1,3)
    faces=np.array(shape.geometry.faces).reshape(-1,3)
    triangles=[Polygon(verts[f,:2]) for f in faces]
    return unary_union([t for t in triangles if t.area>1e-10])

def parts(geometry):
    return list(geometry.geoms) if geometry.geom_type=='MultiPolygon' else [geometry]

def main(folder,out):
    source=json.loads((folder/'equipment-review.json').read_bytes())
    settings=ifcopenshell.geom.settings();settings.set('use-world-coords',True)
    plan={};room={};meta={}
    for name,group,code in [('Electrical','electricalOccurrences','E'), ('HVAC','hvacOccurrences','H')]:
        path=folder/('Clinic_'+name+'.ifc')
        assert hashlib.sha256(path.read_bytes()).hexdigest()==source['sources'][path.name]['sha256']
        model=ifcopenshell.open(str(path))
        for tag,row in source[group].items():
            layer=code+tag[-1];plan[layer]=project(model,row['identifier'],settings);meta[layer]=row
        room[code]=project(model,row['spaceGuid'],settings)
    plan['ROOM_E']=room['E'];plan['ROOM_H']=room['H']
    delta=room['E'].symmetric_difference(room['H']).area
    assert delta<1e-6
    doc=ezdxf.new('R2013');doc.units=6;ms=doc.modelspace()
    for layer,g in plan.items():
        doc.layers.new(layer,dxfattribs={'color':8 if layer.startswith('ROOM') else 5 if layer.startswith('E') else 1})
        for poly in parts(g):
            for ring in [poly.exterior,*poly.interiors]:
                ms.add_lwpolyline(list(ring.coords)[:-1],close=True,dxfattribs={'layer':layer})
        if layer in meta:
            q=g.centroid
            ms.add_text(layer+'  '+meta[layer]['occurrenceMark']+'  #'+str(meta[layer]['id']),
                        dxfattribs={'height':.16,'layer':layer}).set_placement((q.x,q.y+(.3 if layer[0]=='E' else -.3)))
    dxf=out/'equipment-plan.dxf';doc.saveas(dxf)
    reread=ezdxf.readfile(dxf);assert reread.units==6
    for layer,g in plan.items():
        rings=[Polygon(e.get_points('xy')) for e in reread.modelspace().query('LWPOLYLINE') if e.dxf.layer==layer]
        reconstructed=Polygon()
        for ring in rings:reconstructed=reconstructed.symmetric_difference(ring)
        assert reconstructed.symmetric_difference(g).area<1e-7
    distances={str(i):plan['E'+str(i)].centroid.distance(plan['H'+str(i)].centroid) for i in (1,2)}
    font=FontProperties(fname='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
    fig=plt.figure(figsize=(420/25.4,297/25.4))
    def text(x,y,words,size=12,color='#17323B'):
        fig.text(x,y,words,fontproperties=font,fontsize=size,color=color,va='top')
    text(.055,.955,'诊所机房 2D05  ·  空调机组标识核对',24)
    text(.055,.897,'设备核对图  /  资料修订 '+str(source['sourceRevision'])+'  /  A3 横向  /  平面 1∶100（按原尺寸打印）',12)
    # At 1:100 each metre takes 10 mm on the page.
    ax=fig.add_axes([.07,.14,210/420,200/297]);ax.set_aspect('equal')
    center=room['E'].bounds;cx=(center[0]+center[2])/2;cy=(center[1]+center[3])/2
    ax.set_xlim(cx-10.5,cx+10.5);ax.set_ylim(cy-10,cy+10);ax.set_axis_off()
    for poly in parts(room['E']):
        x,y=poly.exterior.xy;ax.fill(x,y,color='#F4F7F6',edgecolor='#7D8A89',linewidth=1.1)
        for inner in poly.interiors:
            x,y=inner.xy;ax.fill(x,y,color='white',edgecolor='#7D8A89')
    for code in ['E1','H1','E2','H2']:
        g=plan[code]; color='#145C75' if code.startswith('E') else '#AB5526'
        for poly in parts(g):
            x,y=poly.exterior.xy;ax.plot(x,y,color=color,ls='-' if code.startswith('E') else '--',lw=1.8)
        ax.text(g.centroid.x,g.centroid.y+(.47 if code.startswith('E') else -.47),code+'   '+meta[code]['occurrenceMark'],
                ha='center',va='center',fontsize=10,fontweight='bold',color=color)
    xbar=cx-6.8;ybar=cy-9.4;ax.plot([xbar,xbar+5],[ybar,ybar],color='#17323B',lw=2)
    ax.text(xbar,ybar+.27,'0',fontsize=8);ax.text(xbar+5,ybar+.27,'5 m',ha='right',fontsize=8)
    text(.60,.79,'工作簿指向哪个对象',16)
    text(.60,.73,'设计表第 16 行与移交表第 7 行的 AHU-1\n均指向 E2。该构件在电气 IFC 中标为 AHU-2。',11)
    text(.60,.63,'电气模型（实线） / 暖通模型（虚线）',14)
    for i,key in enumerate(['E1','H1','E2','H2']):
        r=meta[key];text(.60,.575-i*.047,f"{key}    {r['occurrenceMark']}    #{r['id']}    {r['class']}",10)
    text(.60,.36,'同名标记的平面中心距离',14)
    text(.60,.30,f"AHU-1   {distances['1']:.3f} m       AHU-2   {distances['2']:.3f} m",11)
    text(.60,.22,'两个模型的机房投影边界一致。各设备保留\n其原始坐标、类别与编号。现场对应关系待核。',10)
    text(.055,.075,'来源为 buildingSMART 公开诊所电气和暖通 IFC。范围为对象识别及原始几何核对。',9)
    fig.savefig(out/'equipment-plan.pdf');plt.close(fig)
    return {'roomSymmetricDifferenceSqM':delta,'sameMarkCenterDistanceM':distances,
            'sameElectricalModelCenterDistanceM':plan['E1'].centroid.distance(plan['E2'].centroid),
            'dxfReadbackLayers':list(plan),'printScale':100,'geometryUnit':'metre','issuedDesignChange':False}

if __name__=='__main__':
    src,out=map(Path,sys.argv[1:])
    (out/'geometry.json').write_text(json.dumps(main(src,out),indent=2)+'\n')
