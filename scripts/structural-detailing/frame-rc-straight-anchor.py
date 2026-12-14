"""Fixed public synthetic straight anchorage trial. No design approval or adoption."""
import csv, hashlib, json, math, runpy, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
import ezdxf
from scipy.optimize import lsq_linear

HERE = Path(__file__).resolve().parent
PIN = '37ea6ed2481e0d0d8229c6e6963def3a0ded2e1f94b9ecf89099ca098423ed2e'
GEOM = '0371f5edce908052632253a7f24c6323965308e2a04fcf36f1419969fb693d69'
COVER, GAP, BOND, MINLEN = 20., 5., 1., 100.
SOURCE = 'Explicit synthetic sensitivity only; not a reviewed design limit or code value'

def need(ok, msg):
    if not ok: raise ValueError(msg)

def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()

def run(root, out):
    root, out = Path(root).resolve(), Path(out).resolve()
    need(not out.exists(), 'output already exists')
    def read(p, pin):
        f = root/p; need(sha(f)==pin, 'stale '+p); return json.loads(f.read_bytes())
    r = read('endpoint-result/receipt.json', PIN)
    c = read('result/candidate.json', r['candidateSHA256'])
    a = read('feedback/offset-transformed.json', r['analysisSHA256'])
    g = read('trial/candidate-geometry.json', GEOM)
    need(all(x['engineeringApproved'] is False and x['readyForConstruction'] is False for x in (r,c,a,g)) and c['adoptionAllowed'] is False and r['allAnchorageUnresolved'] is True, 'candidate status')
    need(c['sourceModelSHA256']==a['sourceModelHash']==g['sourceModelSHA256'], 'source model')
    def table(name):
        p=root/'endpoint-result'/name; need(sha(p)==r['files'][name], 'stale '+name)
        with p.open(newline='') as f: return list(csv.DictReader(f))
    ends, forces = table('endpoints.csv'), table('section-forces.csv')
    force = {(x['endpoint'],x['case']):float(x['compressionPositiveForceN']) for x in forces}
    need(len(ends)==384 and len(force)==len(forces)==1152 and len({e['endpoint'] for e in ends})==384, 'scope')
    sec=g['section']; need(sec['widthMm']==sec['depthMm']==400, 'unsupported section')
    fy=sec['steel']['yieldMPa']; nodes={n['id']:np.array(n['position'])*1000 for n in a['input']['nodes']}
    boxes={}; geom={m['memberId']:m for m in g['members']}
    for m in a['input']['members']:
        p,q=nodes[m['from']],nodes[m['to']]; d=np.abs(q-p)>1e-7; need(d.sum()==1 and m['objectId']==geom[m['id']]['objectId'], 'orthogonal host mapping')
        boxes[m['id']]=(np.minimum(p,q)+np.where(d,0,-200),np.maximum(p,q)+np.where(d,0,200))
    need(len(boxes)==len(geom)==160, 'host coverage')
    chains={x['id']:x for x in c['chains']}; need(len(chains)==192 and len(c['hoops'])==3232,'steel coverage')
    pieces=[(x['id'],np.array([x['startMm'],x['endMm']]),x['diameterMm']/2,0.) for x in chains.values()]+[(x['id'],np.array(x['centerlineMm']),x['diameterMm']/2,.1) for x in c['hoops']]
    need(len({x[0] for x in pieces})==3424,'steel identities')
    lo=np.array([p.min(0)-rad-err-GAP-10-1e-7 for _,p,rad,err in pieces]); hi=np.array([p.max(0)+rad+err+GAP+10+1e-7 for _,p,rad,err in pieces])
    dist=runpy.run_path(str(HERE/'frame-rc-joint-receipt.py'))['distance']
    rows=[]; requests=[]; possible={}; near=0; maxref=0.; min_gap=None
    for e in sorted(ends,key=lambda x:x['endpoint']):
        eid=e['endpoint']; ch=chains[e['chain']]; side=eid.rsplit('-',1)[-1]; need(side in ('start','end') and eid==ch['id']+'-'+side,'endpoint identity')
        tip=np.array([float(e[k+'_mm']) for k in 'xyz']); plane=np.array([float(e['plane_'+k+'_mm']) for k in 'xyz']); direction=plane-tip; gap=float(np.linalg.norm(direction)); need(abs(gap-20)<1e-7 and np.linalg.norm(tip-ch[side+'Mm'])<1e-7,'tip binding')
        u=direction/gap; axis=int(np.argmax(abs(u))); need(abs(abs(u[axis])-1)<1e-10,'orthogonal extension'); mask=np.arange(3)!=axis
        rad=ch['diameterMm']/2; need(rad==10 and e['member'] in boxes,'bar size or host')
        vals=[force[eid,k] for k in ('G','X','GX')]; f=max(abs(v) for v in vals); need(abs(max(0,-min(vals))-float(e['maxTensionN']))<1e-7 and abs(max(0,max(vals))-float(e['maxCompressionN']))<1e-7,'force envelope')
        length=math.ceil(max(MINLEN,f/(2*math.pi*rad*BOND)))
        # Only use a single known prismatic cross-host for the extension past the terminal section.
        margin=rad+COVER; originlo,originhi=boxes[e['member']]; need(np.all(tip[mask]>=originlo[mask]+margin-1e-7) and np.all(tip[mask]<=originhi[mask]-margin+1e-7) and np.all(plane>=originlo-1e-7) and np.all(plane<=originhi+1e-7),'original prism')
        hosts=[]
        for mid,(low,high) in boxes.items():
            if mid==e['member'] or not (np.all(plane[mask]>=low[mask]+margin-1e-7) and np.all(plane[mask]<=high[mask]-margin+1e-7) and low[axis]-1e-7<=plane[axis]<=high[axis]+1e-7): continue
            avail=(high[axis]-margin-plane[axis]) if u[axis]>0 else (plane[axis]-low[axis]-margin)
            if avail>0: hosts.append((float(avail),mid))
        available,host=max(hosts,default=(0.,'')); row=dict(endpoint=eid,chain=ch['id'],terminalHost=e['member'],anchorHost=host,forceN=f,requiredTrialMm=length,availableMm=available,status='BLOCKED_NO_HOST' if not host else 'BLOCKED_LENGTH',conflicts=[],planeMm=plane.tolist(),originalTipMm=tip.tolist(),newTipMm=None)
        rows.append(row)
        if not host or available<length: continue
        q=plane+u*length; p=np.array([tip,q]); hits=[]
        js=np.where(np.all(lo<=p.max(0),axis=1)&np.all(hi>=p.min(0),axis=1))[0]
        for j in js:
            ident,pts,s,err=pieces[j]
            if ident==ch['id']: continue
            d,k,l,*_=dist(p,pts); near+=1; clear=float(d-rad-s-err-1e-7); min_gap=clear if min_gap is None else min(min_gap,clear)
            x,y=p[k:k+2]; v,w=pts[l:l+2]; mat=np.column_stack([y-x,v-w]); ref=lsq_linear(mat,v-x,bounds=(0,1),tol=1e-13); er=abs(np.linalg.norm(mat@ref.x-(v-x))-d); maxref=max(maxref,float(er)); need(er<1e-5,'distance reference')
            if clear<=GAP: hits.append(ident)
        if hits: row.update(status='BLOCKED_CLEARANCE',conflicts=hits); continue
        possible[eid]=(p,rad); row.update(status='TRIAL_PENDING',newTipMm=q.tolist())
        requests.append(dict(mode='anchorage',forceKN=f/1000,concreteRangeMm=[0,available],basis=SOURCE,bar=dict(id=eid,rangeMm=[-gap,length],diameterMm=2*rad,axisMm=plane[mask].tolist(),source=ch['id']),limits=dict(bondMPa=BOND,steelMPa=fy,minimumLengthMm=MINLEN,source=SOURCE),loadedStationMm=0,direction=1))
    # Simultaneous extension conflicts invalidate both candidates, not just one by iteration order.
    bad=set(); keys=sorted(possible)
    for i,k in enumerate(keys):
        p,rad=possible[k]
        for j in keys[i+1:]:
            q,s=possible[j]
            if np.any(p.max(0)+rad+s+GAP<q.min(0)) or np.any(q.max(0)+rad+s+GAP<p.min(0)): continue
            d,*_=dist(p,q)
            if d-rad-s<=GAP+1e-7: bad.update((k,j))
    kernel=HERE.parents[1]/'dist/core/structural-detailing/rc-straight-bond.js'
    code="import fs from 'node:fs'; import {checkRcStraightBond as check} from "+json.dumps(kernel.as_uri())+"; console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(check)));"
    checks=json.loads(subprocess.run(['node','--input-type=module','-e',code],input=json.dumps(requests),text=True,capture_output=True,check=True).stdout)
    lookup={z['checks'][0]['barId']:z for z in checks}; need(len(lookup)==len(requests),'bond output coverage')
    maxerr=0.; accepted=[]
    for row in rows:
        k=row['endpoint']
        if k not in possible: continue
        z=lookup[k]; b=z['checks'][0]; L=row['requiredTrialMm']; f=row['forceN']; ref=2*math.pi*10*BOND*L/1000; er=abs(ref-b['bondCapacityKN']); maxerr=max(maxerr,er)
        need(er<1e-10 and abs(b['requiredLengthMm']-max(MINLEN,f/(20*math.pi*BOND)))<1e-10 and z['engineeringApproved'] is False,'bond independent integral')
        row['bondTrial']=b
        if k in bad or not z['pass']: row.update(status='BLOCKED_SIMULTANEOUS' if k in bad else 'BLOCKED_BOND',newTipMm=None)
        else: row['status']='TRIAL_GEOMETRY_ONLY'; accepted.append(row)
    need(len(rows)==384 and len(accepted)>0,'no usable trial geometry')
    # Independent vectorized bounding-box lower bound, with no use of the near-pair selection.
    # The fixed trial must have all pairs certified by this more conservative test.
    rawlo=np.array([p.min(0) for _,p,_,_ in pieces]); rawhi=np.array([p.max(0) for _,p,_,_ in pieces]); radii=np.array([rad+err for _,_,rad,err in pieces]); ids=np.array([x[0] for x in pieces]); lower=float('inf'); paircount=0; added=[]
    for z in accepted:
        p=np.array([z['originalTipMm'],z['newTipMm']]); mn,mx=p.min(0),p.max(0); keep=ids!=z['chain']; delta=np.maximum(0,np.maximum(rawlo-mx,mn-rawhi)); d=np.linalg.norm(delta,axis=1)-10-radii-1e-7
        lower=min(lower,float(d[keep].min())); paircount+=int(keep.sum())
        for q in added:
            delta=np.maximum(0,np.maximum(q.min(0)-mx,mn-q.max(0))); lower=min(lower,float(np.linalg.norm(delta)-20-1e-7)); paircount+=1
        added.append(p)
        # Independent sample coverage of the outward embedment in the selected inset prism.
        plane=np.array(z['planeMm']); q=p[1]; axis=int(np.argmax(abs(q-plane))); mask=np.arange(3)!=axis; low,high=boxes[z['anchorHost']]; samples=np.linspace(plane,q,101)
        need(np.all(samples[:,mask]>=low[mask]+30-1e-7) and np.all(samples[:,mask]<=high[mask]-30+1e-7) and np.all(samples>=low-1e-7) and np.all(samples<=high+1e-7) and low[axis]+30-1e-7<=q[axis]<=high[axis]-30+1e-7,'independent prism check')
    need(lower>GAP,'independent bounding-box clearance failed')
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        folder=Path(tmp)/'result'; folder.mkdir(); data=folder/'anchors.json'; data.write_text(json.dumps(dict(sourceReceiptSHA256=PIN,candidateSHA256=r['candidateSHA256'],analysisSHA256=r['analysisSHA256'],parameters=dict(coverMm=COVER,gapMm=GAP,bondMPa=BOND,minimumLengthMm=MINLEN,steelMPa=fy,source=SOURCE),engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,rows=rows),indent=2)+'\n'); digest=sha(data)
        with (folder/'anchor-schedule.csv').open('w',newline='') as f:
            fields=['endpoint','chain','terminalHost','anchorHost','forceN','requiredTrialMm','availableMm','status','addedLengthMm','addedMassKg','anchorSHA256']; w=csv.DictWriter(f,fieldnames=fields); w.writeheader()
            for z in rows:
                L=math.dist(z['originalTipMm'],z['newTipMm']) if z['newTipMm'] else 0.; w.writerow({**{k:z[k] for k in fields[:8]},'addedLengthMm':L,'addedMassKg':L*math.pi*100*7850/1e9,'anchorSHA256':digest})
        with (folder/'anchor-schedule.csv').open(newline='') as f: quantity=list(csv.DictReader(f))
        need(len(quantity)==384 and all(x['anchorSHA256']==digest and x['endpoint']==z['endpoint'] and x['status']==z['status'] for x,z in zip(quantity,rows)),'schedule readback')
        doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_ANCHOR'); doc.layers.new('UNAPPROVED_EXTENSION'); ms=doc.modelspace()
        for z in accepted:
            ent=ms.add_line(z['originalTipMm'],z['newTipMm'],dxfattribs={'layer':'UNAPPROVED_EXTENSION'}); ent.set_xdata('TA_ANCHOR',[(1000,z['endpoint']),(1000,digest),(1000,z['anchorHost'])])
        def check(path):
            d=ezdxf.readfile(path); ee=list(d.modelspace().query('LINE')); need(d.units==4 and len(ee)==len(accepted) and not d.audit().errors,'CAD receipt')
            for e,z in zip(ee,accepted): need(math.dist(e.dxf.start,z['originalTipMm'])<1e-7 and math.dist(e.dxf.end,z['newTipMm'])<1e-7 and [x.value for x in e.get_xdata('TA_ANCHOR')]==[z['endpoint'],digest,z['anchorHost']],'CAD binding')
            return d
        doc.saveas(folder/'extensions.dxf'); d=check(folder/'extensions.dxf'); d.modelspace().add_text('SYNTHETIC TRIAL ONLY',dxfattribs={'height':100}); d.saveas(folder/'review.dxf'); check(folder/'review.dxf')
        mass=sum(math.dist(z['originalTipMm'],z['newTipMm'])*math.pi*100*7850/1e9 for z in accepted)
        counts={s:sum(z['status']==s for z in rows) for s in sorted({z['status'] for z in rows})}
        receipt=dict(anchorSHA256=digest,sourceReceiptSHA256=PIN,counts=counts,independentAABBPairs=paircount,minimumIndependentGapLowerBoundMm=lower,nearChecks=near,minimumTestedGapMm=min_gap,maxIndependentDistanceErrorMm=maxref,maxIndependentBondErrorKN=maxerr,addedNominalMassKg=mass,addedLengthMm=sum(float(x['addedLengthMm']) for x in quantity),cadLines=len(accepted),editedReopened=True,engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations='Hypothetical constant bond, known rectangular frame prisms only; terminal section demand not verified anchorage transfer; no foundation, joint stress, bends, splices, confinement, code, IFC or approval.',files={p.name:sha(p) for p in folder.iterdir()}); (folder/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); folder.rename(out)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__': run(Path(sys.argv[1]),Path(sys.argv[2]))
