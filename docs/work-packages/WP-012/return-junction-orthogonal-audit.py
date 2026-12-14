import json,math,hashlib,csv
from pathlib import Path
from scipy.optimize import root
from collections import defaultdict
R=Path.cwd()
rd=lambda f:json.loads((R/f).read_text())
p=rd('return-junction-input/model.json'); raw=rd('return-junction-input/input.json'); r=rd('return-junction-input/calculation.json')['results']; old=rd('supply-input/calculation.json')['results']; co=rd('supply-input/supply-coefficients.json'); E={e['id']:e for e in p['bim']['elements']}; C={c['objectId']:c for c in r['components']};checks=[]
def near(a,b,label,tol=1e-10):
 assert math.isclose(a,b,rel_tol=tol,abs_tol=tol), (label,a,b);checks.append({'label':label,'independent':a,'reported':b,'absError':abs(a-b)})
for row in co:
 g=E[row['id']]['geometry'];length=math.dist(g['start'],g['end']);w,h=[g[k]-2*g['wallThickness'] for k in ['width','height']];area=w*h;dh=4*area/(2*(w+h));factor=(row['darcyFactor']*length/dh+row['localK'])*row['densityKgM3']/(2*area**2);near(length,row['lengthM'],row['id']+' length');near(area,row['innerAreaM2'],row['id']+' area');near(dh,row['hydraulicDiameterM'],row['id']+' Dh');near(factor,C[row['id']]['lossK'],row['id']+' coefficient')
# Solve the two room and two exterior loop balances directly as four nonlinear equations (rather than parallel-resistance reduction).
k=defaultdict(float)
for c in C.values():k[c['path']]+=c['lossK']*c['specificVolumeM3PerKgDryAir']**2
rooms=[x['spaceId'] for x in r['roomRows']];h=r['fan']['operatingPoint']['fanTotalPressurePa'];common=k['commonSupply']+k['commonReturn']+k['internal'];b=[k['supply:'+i]+k['return:'+i] for i in rooms];ke=k['outdoor']+k['exhaust'];kr=k['recirculation']
def eq(x):
 m0,m1,mo,mr=x;m=m0+m1;return [m-mo-mr,b[0]*m0*m0-b[1]*m1*m1,ke*mo*mo-kr*mr*mr,common*m*m+b[0]*m0*m0+ke*mo*mo-h]
s=root(eq,[.024,.021,.026,.019],tol=1e-12);assert s.success and min(s.x)>0 and max(abs(v) for v in eq(s.x))<1e-10,s
m0,m1,mo,mr=map(float,s.x);m=m0+m1;near(m,r['totalDryAirKgS'],'total dry mass');near(mo,r['outdoorDryAirKgS'],'outdoor mass');near(mr,r['recirculatedDryAirKgS'],'recirculation mass');near(mo/m,r['outdoorFraction'],'outdoor fraction');near(m0,r['roomRows'][0]['dryAirKgS'],'room 0 mass');near(m1,r['roomRows'][1]['dryAirKgS'],'room 1 mass')
for c in C.values():
 mass=mo if c['path'] in ('outdoor','exhaust') else mr if c['path']=='recirculation' else m0 if c['path'].endswith(rooms[0]) else m1 if c['path'].endswith(rooms[1]) else m;q=mass*c['specificVolumeM3PerKgDryAir'];dp=c['lossK']*q*q;near(q,c['flowM3S'],c['objectId']+' flow');near(dp,c['lossPa'],c['objectId']+' pressure loss');near(dp,c['inletPressurePa']-c['outletPressurePa'],c['objectId']+' pressure closure')
# Recompute all return coefficients directly from the geometry and declared conditions.
ci=raw['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput']; ri=ci['returnPressureInput']['returnInput'];
for cond in ci['returnPressureInput']['ductConditions']:
 id=cond['id'];g=E[id]['geometry'];length=math.dist(g['start'],g['end']);w,hh=[g[k]-2*g["wallThickness"] for k in ["width","height"]];area=w*hh;dh=4*area/(2*(w+hh));c=C[id];pv=.55*610.94*math.exp(17.625*26/(243.04+26));wr=.621945*pv/(101325-pv);vr=287.055*(26+273.15)*(1+wr/.621945)/101325;rho=(1+wr)/vr;near(vr,c['specificVolumeM3PerKgDryAir'],id+' specific volume');near((cond['darcyFactor']*length/dh+cond['localK'])*rho/(2*area**2),c['lossK'],id+' return coefficient')
# All route endpoints in world frame, and opposing terminal face normals.
levels={v['id']:v for v in p['levels']};buildings={v['id']:v for v in p['buildings']}
def world(id,which):
 e=E[id];l=levels[e['levelId']];b=buildings[l['buildingId']];return [v+d for v,d in zip(e['geometry'][which],[b['x'],b['y'],l['elevation']])]
for d in ri['ducts']:
 if d['downstreamId'] in {v['id'] for v in ri['ducts']}:near(math.dist(world(d['id'],'end'),world(d['downstreamId'],'start')),0,d['id']+' endpoint')
for q in ri['returns']:near(math.dist(q['portM'],world(q['ductId'],'start')),0,q['objectId']+' endpoint')
assert E['r-d0']['geometry']['end'][0]>E['r-d0']['geometry']['start'][0];assert E['r-d1']['geometry']['end'][0]<E['r-d1']['geometry']['start'][0];assert E['r-trunk']['geometry']['end'][2]>E['r-trunk']['geometry']['start'][2]
assert all(x['installationServiceW'] is None for x in r['receipt']['rows']); receipt=rd('return-junction-output/coordination-receipt.json');assert receipt['issuesByType'].get('CROSS-SYSTEM-OVERLAP',0)==0;assert receipt['issuesByType'].get('NONADJACENT-SYSTEM-OVERLAP',0)==0;assert receipt['installationApproved'] is False
oldpen=next(v for v in rd('supply-output/coordination-receipt.json')['penetrations'] if v['objectId']=='r-trunk');newpen=next(v for v in receipt['penetrations'] if v['objectId']=='r-trunk');assert oldpen['xMaxM']<newpen['xMinM'];assert newpen['approval'] is None and newpen['firestop'] is None
for name,digest in rd('historical-source-receipt.json')['runtimeGitBlobSHA1'].items():
 data=(R/'source'/name).read_bytes();assert hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()==digest,name
report={'checks':checks,'maxAbsError':max(x['absError'] for x in checks),'maxDirectLoopResidual':max(abs(v) for v in eq(s.x)),'sourceBlobsVerified':len(rd('historical-source-receipt.json')['runtimeGitBlobSHA1']),'installationApproved':False};(R/'return-junction-independent-audit.json').write_text(json.dumps(report,indent=2)+'\n');print('independent checks',len(checks),'max direct loop residual',report['maxDirectLoopResidual'],'source blobs',report['sourceBlobsVerified']);
