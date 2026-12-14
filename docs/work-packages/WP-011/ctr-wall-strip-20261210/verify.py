"""Verify public primary sources, four wall-strip calculations and the restored dossier."""
import argparse, hashlib, json, math
from pathlib import Path
from zipfile import ZipFile
import fitz
from scipy.integrate import quad
from scipy.optimize import brentq

def read(path):
    return json.loads(path.read_bytes())
def sha(data):
    return hashlib.sha256(data).hexdigest()

def reference(depth):
    # Units: mm and N. Use the report values independently of the exported input.
    b,cover,band,area = 1000,41,12.7,506.5
    concrete,fy,es = 4000*.006894757293168,60000*.006894757293168,200000
    peak,crush,elong=.002,.003,.025
    centres=[cover,depth-cover]
    breaks=[c+d for c in centres for d in [-band/2,band/2]]
    def result(a,z):
        slope=(z-a)/depth
        split=breaks.copy()
        if slope:
            split.extend((strain-a)/slope for strain in (0,peak,fy/es,-fy/es) if 0<(strain-a)/slope<depth)
        def stress(x):
            ep=a+slope*x
            ratio=max(0,min(1,ep/peak))
            bandwidth=sum(area/band for c in centres if abs(x-c)<band/2)
            return (b-bandwidth)*concrete*ratio*(2-ratio)+bandwidth*max(-fy,min(fy,es*ep))
        boundaries=sorted(set([0,depth]+split))
        intervals=list(zip(boundaries,boundaries[1:]))
        def integrate(fn):
            return math.fsum(quad(fn,l,r,epsabs=1e-5)[0] for l,r in intervals)
        return integrate(stress)/1000,integrate(lambda x:stress(x)*(depth/2-x))/1e6
    far=depth-cover+band/2
    def limit(a):
        return a+(-elong-a)*depth/far
    if result(crush,limit(crush))[0]>0:
        top=brentq(lambda a:result(a,limit(a))[0],-elong,crush,xtol=1e-14)
        bottom=limit(top);control='steel'
    else:
        top=crush
        bottom=brentq(lambda e:result(top,e)[0],limit(top),top,xtol=1e-14);control='concrete'
    n,pos=result(top,bottom);n2,neg=result(bottom,top)
    assert max(abs(n),abs(n2))<1e-7
    return {'minKNm':neg,'maxKNm':pos,'residualKN':max(abs(n),abs(n2)),'control':control}

def verify(root):
    sources=read(root/'source/sources.json')
    for f in sources:
        raw=(root/'source'/f['file']).read_bytes()
        assert (len(raw),sha(raw))==(f['bytes'],f['sha256'])
        assert hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()==f['gitBlob']
    issued=next(f for f in sources if f['file']=='issued.pdf')
    pdf=fitz.open(root/'source/issued.pdf')
    assert len(pdf)==172 and '60 ksi' in pdf[12].get_text()
    for index,depth in [(93,'0.25'),(99,'0.20')]:
        page=pdf[index].get_text()
        assert 'b = 1.00 m' in page and 'h = '+depth+' m' in page and 'Total area As = 10.13 cm2' in page
        assert page.splitlines().count('4.1')==2 and 'Es = 200.00 GPa' in page
    browser=root/'browser'; packet=read(browser/'browser.json'); checked=[]
    assert packet['issuedSHA']==issued['sha256']
    for stage,wall,depth in [('a','W4',254),('a','W5',203.2),('d','W4',304.8),('d','W5',203.2)]:
        r=read(browser/stage/(wall+'-result.json')); model=read(root/'stages'/stage/'model.json')
        host=next(w for w in model['bim']['authoring']['walls'] if w['id']==wall)
        assert math.isclose(host['thickness']*1000,depth) and math.isclose(r['depthMm'],depth)
        assert (r['projectId'],r['revision'])==(model['id'],model['revision'])
        assert r['sourceSHA256']==issued['sha256'] and not r['designDemandChecked'] and not r['engineeringApproved']
        assert read(browser/stage/(wall+'-input.json'))==r['input']
        assert r['cuts'][0]['axialKN']==0
        v=reference(depth); actual=r['cuts'][0]['bounds']
        delta=max(abs(v['maxKNm']-actual['maxMomentKNm']),abs(v['minKNm']-actual['minMomentKNm']))
        assert delta<1e-7
        checked.append(dict(stage=stage,wall=wall,depthMm=depth,absoluteMomentErrorKNm=delta,**v))
    dossier=read(browser/'dossier.json')
    current=[r for r in dossier['reviews'] if r['sourceRevision']==dossier['sourceRevision']]
    assert len(current)==1 and current[0]['outcome']=='needs-information'
    with ZipFile(browser/'received-project.zip') as z:
        assert not z.testzip() and json.loads(z.read('project-dossier.json'))==dossier
        manifest=json.loads(z.read('manifest.json'))
        assert set(z.namelist())=={'manifest.json'}|{v['name'] for v in manifest['files']}
        assert len(z.namelist())==len(set(z.namelist()))
        for item in manifest['files']:
            data=z.read(item['name']);assert (len(data),sha(data))==(item['bytes'],item['sha256'])
        for entry in json.loads(z.read('source-files.json')):
            item=next(i for i in dossier['documents'] if i['id']==entry['documentId'])
            data=z.read(entry['path']);assert sha(data)==item['sha256']==entry['sha256']
            if item['id'] in current[0]['documentIds']:
                assert (browser/'originals'/item['originalName']).read_bytes()==data
    return dict(projectId=dossier['id'],sourceRevision=dossier['sourceRevision'],sources=len(dossier['documents']),
        currentReviews=len(current),historicalReviews=len(dossier['reviews'])-1,receivedOriginals=len(current[0]['documentIds']),
        historicalReportSHA256=issued['sha256'],reportPageCount=len(pdf),historicalTable28DepthMm=250,
        historicalTable32DepthMm=200,referenceMethod='SciPy adaptive quadrature of equivalent strips and independent Brent strain-equilibrium root',
        cases=checked, designDemandChecked=False,professionalReceipt=False)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('root',type=Path);a=p.parse_args()
    print(json.dumps(verify(a.root),indent=2))
