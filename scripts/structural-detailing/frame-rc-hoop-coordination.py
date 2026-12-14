"""Public synthetic WP-011 coordination only; never adopt or release construction geometry."""
import csv, json, math, runpy, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
import ezdxf
from ezdxf.math import OCS
from scipy.optimize import lsq_linear

HERE=Path(__file__).resolve().parent
PARENT='4c9a1f21c17b821bb0c392b95686180319ef6109c0253fb1966e33f434fb049f'
GAP=5.; GUARD=1e-7

def run(root,out,mode='narrow'):
    root,out=Path(root).resolve(),Path(out).resolve()
    prev=runpy.run_path(str(HERE/'frame-rc-joint-receipt.py')); need,sha=prev['need'],prev['sha']
    need(not out.exists(),'output exists')
    parent=root/'offset-v2/offset-candidate.json'; need(sha(parent)==PARENT,'offset pin')
    c=json.loads(parent.read_text()); g,bars=prev['load'](root/'trial')
    need(c['adoptionAllowed'] is False and c['sourceModelSHA256']==g['sourceModelSHA256'] and c['analysisSHA256']==sha(root/'analysis/calculation-4.json'),'parent identity')
    run=subprocess.run(['node',str(HERE/'frame-rc-hoop-screen.mjs'),str(root),mode],check=True,capture_output=True,text=True)
    screen=json.loads(run.stdout); need(screen['parentOffsetSHA256']==PARENT and screen['analysisSHA256']==c['analysisSHA256'] and screen['rowCount']==6240,'screen identity')
    members={m['memberId']:m for m in g['members']}; res={m['memberId']:m for m in screen['results']}; need(len(members)==len(res)==160 and members.keys()==res.keys(),'member coverage')
    need(all(z['status']=='within-ideal-steel-model' for z in res.values()),'ideal steel screening failed for '+str(sum(z['status']!='within-ideal-steel-model' for z in res.values()))+' hosts')
    rings=screen['rings']; chord=.1; refmax=0.; maxscreen=0.; minwrap=float('inf'); maxpitch=0.; moved=0; totals={}; quantity=[]; pieces=[]
    # Independently check exact analytic rounded-rectangle length/area and nominal mass.
    for ring in rings:
        w,h=ring['widthMm'],ring['heightMm']; R=20.
        length=2*(w+h-4*R)+2*math.pi*R; area=w*h-(4-math.pi)*R**2
        need(abs(length-ring['centerlineLengthMm'])<1e-8 and abs(area-ring['enclosedCenterlineAreaMm2'])<1e-8,'analytic ring reference')
        need(abs(length*math.pi*25*7850/1e9-ring['nominalMassKg'])<1e-12 and ring['maxAxialSurfaceSagittaMm']<=chord and ring['diameterMm']==10,'mass or chord bound')
    analysis=json.loads((root/'analysis/calculation-4.json').read_text()); case=[*analysis['loadCases'],*analysis['combinations']]; caseMaps=[{m['id']:m for m in x['members']} for x in case]
    for m in g['members']:
        mid=m['memberId']; z=res[mid]; axis=z['axis']; ring=rings[axis]; w,h=ring['widthMm'],ring['heightMm']; st=np.array(z['stationsMm']);
        need(z['objectId']==m['objectId'] and z['actionHash']==m['actionHash'] and z['stationsMm']==m['stationsMm'] and st[0]==50 and abs(z['spanMm']-st[-1]-50)<GUARD,'changed stations/identity')
        need(np.max(np.diff(st))<=200+GUARD and np.min(np.diff(st))>=15-GUARD,'station bound'); maxpitch=max(maxpitch,float(np.max(np.diff(st))))
        need(w/2+5<=200-30+GUARD and h/2+5<=200-30+GUARD,'trial cover')
        # Rounded rectangle signed distance to centerline, evaluated at each unchanged longitudinal section patch.
        # Negative inside, require bar envelope (radius 10) inside hoop inner surface (radius 5).
        for b in c['sectionPatchesByMember'][mid]:
            q=np.abs([b['xMm'],b['yMm']])-np.array([w/2-20,h/2-20]); d=np.linalg.norm(np.maximum(q,0))+min(max(q),0)-20
            minwrap=min(minwrap,float(-d-15)); need(-d-15>GAP,'longitudinal outside/too close to nominal hoop')
        need(len(z['caseChecks'])==39,'screen rows'); by={a['caseId']:a for a in z['caseChecks']}; need(len(by)==39,'duplicate screen row')
        for ca,cm in zip(case,caseMaps):
            for s in cm[mid]['samples']:
                key=f"{ca['selection']['id']}:{s['x']:g}"; # JS number spelling differs for noninteger stations; use numerical match.
                hits=[a for a in by if a.split(':')[0]==ca['selection']['id'] and float(a.split(':')[1])==s['x']]; need(len(hits)==1,'missing case station')
                row=by.pop(hits[0]); x=s['Vy']/(2*ring['leverArmXmm']); y=s['Vz']/(2*ring['leverArmYmm']); q=1000*s['T']/(2*ring['enclosedCenterlineAreaMm2']); f=z['maximumPitchMm']/(math.pi*25*300)
                expected=dict(bottomX=abs(x+q)*f,topX=abs(x-q)*f,rightY=abs(y+q)*f,leftY=abs(y-q)*f)
                refmax=max(refmax,max(abs(expected[k]-row['legUtilizations'][k]) for k in expected)); maxscreen=max(maxscreen,max(expected.values()))
        need(not by,'extra case station')
    need(refmax<1e-12,'independent ideal shear reference')
    for z in c['chains']:
        p=np.array([z['startMm'],z['endMm']]); pieces.append((z['id'],'chain',p,z['diameterMm']/2,0.,'',None)); quantity.append([z['id'],'chain',';'.join(x[0] for x in z['sources']),z['diameterMm'],z['lengthMm'],z['massKg'],'','', ''])
    for b in bars:
        if not b[2].startswith('H'): continue
        m=members[b[0]]; z=res[b[0]]; ring=rings[z['axis']]; t=z['stationsMm'][int(b[2][1:])-1]; a=m['axes']; xy=np.array(ring['centerlineMm']); xy=np.vstack([xy,xy[0]])
        pts=np.array(m['originMm'])+xy[:,0,None]*a['x']+xy[:,1,None]*a['y']+t*np.array(a['z']); need(np.max(np.abs((pts-np.array(m['originMm']))@np.array(a['z'])-t))<GUARD,'station geometry')
        moved+=int(np.max(np.abs(pts-b[3]))>GUARD); id=b[0]+'/'+b[2]; pieces.append((id,'hoop',pts,5.,chord,b[0],t)); quantity.append([id,'hoop',b[0],10,ring['centerlineLengthMm'],ring['nominalMassKg'],t,ring['widthMm'],ring['heightMm']]); totals[z['axis']]=totals.get(z['axis'],0)+1
    need(len(pieces)==3424 and len({x[0] for x in pieces})==3424 and sum(totals.values())==3232,'physical count')
    # All pairs screened with outward AABB inflation; 10 mm search allows a certified
    # minimum lower bound (otherwise untested pairs are >10 mm).
    search=10.; low=np.array([p.min(0)-r-e-search/2-GUARD for _,_,p,r,e,_,_ in pieces]); high=np.array([p.max(0)+r+e+search/2+GUARD for _,_,p,r,e,_,_ in pieces]); checked=0; independent=0; distError=0.; lower=search; violations=[]
    for i,(id,kind,p,r,e,_,_) in enumerate(pieces):
        js=np.where(np.all(low[i]<=high[i+1:],axis=1)&np.all(high[i]>=low[i+1:],axis=1))[0]+i+1
        for j in js:
            other,kind2,q,s,f,_,_=pieces[j]; d,k,l,*_=prev['distance'](p,q); gap=d-r-s-e-f-GUARD; checked+=1; lower=min(lower,gap)
            if gap<=GAP: violations.append((id,other,kind+'-'+kind2,float(gap)))
            if checked%211==1 or (gap<lower+1e-7 and independent<30):
                x,y=p[k:k+2]; a,b=q[l:l+2]; mat=np.column_stack([y-x,a-b]); ref=lsq_linear(mat,a-x,bounds=(0,1),tol=1e-13); err=abs(np.linalg.norm(mat@ref.x-(a-x))-d); distError=max(distError,float(err)); independent+=1; need(err<1e-5,'distance reference')
    need(not violations, f'{len(violations)} clearance violations; no candidate')
    # Candidate only. Geometry, host mappings, nominal quantities and screen are bound to one revision.
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        folder=Path(tmp)/'result'; folder.mkdir()
        candidate={**c,'parentOffsetSHA256':PARENT,'priorSectionReceiptSHA256':screen['priorSectionReceiptSHA256'],'ringFamilies':rings,'hoops':[{'id':id,'memberId':host,'stationMm':t,'diameterMm':2*r,'centerlineMm':p.tolist()} for id,k,p,r,e,host,t in pieces if k=='hoop'],'adoptionAllowed':False,'engineeringApproved':False,'readyForConstruction':False}
        # Parent flag is immutable historical identity; supersede the unchanged-hoops pointer explicitly.
        candidate['supersededOriginalHoopsGeometrySHA256']=candidate.pop('unchangedHoopsGeometrySHA256')
        file=folder/'candidate.json'; file.write_text(json.dumps(candidate,separators=(',',':'))+'\n'); digest=sha(file)
        (folder/'ideal-screen.json').write_text(json.dumps(screen,separators=(',',':'))+'\n')
        with (folder/'quantity.csv').open('w',newline='') as f: csv.writer(f).writerows([['candidateSHA256','pieceId','kind','sourceMembers','diameterMm','lengthMm','massKg','stationMm','widthMm','heightMm'],*[[digest,*q] for q in quantity]])
        with (folder/'quantity.csv').open() as f: rr=list(csv.reader(f)); need(rr[1:]==[[str(v) for v in [digest,*q]] for q in quantity],'quantity readback')
        doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_HOOP'); doc.layers.new('UNAPPROVED_LONGITUDINAL'); doc.layers.new('UNAPPROVED_HOOP'); model=doc.modelspace()
        for id,k,p,r,e,h,t in pieces:
            if k=='chain': ent=model.add_line(p[0],p[1],dxfattribs={'layer':'UNAPPROVED_LONGITUDINAL'})
            else:
                normal=members[h]['axes']['z']; ocs=OCS(normal); loc=np.array([ocs.from_wcs(v) for v in p[:-1]]); need(np.ptp(loc[:,2])<GUARD,'planar OCS'); ent=model.add_lwpolyline(loc[:,:2],format='xy',close=True,dxfattribs={'layer':'UNAPPROVED_HOOP','extrusion':normal,'elevation':float(loc[0,2])})
            ent.set_xdata('TA_HOOP',[(1000,id),(1000,digest)])
        def check(path):
            d=ezdxf.readfile(path); es=list(d.modelspace().query('LINE LWPOLYLINE')); need(d.units==4 and len(es)==len(pieces) and not d.audit().errors,'CAD count/audit')
            for ent,(id,k,p,r,e,h,t) in zip(es,pieces):
                if k=='chain': pp=np.array([ent.dxf.start,ent.dxf.end]); need(ent.dxftype()=='LINE','CAD type')
                else: need(ent.dxftype()=='LWPOLYLINE' and ent.closed,'CAD ring'); pp=np.array(list(ent.vertices_in_wcs())); pp=np.vstack([pp,pp[0]])
                need(pp.shape==p.shape and np.max(np.abs(pp-p))<GUARD and [v.value for v in ent.get_xdata('TA_HOOP')]==[id,digest],'CAD identity/geometry')
            return d
        cad=folder/'candidate.dxf'; doc.saveas(cad); d=check(cad); d.modelspace().add_text('PUBLIC SYNTHETIC - NOT FOR CONSTRUCTION',dxfattribs={'height':100}); d.saveas(folder/'review.dxf'); check(folder/'review.dxf')
        originalMass=3232*g['ring']['nominalMassKg']; newMass=sum(q[5] for q in quantity if q[1]=='hoop')
        receipt={'candidateSHA256':digest,'parentOffsetSHA256':PARENT,'sourceModelSHA256':c['sourceModelSHA256'],'analysisSHA256':c['analysisSHA256'],'priorSectionReceiptSHA256':screen['priorSectionReceiptSHA256'],'members':160,'retainedActions':6240,'hoops':3232,'changedShapeHoops':moved,'chains':192,'hoopsByAxis':totals,'maximumActualPitchMm':maxpitch,'endStationsMm':50,'minNominalWrapGapMm':minwrap,'globalPairs':len(pieces)*(len(pieces)-1)//2,'nearPairs':checked,'minimumGlobalConservativeGapMm':lower,'gapThresholdMm':GAP,'violations':0,'independentDistanceChecks':independent,'independentDistanceErrorMm':distError,'maxIdealSteelUtilization':maxscreen,'maxIndependentIdealSteelDifference':refmax,'originalHoopMassKg':originalMass,'newHoopMassKg':newMass,'totalNominalMassKg':sum(q[5] for q in quantity),'cadReadback':len(pieces),'editedReopened':True,'engineeringApproved':False,'adoptionAllowed':False,'readyForConstruction':False,'realProjectCoverageDenominator':None,'limitations':'Fixed public four-storey straight frame only. 5 mm diagnostic gap, conditional ideal steel shear/torsion model with explicit trial effective arms, not code design, concrete strut, longitudinal torsion, joint force transfer, confinement, end anchorage, stock, global stiffness feedback or IFC. CAD centerlines, not construction sheets. Prior axial/bending section receipt refers to parent offset only and is not reissued as new approval.','files':{p.name:sha(p) for p in folder.iterdir()}}
        (folder/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); folder.rename(out)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__': run(*sys.argv[1:])
