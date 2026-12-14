"""Decode the actual partial and complete DWGs, then measure each result with ezdxf."""
import hashlib
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile
import ezdxf

repo, service, drawings, delivery = map(Path, sys.argv[1:5])
records = json.loads((drawings / 'index.json').read_bytes())
by_name = {row['name']:row for row in records}
sha = lambda data: hashlib.sha256(data).hexdigest()
def semantic(doc):
    assert doc.units == 4
    def point(v): return tuple(round(c,4) for c in v)
    def text(v): return re.sub(r'\\U\+([0-9A-Fa-f]{4})',lambda m:chr(int(m.group(1),16)),v)
    entities = []
    for ent in doc.modelspace():
        if ent.dxftype() == 'LINE':
            entities.append(('LINE',ent.dxf.layer,point(ent.dxf.start),point(ent.dxf.end)))
        elif ent.dxftype() == 'TEXT':
            entities.append(('TEXT',ent.dxf.layer,point(ent.dxf.insert),round(ent.dxf.height,4),text(ent.dxf.text)))
        else:
            raise AssertionError(ent.dxftype())
    return entities
summary=[]
for name,expected in [('cancelled-drawings.zip',1),('complete-drawings.zip',4)]:
    with ZipFile(delivery / name) as z, tempfile.TemporaryDirectory() as temp:
        assert z.testzip() is None
        m=json.loads(z.read('manifest.json'));assert m['converted']==expected and m['cancelled']==(expected==1)
        assert len(m['failed']) == 4-expected
        for entry in m['failed']:
            assert entry['status'] in ('cancelled','not-executed') and entry['sourceSHA256']==by_name[entry['name']]['sha256']
        reports=[json.loads(z.read(f)) for f in z.namelist() if f.startswith('reports/')]
        assert len(reports)==len([f for f in z.namelist() if f.startswith('dwg/')])==expected
        selected=[]
        for r in reports:
            src=r['source']['name'];ref=by_name[src];stem=next(f[4:-4] for f in z.namelist() if f.startswith('dwg/') and f.endswith('-'+src[:-4]+'.dwg'))
            output=z.read('dwg/'+stem+'.dwg');assert output[:6].decode('ascii')==r['output']['signature']=='AC1032' and sha(output)==r['output']['sha256']
            raw=z.read('source/'+stem+'.dxf');assert sha(raw)==ref['sha256'] and raw==(drawings/src).read_bytes()
            folder=Path(temp);dwg=folder/'sheet.dwg';dwg.write_bytes(output)
            decoded=folder/'decoded.dxf'
            subprocess.run(['node',str(repo/'docs/work-packages/WP-016/ctr-ramp-change-20261210/dwg.mjs'),str(repo/'dist'),str(dwg),str(decoded),str(folder/'decode.json')],check=True,capture_output=True)
            actual=semantic(ezdxf.readfile(decoded));source=semantic(ezdxf.readfile(drawings/src));assert actual==source
            scene=json.loads((service/ref['sourceFile']).read_bytes())['scene']
            obj=next(o for o in scene['objects'] if o['id']==ref['objectId'])
            lines=[item for item in actual if item[:2]==('LINE','TA_SYSTEM')]
            assert len(lines)==len(obj['geometry']['points'])-1
            for line,a,b in zip(lines,obj['geometry']['points'][:-1],obj['geometry']['points'][1:],strict=True):
                for pos,pt in zip(line[2:],(a,b),strict=True):
                    assert math.dist(pos[:2],[v*1000 for v in pt])<0.003
            gauge=next(item for item in actual if item[:2]==('LINE','TA_GEOMETRY'))
            assert abs(math.dist(gauge[2],gauge[3])-obj['geometry']['width']*1000)<0.003
            selected.append({'name':src,'entityCount':len(actual),'widthMM':round(math.dist(gauge[2],gauge[3]),3),'originalDXF':ref['sha256'],'decodedDWG':sha(output)})
        summary.append({'archive':name,'published':selected,'unpublished':m['failed'],'sha256':sha((delivery/name).read_bytes())})
assert summary[0]['published'][0]['name']==summary[1]['published'][0]['name']
print(json.dumps(summary,indent=2,ensure_ascii=False))
