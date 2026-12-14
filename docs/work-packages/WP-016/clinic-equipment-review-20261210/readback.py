"""Independently inspect archive member bytes, review links, and printed IFC plan scale."""
import hashlib,json,math,re,sys,zipfile
from pathlib import Path
from html.parser import HTMLParser

import ezdxf
import fitz

def sha(b):return hashlib.sha256(b).hexdigest()
def inspect(name):
    with zipfile.ZipFile(name) as z:
        assert z.testzip() is None
        inv=json.loads(z.read('manifest.json')); d=json.loads(z.read('project-dossier.json'))
        src=json.loads(z.read('source-files.json'))
        assert len(z.namelist())==len(set(z.namelist())) and {r['name'] for r in inv['files']}|{'manifest.json'}==set(z.namelist())
        for r in inv['files']:
            b=z.read(r['name']);assert (len(b),sha(b))==(r['bytes'],r['sha256'])
        docs={r['documentId']:r for r in src}
        for doc in d['documents']:
            row=docs[doc['id']];assert sha(z.read(row['path']))==row['sha256']==doc['sha256']
        assert d['id']==inv['projectId'] and d['sourceRevision']==inv['sourceRevision']
        return d,inv

def main(base,work,output):
    old,_=inspect(base);d,inventory=inspect(output/'received-project.zip')
    br=json.loads((output/'browser.json').read_bytes())
    assert old['documents']==d['documents'][:14] and old['id']==d['id'] and len(d['documents'])==17
    assert old['sourceRevision']==15 and d['sourceRevision']==18 and not inventory['engineeringApproved']
    pdf=fitz.open(work/'equipment-plan.pdf'); assert len(pdf)==1
    page=pdf[0];assert abs(page.rect.width*25.4/72-420)<.001 and abs(page.rect.height*25.4/72-297)<.001
    dx=ezdxf.readfile(work/'equipment-plan.dxf'); edges={}
    for layer in ['E1','E2','H1','H2','ROOM_E','ROOM_H']:
        rings=list(e for e in dx.modelspace().query('LWPOLYLINE') if e.dxf.layer==layer)
        xs=[x for r in rings for x,y in r.get_points('xy')];ys=[y for r in rings for x,y in r.get_points('xy')]
        edges[layer]=[min(xs),min(ys),max(xs),max(ys)]
    room=edges['ROOM_E'];cx=(room[0]+room[2])/2;cy=(room[1]+room[3])/2
    scale=72/25.4*10
    paths=[x for x in page.get_drawings() if x.get('type')=='s']
    errors={}
    for name in ['E1','E2','H1','H2']:
        a,b,c,e=edges[name];x0=page.rect.width*.07;y0=page.rect.height*.86
        rect=(x0+(a-cx+10.5)*scale,y0-(e-cy+10)*scale,x0+(c-cx+10.5)*scale,y0-(b-cy+10)*scale)
        color=(20/255,92/255,117/255) if name[0]=='E' else (171/255,85/255,38/255)
        errors[name]=min(max(abs(x-y) for x,y in zip(r['rect'],rect)) for r in paths
                         if r['color'] and max(abs(a-b) for a,b in zip(r['color'],color))<.002)
        assert errors[name]<.01,(name,errors[name])
    by_id={r['id']:r for r in d['documents']}
    class Text(HTMLParser):
        def __init__(self):super().__init__();self.chunks=[]
        def handle_data(self,data):self.chunks.append(data)
    for filename in ['sender.html','receiver.html']:
        parser=Text();parser.feed((output/filename).read_text());body=' '.join(parser.chunks)
        for r in d['reviews']:
            assert r['sourceRevision']==18 and r['outcome']=='needs-information'
            assert r['id'] in body and r['evidence'][0] in body
            for i in r['documentIds']:assert i in body and by_id[i]['originalName'] in body
    for b in br['receivedOriginals']:assert sha((output/('received-'+b['id'])).read_bytes())==b['sha256']==by_id[b['id']]['sha256']
    return {'projectId':d['id'],'sourceRevision':18,'previousDocumentsUnchanged':14,'sources':17,'reviews':len(d['reviews']),
            'attachedFilesPerReview':[len(r['documentIds']) for r in d['reviews']],
            'distinctOriginalDownloads':len(br['receivedOriginals']),'archiveSHA256':sha((output/'received-project.zip').read_bytes()),
            'manifestMembers':len(inventory['files']),'A3Scale':100,'coordinateEnvelopeErrorsPDFPoints':errors,
            'publishedChangeInstruction':False,'professionalReceipt':False}
if __name__=='__main__':
    base,work,output=map(Path,sys.argv[1:]);print(json.dumps(main(base,work,output),indent=2))
