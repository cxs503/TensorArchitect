"""WP-011 public synthetic offset trial, not an adopted design."""
import csv, json, math, runpy, sys, tempfile
from pathlib import Path
import numpy as np
import ezdxf

PIN='4f6ef4a65ae924c58f6b1e5ee86d7fd6b714d8257bb117e1f54aeef91a219937'
TOL=1e-7

def run(root,out):
    root,out=Path(root),Path(out)
    prev=runpy.run_path(str(Path(__file__).with_name('frame-rc-joint-receipt.py')))
    sha,need=prev['sha'],prev['need']; need(not out.exists(),'output exists')
    src=root/'continuous/continuous-candidate.json'; need(sha(src)==PIN,'candidate pin')
    c=json.loads(src.read_text()); g,bars=prev['load'](root/'trial'); need(c['parentTrialSHA256']==g['trialHash'] and c['analysisSHA256']==sha(root/'analysis/calculation-4.json') and c['unchangedHoopsGeometrySHA256']==sha(root/'trial/candidate-geometry.json') and c['adoptionAllowed'] is False,'source identity')
    straight={(b[0],b[2]):b for b in bars if b[2].startswith('B')}; hoops=[b for b in bars if not b[2].startswith('B')]; members={m['memberId']:m for m in g['members']}
    # Synthetic trial: inset columns and X-beam depth by 5 mm; inset both
    # beam widths and Y-beam depth by 45 mm. No splicing or hoop removal.
    chains=[]; mapping=[]; used=set(); section={}
    for old in c['chains']:
        p=np.array([old['startMm'],old['endMm']],float); a=int(np.argmax(np.ptp(p,axis=0))); delta=np.zeros(3)
        for k in range(3):
            if k==a: continue
            # Fixed regular four-storey fixture: locate signed offset using original host axis.
            m=members[old['sources'][0][0]]; v=p[0,k]-m['originMm'][k]; need(abs(abs(v)-145)<TOL,'unexpected original offset')
            delta[k]=-math.copysign(5 if a==2 or (a==0 and k==2) else 45,v)
        q=p+delta; need(abs(math.dist(*p)-math.dist(*q))<TOL,'chain length changed')
        chains.append({**old,'startMm':q[0].tolist(),'endMm':q[1].tolist(),'translationMm':delta.tolist(),'axis':a})
        for item in old['sources']:
            key=tuple(item); need(key not in used and key in straight,'source coverage'); used.add(key)
            m=members[key[0]]; pts=straight[key][3]+delta; u=np.array(m['axes']['x']); v=np.array(m['axes']['y']); origin=np.array(m['originMm']); local=np.array([(pts-origin)@u,(pts-origin)@v]); need(np.max(np.ptp(local,axis=1))<TOL,'nonconstant section patch')
            x,y=local[:,0]; need(max(abs(x),abs(y))+old['diameterMm']/2<=160+TOL,'synthetic cover bound')
            patch=next(z for z in g['section']['patches'] if z['id']==key[1]); section.setdefault(key[0],[]).append({**patch,'xMm':float(x),'yMm':float(y)})
            mapping.append([old['id'],*key,m['objectId'],float(x),float(y),*delta.tolist()])
    need(used==set(straight) and all(len(v)==4 for v in section.values()),'full mapping')
    pieces=[(z['id'],np.array([z['startMm'],z['endMm']]),z['diameterMm']/2,0.,'chain') for z in chains]+[(b[0]+'/'+b[2],b[3],b[4],b[5],'hoop') for b in hoops]
    # Explicit trial gap of 5 mm, not code compliance. AABB inflation is conservative.
    gap=5.; low=np.array([p.min(0)-r-e-gap/2-TOL for _,p,r,e,_ in pieces]); high=np.array([p.max(0)+r+e+gap/2+TOL for _,p,r,e,_ in pieces]); issues=[]; counts={}; overlaps={}; checked=0; min_chain=float('inf')
    for i,(id,p,r,e,t) in enumerate(pieces):
        js=np.where(np.all(low[i]<=high[i+1:],axis=1)&np.all(high[i]>=low[i+1:],axis=1))[0]+i+1
        for j in js:
            other,q,s,f,u=pieces[j]; d,*_=prev['distance'](p,q); lower=d-r-s-e-f-TOL; checked+=1
            if lower<=gap:
                typ=t+'-'+u; counts[typ]=counts.get(typ,0)+1; issues.append([id,other,typ,float(lower)])
                if lower<=0: overlaps[typ]=overlaps.get(typ,0)+1
    # Independent exact axis-aligned interval distance for all straight chains.
    for i,a in enumerate(chains):
        p=np.array([a['startMm'],a['endMm']]);
        for b in chains[i+1:]:
            q=np.array([b['startMm'],b['endMm']]); d=np.linalg.norm(np.maximum(0,np.maximum(p.min(0)-q.max(0),q.min(0)-p.max(0))))-a['diameterMm']/2-b['diameterMm']/2; min_chain=min(min_chain,float(d))
    need(min_chain>gap and not counts.get('chain-chain'),'chain clearance trial failed')
    candidate={**c,'chains':chains,'parentContinuousSHA256':PIN,'trialMinimumGapMm':gap,'sectionPatchesByMember':section,'adoptionAllowed':False,'engineeringApproved':False,'readyForConstruction':False}
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        folder=Path(tmp)/'result'; folder.mkdir(); path=folder/'offset-candidate.json'; path.write_text(json.dumps(candidate,indent=2)+'\n'); digest=sha(path)
        def table(name,header,data):
            with (folder/name).open('w',newline='') as f: csv.writer(f).writerows([header,*data])
            with (folder/name).open() as f: need(list(csv.reader(f))==[[str(v) for v in r] for r in [header,*data]],'CSV readback')
        table('section-map.csv',['chainId','memberId','barId','objectId','xMm','yMm','dxMm','dyMm','dzMm'],mapping); table('remaining-clearance.csv',['pieceA','pieceB','type','lowerGapMm'],issues)
        doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_OFFSET'); doc.layers.new('UNAPPROVED_OFFSET'); model=doc.modelspace()
        for z in chains:
            ent=model.add_line(z['startMm'],z['endMm'],dxfattribs={'layer':'UNAPPROVED_OFFSET'}); ent.set_xdata('TA_OFFSET',[(1000,z['id']),(1000,digest)])
        def check(path):
            d=ezdxf.readfile(path); ents=list(d.modelspace().query('LINE')); need(d.units==4 and not d.audit().errors and len(ents)==len(chains),'CAD readback')
            for e,z in zip(ents,chains): need(math.dist(e.dxf.start,z['startMm'])<TOL and math.dist(e.dxf.end,z['endMm'])<TOL and [v.value for v in e.get_xdata('TA_OFFSET')]==[z['id'],digest],'CAD identity')
            return d
        file=folder/'offset.dxf'; doc.saveas(file); d=check(file); d.modelspace().add_text('SYNTHETIC OFFSET ONLY - NOT FOR CONSTRUCTION',dxfattribs={'height':100}); d.saveas(folder/'review.dxf'); check(folder/'review.dxf')
        receipt={'parentSHA256':PIN,'candidateSHA256':digest,'sourceModelSHA256':g['sourceModelSHA256'],'analysisSHA256':c['analysisSHA256'],'chains':len(chains),'translatedChains':sum(any(z['translationMm']) for z in chains),'mappedBars':len(mapping),'members':len(section),'unchangedHoops':len(hoops),'checkedPairs':checked,'syntheticGapMm':gap,'independentMinimumChainGapMm':min_chain,'clearanceViolations':counts,'envelopeOverlaps':overlaps,'cadReadback':len(chains),'editedReopened':True,'adoptionAllowed':False,'engineeringApproved':False,'limitations':'Geometry only; 5 mm synthetic diagnostic not a code requirement. Hoop redesign, ends, stock/splices, section equilibrium and whole-model reanalysis remain open. Actual project denominator unknown.','files':{p.name:sha(p) for p in folder.iterdir()}}
        (folder/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); folder.rename(out)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__': run(*sys.argv[1:])
