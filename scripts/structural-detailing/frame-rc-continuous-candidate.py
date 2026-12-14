"""WP-011 synthetic straight continuity trial, never an approved splice or design."""
import csv, hashlib, json, math, runpy, sys, tempfile
from pathlib import Path
import numpy as np
import ezdxf

PIN='7f8e9c8555935236e50a6440ff47d50641d5092fba899a2353809ec5bad0d871'
TOL=1e-7

def need(ok,msg):
    if not ok: raise ValueError(msg)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def rows(p):
    with p.open(encoding='utf-8-sig',newline='') as f: return list(csv.DictReader(f))
def table(p,data):
    with p.open('w',newline='') as f:
        w=csv.writer(f); w.writerows(data)
    with p.open(newline='') as f: need(list(csv.reader(f))==[[str(v) for v in r] for r in data],'CSV readback')

def run(root,out):
    root,out=Path(root),Path(out); need(not out.exists(),'output exists')
    need(sha(root/'result/receipt.json')==PIN,'topology pin')
    r=json.loads((root/'result/receipt.json').read_text())
    for n,h in r['sourcePins'].items(): need(sha(root/n)==h,'source pin '+n)
    for n,h in r['files'].items(): need(sha(root/'result'/n)==h,'topology file '+n)
    prev=runpy.run_path(str(Path(__file__).with_name('frame-rc-joint-receipt.py')))
    g,bars=prev['load'](root/'trial'); distance=prev['distance']
    need(g['trialHash']==r['trialSHA256'] and not r['adoptionAllowed'],'source status')
    straight={(b[0],b[2]):b for b in bars if b[2].startswith('B')}
    hoops=[b for b in bars if not b[2].startswith('B')]
    links={k:set() for k in straight}; used=set(); gaps=[]
    for row in rows(root/'result/collinear-discontinuities.csv'):
        a,b=[(row['member'+s],row['bar'+s]) for s in 'AB']; need(a!=b and b not in links[a],'duplicate edge')
        pts=[np.array([float(row[s+k]) for k in 'xyz']) for s in 'ab']; ends=[]
        for k,p in zip((a,b),pts):
            matches=[i for i,v in enumerate(straight[k][3]) if math.dist(v,p)<TOL]; need(len(matches)==1,'endpoint mismatch'); e=(k,matches[0]); need(e not in used,'endpoint reused'); used.add(e); ends.append(e)
        gap=math.dist(*pts); need(abs(gap-float(row['endGapMm']))<TOL and straight[a][4]==straight[b][4],'gap/diameter mismatch')
        links[a].add(b); links[b].add(a); gaps.append(gap)
    need(len(gaps)==r['collinearBarPairs'] and len(used)==2*len(gaps),'edge coverage')
    chains=[]; mapped=set(); mapping=[['chainId','memberId','sourceBarId','sourceObjectId','startStationMm','endStationMm','sourceLengthMm']]; quantities=[['chainId','diameterMm','lengthMm','sourceLengthMm','addedLengthMm','nominalMassKg','status']]; maxerr=0.
    for seed in sorted(straight):
        if seed in mapped: continue
        stack=[seed]; comp=set()
        while stack:
            k=stack.pop()
            if k in comp: continue
            comp.add(k); stack.extend(links[k]-comp)
        need(not comp & mapped and sum(len(links[k]) for k in comp)==2*(len(comp)-1) and all(len(links[k])<=2 for k in comp),'not a simple chain')
        mapped.update(comp); pts=np.array([p for k in comp for p in straight[k][3]]); axis=int(np.argmax(np.ptp(pts,axis=0))); lo,hi=pts[np.argmin(pts[:,axis])],pts[np.argmax(pts[:,axis])]; d=hi-lo; length=math.dist(lo,hi); u=d/length
        need(np.max(np.linalg.norm(np.cross(pts-lo,u),axis=1))<TOL,'noncollinear chain')
        spans=sorted((min(float((p-lo)@u) for p in straight[k][3]),max(float((p-lo)@u) for p in straight[k][3]),k) for k in comp)
        source=sum(math.dist(*straight[k][3]) for k in comp); inserted=sum(y[0]-x[1] for x,y in zip(spans,spans[1:])); err=abs(length-source-inserted); maxerr=max(maxerr,err)
        need(err<TOL and all(y[0]>x[1] for x,y in zip(spans,spans[1:])) and all(x[2] in links[y[2]] for x,y in zip(spans,spans[1:])),'interval coverage')
        rad=straight[seed][4]; need(all(straight[k][4]==rad for k in comp),'mixed diameter'); cid=f'C{len(chains)+1:04d}'; mass=math.pi*rad**2*length*7850/1e9
        chains.append({'id':cid,'startMm':lo.tolist(),'endMm':hi.tolist(),'diameterMm':2*rad,'lengthMm':length,'sourceLengthMm':source,'massKg':mass,'sources':[list(x[2]) for x in spans]})
        quantities.append([cid,2*rad,length,source,inserted,mass,'synthetic-unapproved'])
        for a,b,k in spans: mapping.append([cid,*k,straight[k][1],a,b,math.dist(*straight[k][3])])
    need(mapped==set(straight) and len(chains)==len(straight)-len(gaps),'chain coverage')
    added=sum(c['lengthMm']-c['sourceLengthMm'] for c in chains); need(abs(added-sum(gaps))<TOL,'global length closure')
    # Reuse prior finite-segment distance and conservative hoop chord error; now test all distinct physical pieces, including same host.
    pieces=[(c['id'],np.array([c['startMm'],c['endMm']]),c['diameterMm']/2,0.) for c in chains]+[(b[0]+'/'+b[2],b[3],b[4],b[5]) for b in hoops]
    low=np.array([p.min(0)-a-e-TOL for _,p,a,e in pieces]); high=np.array([p.max(0)+a+e+TOL for _,p,a,e in pieces]); issues=[['pieceA','pieceB','lowerGapMm','upperGapMm']]; counts={}
    for i,(a,p,ra,ea) in enumerate(pieces):
        js=np.where(np.all(low[i]<=high[i+1:],axis=1)&np.all(high[i]>=low[i+1:],axis=1))[0]+i+1
        for j in js:
            b,q,rb,eb=pieces[j]; d,*_=distance(p,q); gap=d-ra-rb; e=ea+eb+TOL
            if gap-e<=0:
                issues.append([a,b,float(gap-e),float(gap+e)]); typ=('chain' if i<len(chains) else 'hoop')+'-'+('chain' if j<len(chains) else 'hoop'); counts[typ]=counts.get(typ,0)+1
    candidate={'sourceModelSHA256':g['sourceModelSHA256'],'analysisSHA256':g['retainedCalculationSHA256'],'parentTrialSHA256':g['trialHash'],'unchangedHoopsGeometrySHA256':sha(root/'trial/candidate-geometry.json'),'chains':chains,'engineeringApproved':False,'adoptionAllowed':False,'readyForConstruction':False}
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        p=Path(tmp)/'result'; p.mkdir(); (p/'continuous-candidate.json').write_text(json.dumps(candidate,indent=2)+'\n'); digest=sha(p/'continuous-candidate.json')
        table(p/'chain-host-map.csv',mapping); table(p/'chain-quantity.csv',quantities); table(p/'remaining-overlaps.csv',issues)
        doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_CHAIN'); doc.layers.new('UNAPPROVED_CHAIN'); model=doc.modelspace()
        for c in chains:
            ent=model.add_line(c['startMm'],c['endMm'],dxfattribs={'layer':'UNAPPROVED_CHAIN'}); ent.set_xdata('TA_CHAIN',[(1000,c['id']),(1000,digest)])
        def check(path):
            d=ezdxf.readfile(path); ents=list(d.modelspace().query('LINE')); need(d.units==4 and not d.audit().errors and len(ents)==len(chains),'CAD readback')
            for e,c in zip(ents,chains): need(math.dist(e.dxf.start,c['startMm'])<TOL and math.dist(e.dxf.end,c['endMm'])<TOL and [v.value for v in e.get_xdata('TA_CHAIN')]==[c['id'],digest],'CAD geometry/version')
            return d
        doc.saveas(p/'continuous-candidate.dxf'); d=check(p/'continuous-candidate.dxf'); d.modelspace().add_text('SYNTHETIC TRIAL - NOT FOR CONSTRUCTION',dxfattribs={'height':100}); d.saveas(p/'review-edited.dxf'); check(p/'review-edited.dxf')
        receipt={'topologySHA256':PIN,'candidateSHA256':digest,'sourceModelSHA256':g['sourceModelSHA256'],'parentTrialSHA256':g['trialHash'],'sourceBars':len(straight),'chains':len(chains),'sourceHostMappings':len(mapping)-1,'geometricallyClosedGaps':len(gaps),'unresolvedTerminalEnds':2*len(chains),'addedLengthMm':added,'addedNominalMassKg':sum(c['massKg']* (c['lengthMm']-c['sourceLengthMm'])/c['lengthMm'] for c in chains),'longestChainMm':max(c['lengthMm'] for c in chains),'maxIntervalClosureErrorMm':maxerr,'unchangedHoops':len(hoops),'remainingEnvelopePairs':len(issues)-1,'overlapTypes':counts,'cadLinesReadBack':len(chains),'editedReopened':True,'engineeringApproved':False,'adoptionAllowed':False,'limitations':'Straight geometric trial only; stock lengths, splices, anchorage, positive clearance, joint design and reanalysis unresolved. CAD longitudinal lines only; hoops unchanged by reference. No actual project denominator.','files':{f.name:sha(f) for f in p.iterdir()}}
        (p/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); p.rename(out)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__': run(*sys.argv[1:])
