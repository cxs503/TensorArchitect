"""Read exported native archives, DXF lines, IFC solids, and historical PDF signature independently."""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import argparse, hashlib, json, re, subprocess
import ezdxf, fitz, ifcopenshell, ifcopenshell.geom, ifcopenshell.util.shape

def sha(data):return hashlib.sha256(data).hexdigest()
def read(p):return json.loads(p.read_bytes())
def checked(r,expected):
    assert abs(r-expected)<1.e-7,(r,expected)
def archive(folder,live):
    with ZipFile(folder/'received-project.zip') as z:
        assert z.testzip() is None
        inv=json.loads(z.read('manifest.json')); d=json.loads(z.read('project-dossier.json'))
        idx=json.loads(z.read('source-files.json')); docs={f['id']:f for f in d['documents']}
        assert len(z.namelist())==len(set(z.namelist())) and set(z.namelist())=={'manifest.json'}|{f['name'] for f in inv['files']}
        assert not inv['engineeringApproved'] and (d['id'],d['sourceRevision'])==(inv['projectId'],inv['sourceRevision'])
        assert d==read(folder/'dossier.json')
        for f in inv['files']:
            b=z.read(f['name']); assert (len(b),sha(b))==(f['bytes'],f['sha256'])
        for row in idx:
            b=z.read(row['path']); assert sha(b)==row['sha256']==docs[row['documentId']]['sha256']
        browser=read(folder/'browser.json')
        current=[v for v in d['reviews'] if v['sourceRevision']==d['sourceRevision']]
        assert len(current)==2 and all(r['outcome']=='needs-information' for r in current)
        ids=set().union(*(r['documentIds'] for r in current))
        assert ids=={v['id'] for v in browser['received']}
        for f in browser['received']:
            assert f['sha256']==docs[f['id']]['sha256']
            if live: assert sha((folder/'originals'/f['name']).read_bytes())==f['sha256']
        html=(folder/'receiver.html').read_text().split('<caption>复核完整记录</caption>')[1].split('</tbody>')[0]
        assert html.count('当前修订记录，未独立验真')==2 and html.count('历史记录，已过期')==len(d['reviews'])-2
        return d,len(ids),len(inv['files'])
def main(root,live):
    sources=read(root/'reference.json');previous=None;guids=None;rows=[]
    for letter,source in (('a','nov02-schedule.pdf'),('b','nov07-S202.dwg'),('c','nov22-S202.pdf'),('d','aug04-S202.pdf')):
        f=root/'stages'/letter;d,downloads,members=archive(f,live)
        if previous:
            assert previous['id']==d['id'] and previous['documents']==d['documents'][:len(previous['documents'])]
            assert previous['reviews']==d['reviews'][:len(previous['reviews'])]
        model=read(f/'model.json');stage=read(f/'stage.json'); q=read(f/'takeoff.json'); view=read(f/'section-view.json')
        assert d['id']==stage['projectId']==view['projectId']==q['projectId']==model['id']
        assert model['revision']==stage['modelRevision']==q['projectRevision']==view['revision']
        assert d['sourceRevision']==stage['dossierSourceRevision'] and stage['projectKey']==q['projectKey']
        doc,=[x for x in d['documents'] if x['id']==stage['thicknessSource']]; assert doc['originalName']==source and doc['sha256']==sha((root/'source'/source).read_bytes())
        assert stage['inputs']==[{'id':x['id'],'name':x['originalName'],'sha256':x['sha256']} for x in d['documents']]
        for entry in stage['files']:
            b=(f/entry['name']).read_bytes();assert sha(b)==entry['sha256'] and len(b)==entry['bytes']
        expected={'W4':.254 if letter=='a' else .3048,'W5':.2032}
        ifc=ifcopenshell.open(f/'model.ifc');settings=ifcopenshell.geom.settings();settings.set(settings.USE_WORLD_COORDS,True)
        dxf=ezdxf.readfile(f/'section.dxf');assert dxf.header['$INSUNITS']==4
        segs=[(e.dxf.start,e.dxf.end) for e in dxf.modelspace().query('LINE[layer=="TA_WALL"]')]
        walls=ifc.by_type('IfcWall');assert {w.Tag for w in walls}==set(expected)
        ids={w.Tag:w.GlobalId for w in walls}
        if guids: assert guids==ids
        guids=ids
        tested={}
        for w in walls:
            shape=ifcopenshell.geom.create_shape(settings,w);points=ifcopenshell.util.shape.get_vertices(shape.geometry)
            low=points.min(axis=0);high=points.max(axis=0);v=ifcopenshell.util.shape.get_volume(shape.geometry)
            checked(v,expected[w.Tag]);checked(high[0]-low[0],expected[w.Tag]);checked(high[1]-low[1],1);checked(high[2]-low[2],1)
            row,=[r for r in q['rows'] if r['id']==w.Tag];checked(row['measuredNetVolume'],v)
            matches=[p for seg in segs for p in seg if low[0]-.001<=p.x/1000<=high[0]+.001]
            assert matches; thickness=(max(p.x for p in matches)-min(p.x for p in matches))/1000
            checked(thickness,expected[w.Tag]);checked((max(p.y for p in matches)-min(p.y for p in matches))/1000,1)
            tested[w.Tag]={'ifcGUID':ids[w.Tag],'ifcVolumeM3':v,'nativeMeasuredVolumeM3':row['measuredNetVolume'],'dxfThicknessM':thickness}
        rows.append({'stage':letter,'projectId':d['id'],'dossierSourceRevision':d['sourceRevision'],'modelRevision':model['revision'],
                     'nativeSources':len(d['documents']),'manifestMembers':members,'currentReviews':2,'historicReviews':len(d['reviews'])-2,
                     'distinctOriginalDownloads':downloads,'geometry':tested})
        previous=d
    cover=root/'source/aug04-stamped-covers.pdf';cv=fitz.open(cover)
    assert len(cv)==2 and 'S202\nSTRUCTURAL DETAILS\n2020-07-15' in cv[0].get_text()
    assert '3311643' in cv[0].get_text() and '3311643' in fitz.open(root/'source/aug04-conditional.pdf')[0].get_text()
    proc=subprocess.run(['pdfsig','-no-ocsp',str(cover)],check=True,capture_output=True,text=True)
    assert 'Total document signed' in proc.stdout and 'Signature is Valid' in proc.stdout
    cert=re.search('Certificate Validation: ([^\n]+)',proc.stdout)
    intake=read(root/'intake-dimensions.json');assert intake['candidateOnly'] and not intake['intakeReady']
    assert len(intake['records'])==9
    return dict(stages=rows,coverSignature={'sha256':sha(cover.read_bytes()),'cryptographicIntegrity':'valid','covered':'entire two-page index PDF',
        'certificateAtCheck':cert[1] if cert else 'not reported','historicalCertificateTrustVerified':False,'revocationChecked':False,'individualS202ContentHashInIndexVerified':False},
        actualCurrentBrowserDownloadsRehashed=live,normalizedW4DeltaM3=round(rows[-1]['geometry']['W4']['ifcVolumeM3']-rows[0]['geometry']['W4']['ifcVolumeM3'],8),
        projectWideQTO=False,sameVersionStructuralCapacityRecalculation=False,professionalAcceptanceOfThisReplay=False)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('root',type=Path);p.add_argument('--live-downloads',action='store_true')
    a=p.parse_args();print(json.dumps(main(a.root,a.live_downloads),indent=2))
