"""Bind both candidate fittings, current route and moved penetration; never approve model."""
import json,hashlib
from pathlib import Path
P=Path; rd=lambda f:json.loads(P(f).read_text()); sha=lambda f:hashlib.sha256(P(f).read_bytes()).hexdigest()
a=rd('return-junction-input/input.json');d=rd('return-junction-input/calculation.json')['results'];c=rd('return-junction-output/coordination-receipt.json');old=rd('return-junction-prior-supply-tee-receipt.json');t=[rd(f'return-junction-{k}-tee/tee-receipt.json') for k in ['return','supply']]
def receive(v):
 if any(v[k]!=sha('return-junction-input/'+f) for k,f in [('sourceModelSHA256','model.json'),('sourceCalculationSHA256','calculation.json'),('sourceInputSHA256','input.json')]):raise ValueError('stale candidate source')
 if v['sourceThermalInputSHA256']!=a['thermalInputSHA256'] or v['sourceProjectSHA256']!=d['association']['projectSHA256']:raise ValueError('stale calculation identity')
 if v['installationApproved'] or v['installedService'] is not None:raise ValueError('unapproved candidate')
for v in t:receive(v)
try:receive(old)
except ValueError as e:stale=str(e)
else:raise AssertionError('old receipt accepted')
ports=[q for v in t for q in v['ports']];assert len(set(q['portId'] for q in ports))==len(ports)==6;assert len(set(q['peerPortId'] for q in ports))==6;assert set(q['systemId'] for q in ports)=={'SYS-AIR','SYS-RETURN'};assert all(q['physicalConnectionApproved'] is None for q in ports)
prior=next(q for q in rd('supply-output/coordination-receipt.json')['penetrations'] if q['objectId']=='r-trunk');current=next(q for q in c['penetrations'] if q['objectId']=='r-trunk');assert current['xMinM']>prior['xMaxM'];assert current['approval'] is None and current['firestop'] is None
report={'oldSupplyTeeRejected':stale,'currentThermalInputSHA256':a['thermalInputSHA256'],'currentCandidatePortCount':6,'candidateSystems':['SYS-AIR','SYS-RETURN'],'oldShaftRequest':prior,'currentShaftRequest':current,'oldShaftRequestSupersededNotApproved':True,'installationApproved':False,'sharedExtractionNamespaceFix':False}
P('return-junction-version-audit.json').write_text(json.dumps(report,indent=2)+'\n');print('prior receipt rejected; 6 distinct candidate port IDs; old opening superseded; no physical approval')
