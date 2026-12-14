"""Combine separately received geometry and math without upgrading to installation service."""
import csv,json,hashlib,sys
from pathlib import Path
root=Path(sys.argv[1]);rows=[]
for case in ('BASELINE','CANDIDATE','BAD-ORDER','ROOM-OVERLOAD','COIL-FAIL'):
 d=root/case;g=json.loads((d/'mixer-geometry-receipt.json').read_text());s=json.loads((d/'route-receipt.json').read_text());r=json.loads((d/'calculation.json').read_text())['results'];a=json.loads((d/'audit.log').read_text());sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest();assert g['modelFileSHA256']==sha(d/'model.json') and g['calculationFileSHA256']==sha(d/'calculation.json');assert all(q['installationServiceW'] is None for q in r['receipt']['rows']);assert g['installationApproved'] is False and s['installationApproved'] is False
 blockers=['unverified-manufacturer-ports-fittings','unverified-other-connectors-and-building'];
 if g['status']!='LOCAL-PORT-CANDIDATE':blockers.append('local-port-or-route-failed')
 if not g['headroomScreenPassed']:blockers.append('synthetic-height-screen-failed')
 if r['receipt']['status']=='FAILED':blockers.append('mathematical-room-or-coil-service-failed')
 record={'case':case,'status':'BLOCKED-INSTALLATION','mathematicalStatus':r['receipt']['status'],'localGeometryStatus':g['status'],'headroomScreenPassed':g['headroomScreenPassed'],'minimumEnvelopeM':g['minimumEnvelopeM'],'blockers':blockers,'inputSHA256':s['inputSHA256'],'modelSHA256':g['modelFileSHA256'],'calculationSHA256':g['calculationFileSHA256'],'geometryReceiptSHA256':sha(d/'mixer-geometry-receipt.json'),'installationServiceW':None,'actualProjectCoverageDenominator':None,'coverage':'2 changed connectors / 6; 2 served synthetic spaces / 22; no approved real project','numericChecks':a['numericalChecks']};(d/'delivery-receipt.json').write_text(json.dumps(record,indent=2)+'\n');rows.append({'case':case,'totalSupplyLPS':1000*s['flowM3S'],'outdoorDryAirFraction':s['outdoorFraction'],'outdoorDryAirKgS':sum(q['outdoorDryAirKgS'] for q in r['roomRows']),'pressurePa':s['pressurePa'],'shaftPowerW':s['shaftPowerW'],'coolingW':s['coolingW'],'recircMixerLossPa':s['lossByConnector']['recirc-mixer'],'outdoorMixerLossPa':s['lossByConnector']['outdoor-mixer'],'localGeometryStatus':g['status'],'headroomScreenPassed':g['headroomScreenPassed'],'installationStatus':record['status']})
with (root/'comparison.csv').open('w') as f:w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
assert all(x['installationStatus']=='BLOCKED-INSTALLATION' for x in rows)
