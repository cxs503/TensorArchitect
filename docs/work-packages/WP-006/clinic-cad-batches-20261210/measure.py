import json,hashlib,math,subprocess,sys
from pathlib import Path
from zipfile import ZipFile
from collections import Counter
import ezdxf,fitz
from shapely.geometry import LineString
from shapely.ops import polygonize

root,tools,librecad,basis_file=map(Path,sys.argv[1:5])
basis=json.loads(basis_file.read_bytes())
def sha(b):return hashlib.sha256(b).hexdigest()
def run(args,log):
    with log.open('w') as f:subprocess.run(args,check=True,stdout=f,stderr=subprocess.STDOUT)
def measure(doc,factor):
    group=doc.modelspace().query('LINE[layer=="TA_GEOMETRY"]')
    segments=[LineString([tuple(e.dxf.start)[:2],tuple(e.dxf.end)[:2]]) for e in group]
    polygon,=polygonize(segments)
    b=polygon.bounds
    return polygon.area*(factor/1000)**2, [b[2]-b[0],b[3]-b[1]],b
def text_and_geometry(doc):
    items=[]
    for e in doc.modelspace():
        if e.dxf.layer=='TA_REVIEW':continue
        if e.dxftype()=='TEXT':v=(tuple(e.dxf.insert),e.dxf.text,e.dxf.height,e.dxf.get('rotation',0))
        elif e.dxftype()=='LINE':v=(tuple(e.dxf.start),tuple(e.dxf.end))
        else:raise ValueError(e.dxftype())
        items.append((e.dxftype(),e.dxf.layer,v))
    return Counter(items)
def lengths(page):
    for s in page.get_drawings():
        for x in s['items']:
            if x[0]=='l':yield abs(x[2]-x[1])*25.4/72
            elif x[0]=='re':yield x[1].width*25.4/72;yield x[1].height*25.4/72
results=[]
for origin in json.loads((root/'origins.json').read_bytes()):
    ed=origin['edition'];p=root/ed;received=p/'review';received.mkdir(exist_ok=True)
    with ZipFile(p/'production.zip') as production,ZipFile(p/'production-DWG.zip') as full,ZipFile(p/'cad-batch-001-DWG.zip') as batch:
        sheets=json.loads(production.read('drawing-index.json'));primary=next(sheet for sheet in sheets if sheet['title'].endswith('吊顶完成面平面'))
        manifest=json.loads(batch.read('manifest.json'));fm=json.loads(full.read('manifest.json'))
        assert manifest['sourceArchive']['sha256']==origin['automaticCADBatchSHA256'] and fm['sourceArchive']['sha256']==sha((p/'production.zip').read_bytes())
        assert manifest['sourceArchive']['workspaceSHA256']==fm['sourceArchive']['workspaceSHA256']==origin['workspaceSHA256']
        assert manifest['sourceArchive']['sourceDrawingIndexSHA256']==origin['drawingIndexSHA256']
        names=[item['name'] for item in manifest['files'] if item['name'].startswith('dwg/')]
        assert len(names)==manifest['converted']==fm['converted']==5 and not manifest['failed'] and not fm['failed']
        paired=[]
        for n in names:
            blob=batch.read(n);assert full.read(n)==blob
            report=json.loads(batch.read(n.replace('dwg/','reports/').replace('.dwg','.json')))
            assert report['output']['sha256']==sha(blob) and report['source']['sha256']==sha(production.read(report['source']['originalArchivePath']))
            assert report['conversionError']==report['readbackError']==0 and all(row['passed'] for row in report['comparison']['checks']+report['viewChecks'])
            paired.append({'sourcePath':report['source']['originalArchivePath'],'nativeSHA256':sha(blob),'entities':report['entityCount']})
            if report['source']['originalArchivePath']==primary['dxf']:(received/'ceiling.dwg').write_bytes(blob)
        run([tools/'dwg2dxf','-y','-o',received/'native.dxf',received/'ceiling.dwg'],received/'native.log')
        doc=ezdxf.readfile(received/'native.dxf');assert doc.units==4
        factor=primary['sourceReferences'][0]['scale'];assert factor==25
        source_entities=text_and_geometry(doc);area,sides,b=measure(doc,factor);assert math.isclose(area,basis['geometryAreaM2'],abs_tol=2e-5)
        doc.layers.new('TA_REVIEW',dxfattribs={'color':3});ms=doc.modelspace()
        ms.add_line((b[0],b[1]+3),(b[2],b[1]+3),dxfattribs={'layer':'TA_REVIEW'})
        ms.add_text('2C06  CHECK  %.4f m2'%area,dxfattribs={'height':1.9,'insert':(b[0]+2,b[1]+4),'layer':'TA_REVIEW'})
        doc.saveas(received/'edited.dxf')
        run([tools/'dxf2dwg','--as','r2018','-y','-o',received/'edited.dwg',received/'edited.dxf'],received/'save.log')
        run([tools/'dwg2dxf','-y','-o',received/'reopened.dxf',received/'edited.dwg'],received/'reopen.log')
        final=ezdxf.readfile(received/'reopened.dxf');assert final.units==4 and text_and_geometry(final)==source_entities and len(final.modelspace().query('*[layer=="TA_REVIEW"]'))==2
        assert measure(final,factor)==(area,sides,b)
        audit=final.audit();assert not audit.errors and not audit.fixes
        if 'noto-sans-sc' not in final.styles:final.styles.new('noto-sans-sc',dxfattribs={'font':'noto-sans-sc'})
        final.styles.get('noto-sans-sc').dxf.font='noto-sans-sc'
        for e in final.modelspace().query('TEXT'):e.dxf.style='noto-sans-sc';e.dxf.lineweight=13
        final.saveas(received/'plot.dxf')
        run([librecad,'dxf2pdf','-c','-p','420x297','-s','1','-o',received/'A3.pdf',received/'plot.dxf'],received/'print.log')
        with fitz.open(received/'A3.pdf') as book:
            page=book[0];assert len(book)==1 and abs(page.rect.width*25.4/72-420)<0.5
            drawn=list(lengths(page));assert len(drawn)>10 and all(any(abs(n-v)<0.2 for n in drawn) for v in sides)
        results.append({**origin,'pairedDWG':paired,'sheet':primary['title'],'modelScale':factor,'sheetWidthsMM':sides,'actualRoomDimensionsM':[s*factor/1000 for s in sides],'ceilingAreaM2':area,'referenceIFCAreaM2':basis['geometryAreaM2'],'retainedEntities':sum(source_entities.values()),'markupCount':2,'printPDF':sha((received/'A3.pdf').read_bytes()),'writerWarnings':[l for l in (received/'save.log').read_text().splitlines() if l.startswith('Warning:')],'professionalSignoff':False})
(root/'measurements.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
