import json, math, hashlib
from pathlib import Path
root=Path(__file__).resolve().parent
rd=lambda d,n:json.loads((root/d/n).read_text())
# Recompute from published synthetic room state and geometry, no JS imports.
checks=[]
for folder in ['input','candidate-input','vertical-input']:
 m=rd(folder,'model.json');r=rd(folder,'calculation.json')['results'];raw=rd(folder,'input.json')['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput']['returnPressureInput'];s=raw['returnInput']['roomServiceInput'];room=s['rooms'][0];t=room['temperatureC'];p=s['supply']['pressurePa'];pv=room['relativeHumidity']*610.94*math.exp(17.625*t/(243.04+t));w=.621945*pv/(p-pv);v=287.055*(t+273.15)*(1+w/.621945)/p;rho=(1+w)/v
 o={x['id']:x for x in m['bim']['elements']};c={x['objectId']:x for x in r['components']}
 for a in raw['ductConditions']:
  g=o[a['id']]['geometry'];l=math.dist(g['start'],g['end']);b,h=[g[k]-2*g['wallThickness'] for k in ['width','height']];A=b*h;D=2*A/(b+h);K=(a['darcyFactor']*l/D+a['localK'])*rho/(2*A*A);d=c[a['id']];assert math.isclose(K,d['lossK'],rel_tol=1e-11);assert math.isclose(K*d['flowM3S']**2,d['lossPa'],rel_tol=1e-11);checks.append({'case':folder,'object':a['id'],'lengthM':l,'K':K,'lossPa':K*d['flowM3S']**2})
 # All branches and both air boundaries share dry mass, not volumetric flow.
 total=sum(x['dryAirKgS'] for x in r['roomRows']); assert math.isclose(total,r['thermalDuty']['totalDryAirKgS'],rel_tol=1e-10); assert math.isclose(total,r['thermalDuty']['outdoorDryAirKgS']+r['thermalDuty']['recirculatedDryAirKgS'],rel_tol=1e-10);assert all(x['installationServiceW'] is None for x in r['receipt']['rows'])
 print(folder,'mass',total,'return ducts',len(raw['ductConditions']))
# Independent exact axis-aligned vertical penetration size (gross + 50mm/side)
g=next(e['geometry'] for e in rd('vertical-input','model.json')['bim']['elements'] if e['id']=='r-trunk');assert g['start'][:2]==g['end'][:2];o=next(e for e in rd('vertical-output','coordination-receipt.json')['penetrations'] if e['objectId']=='r-trunk');assert math.isclose(o['widthM'],g['width']+.1);assert math.isclose(o['depthM'],g['height']+.1);assert o['approval'] is None and o['firestop'] is None
for name,digest in rd('.', 'historical-source-receipt.json')['runtimeGitBlobSHA1'].items():
 data=(root/'source'/name).read_bytes();assert hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()==digest,name
print('independent return loss rows:',len(checks),'historical runtime blob hashes:',len(rd('.','historical-source-receipt.json')['runtimeGitBlobSHA1']),'vertical opening verified; all installation approvals null')
(root/'independent-calculation.json').write_text(json.dumps(checks,indent=2)+'\n')
