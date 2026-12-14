"""Consolidate fixed synthetic trial anchors into editable bars, never approve."""
import csv, hashlib, json, math, sys, tempfile
from pathlib import Path
import ezdxf
from ezdxf.math import OCS, Vec3

PIN = '3f9bad87b608bc88ae120c66f435c6a55c96d004be9abf9cf075f4c895b975e5'
def need(x, msg):
    if not x: raise ValueError(msg)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def read(root, p, digest):
    f = root / p
    need(sha(f) == digest, 'stale ' + p)
    return json.loads(f.read_bytes())
def length(p): return sum(math.dist(a,b) for a,b in zip(p,p[1:]))
def mass(d,L): return math.pi*d*d/4*L*7850/1e9
def run(root,out):
    need(not out.exists(), 'existing output')
    r=read(root,'anchor-result/receipt.json',PIN)
    a=read(root,'anchor-result/anchors.json',r['anchorSHA256'])
    c=read(root,'result/candidate.json',a['candidateSHA256'])
    analysis=read(root,'feedback/offset-transformed.json',a['analysisSHA256'])
    need(all(x['engineeringApproved'] is False and x['readyForConstruction'] is False for x in (r,a,c,analysis)) and all(x['adoptionAllowed'] is False for x in (r,a,c)), 'approval state')
    need(c['sourceModelSHA256']==analysis['sourceModelHash'],'model mismatch')
    rows={x['endpoint']:x for x in a['rows']}
    need(len(rows)==len(a['rows'])==384 and len(c['chains'])==192 and len(c['hoops'])==3232,'coverage')
    members={m['id'] for m in analysis['input']['members']}; bars=[]; added=0.; used=set()
    for x in c['chains']:
        p=[]; hosts=sorted({s[0] for s in x['sources']}); statuses=[]
        for side in ('start','end'):
            eid=x['id']+'-'+side; z=rows[eid]; used.add(eid); tip=x[side+'Mm']
            need(z['chain']==x['id'] and math.dist(tip,z['originalTipMm'])<1e-7 and z['terminalHost'] in hosts,'endpoint binding')
            statuses.append(z['status']); q=z['newTipMm']
            if z['status']=='TRIAL_GEOMETRY_ONLY':
                need(q is not None and z['anchorHost'] in members,'missing trial host')
                v=Vec3(z['planeMm'])-Vec3(tip); w=Vec3(q)-Vec3(tip)
                need(v.cross(w).magnitude<1e-6 and v.dot(w)>0 and abs(w.magnitude-v.magnitude-z['requiredTrialMm'])<1e-7,'extension direction')
                added+=w.magnitude; hosts.append(z['anchorHost']); p.append(q)
            else:
                need(z['status']=='BLOCKED_NO_HOST' and q is None,'unsupported endpoint status'); p.append(tip)
        need(abs(length(p)-x['lengthMm']-sum(math.dist(x[s+'Mm'],q) for s,q in zip(('start','end'),p)))<1e-7,'chain union length')
        bars.append(dict(id=x['id'],kind='LONG',points=p,diameter=x['diameterMm'],nominalLength=length(p),hosts=sorted(set(hosts)),endpointStatuses=statuses))
    need(used==set(rows) and abs(added-r['addedLengthMm'])<1e-7,'extension coverage')
    for x in c['hoops']:
        p=x['centerlineMm']; need(math.dist(p[0],p[-1])<1e-7 and x['memberId'] in members,'hoop closure')
        dims=sorted(max(q[i] for q in p)-min(q[i] for q in p) for i in range(3)); need(dims[0]<1e-7,'hoop plane')
        fam=[f for f in c['ringFamilies'] if all(abs(u-v)<1e-7 for u,v in zip(dims[1:],sorted([f['widthMm'],f['heightMm']])))]
        need(len(fam)==1,'hoop family'); L=fam[0]['centerlineLengthMm']; need(0<=L-length(p)<1,'hoop chord approximation')
        bars.append(dict(id=x['id'],kind='HOOP',points=p,diameter=x['diameterMm'],nominalLength=L,hosts=[x['memberId']],endpointStatuses=[]))
    byid={b['id']:b for b in bars}; need(len(byid)==len(bars)==3424 and set(h for b in bars for h in b['hosts'])==members,'bar/host identity')
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        f=Path(tmp)/'result'; f.mkdir(); model=f/'combined.json'; model.write_text(json.dumps(dict(candidateSHA256=a['candidateSHA256'],analysisSHA256=a['analysisSHA256'],anchorSHA256=r['anchorSHA256'],engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,bars=bars),separators=(',',':'))+'\n'); digest=sha(model)
        fields=['id','kind','diameterMm','nominalLengthMm','chordLengthMm','nominalMassKg','hosts','endpointStatuses','combinedSHA256']
        with (f/'quantity.csv').open('w',newline='') as fp:
            w=csv.writer(fp); w.writerow(fields)
            for b in bars: w.writerow([b['id'],b['kind'],b['diameter'],b['nominalLength'],length(b['points']),mass(b['diameter'],b['nominalLength']),';'.join(b['hosts']),';'.join(b['endpointStatuses']),digest])
        doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_COMBINED'); ms=doc.modelspace()
        for b in bars:
            p=b['points']; layer='UNAPPROVED_'+b['kind']
            if b['kind']=='LONG': e=ms.add_line(*p,dxfattribs={'layer':layer})
            else:
                axis=min(range(3),key=lambda i:max(q[i] for q in p)-min(q[i] for q in p)); normal=tuple(int(i==axis) for i in range(3)); o=OCS(normal); q=[o.from_wcs(v) for v in p[:-1]]
                e=ms.add_lwpolyline([(v.x,v.y) for v in q],close=True,dxfattribs={'layer':layer,'extrusion':normal,'elevation':q[0].z})
            e.set_xdata('TA_COMBINED',[(1000,b['id']),(1000,digest),(1040,b['diameter'])])
        doc.saveas(f/'combined.dxf')
        def verify(path,edit=None):
            d=ezdxf.readfile(path); seen=set(); maxerr=0.; L=0.
            need(d.units==4 and not d.audit().errors,'CAD audit')
            for e in d.modelspace():
                ident,version,diam=[v.value for v in e.get_xdata('TA_COMBINED')]; b=byid[ident]; need(ident not in seen and version==digest and diam==b['diameter'],'CAD identity'); seen.add(ident)
                if b['kind']=='LONG': need(e.dxftype()=='LINE','line type'); p=[e.dxf.start,e.dxf.end]
                else: need(e.dxftype()=='LWPOLYLINE' and e.closed,'hoop type'); p=list(e.vertices_in_wcs()); p.append(p[0])
                expect=[Vec3(q) for q in b['points']]
                if edit==ident: expect=[v+Vec3(1,2,3) for v in expect]
                need(len(p)==len(expect),'CAD point count'); err=max(math.dist(u,v) for u,v in zip(p,expect)); maxerr=max(maxerr,err); need(err<1e-7,'CAD point mismatch'); L+=length(p)
            need(seen==set(byid),'CAD coverage'); return d,maxerr,L
        d,err,cl=verify(f/'combined.dxf'); first=bars[0]['id']; e=next(e for e in d.modelspace() if e.get_xdata('TA_COMBINED')[0].value==first); e.translate(1,2,3); d.saveas(f/'review.dxf'); _,editerr,_=verify(f/'review.dxf',first)
        with (f/'quantity.csv').open() as fp: q=list(csv.DictReader(fp))
        need(len(q)==len(bars),'quantity count'); nominal=0.; totalmass=0.
        for z,b in zip(q,bars):
            need(z['id']==b['id'] and z['combinedSHA256']==digest and z['hosts']==';'.join(b['hosts']) and z['endpointStatuses']==';'.join(b['endpointStatuses']),'quantity identity'); nominal+=float(z['nominalLengthMm']); totalmass+=float(z['nominalMassKg']); need(abs(float(z['nominalMassKg'])-mass(b['diameter'],b['nominalLength']))<1e-9,'quantity mass')
        receipt=dict(combinedSHA256=digest,sourceReceiptSHA256=PIN,bars=len(bars),hosts=len(members),trialEndpoints=308,blockedEndpoints=76,unapprovedEndpoints=384,addedLengthMm=added,nominalLengthMm=nominal,cadChordLengthMm=cl,nominalMassKg=totalmass,maxCadErrorMm=err,editMaxErrorMm=editerr,editedId=first,engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations='Fixed synthetic candidate only; hoop chords vs analytic arc lengths, no fabrication bends/hooks/splices, independent IFC or structural reanalysis. Review CAD deliberately translated one bar and is not a design revision.',files={p.name:sha(p) for p in f.iterdir()}); (f/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); f.rename(out)
    print(json.dumps(receipt,indent=2))
if __name__=='__main__': run(Path(sys.argv[1]),Path(sys.argv[2]))
