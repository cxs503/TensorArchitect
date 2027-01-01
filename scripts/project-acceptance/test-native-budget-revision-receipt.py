"""Replay actual v2 budget-kind synthetic archive; no fabricated reports."""
import copy
import importlib.util
import json
import sys
import zipfile
from decimal import Decimal
from pathlib import Path

spec = importlib.util.spec_from_file_location('receipt', Path(__file__).with_name('native-budget-revision-receipt.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
archive, out = map(Path, sys.argv[1:3])
out.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for use, rows, delta in [('residential', 8, '-602.84'), ('office', 16, '-790.44')]:
        pair = json.loads(z.read(use+'.json'))
        a,b = pair['before'],pair['after']
        # Explicit target from the retained wall thickness change fixture.
        req = {'projectId':a['projectId'],'currency':'CNY','before':{'revision':a['projectRevision'],'projectKey':a['projectKey']},'after':{'revision':b['projectRevision'],'projectKey':b['projectKey']},'affectedObjectIds':['L01-W-S']}
        receipt = mod.compare(a,b,req)
        assert len(receipt['changed']) == 2 and len(receipt['unchangedScopeIdentities']) == rows-2
        assert len(receipt['unpricedBefore']) == len(receipt['unpricedAfter']) == 1
        assert mod.close(Decimal(receipt['knownSubtotalDelta']),Decimal(delta))
        assert receipt['totalCost'] is None and not receipt['engineeringApproved']
        bad = [lambda a,b,r:r['after'].update(projectKey='wrong'),lambda a,b,r:r.update(affectedObjectIds=['unrelated']),lambda a,b,r:b.update(scopeIdentityVersion=1),lambda a,b,r:b.update(knownCost=b['knownCost']+1),lambda a,b,r:b['rows'][0].update(sourceProjectKey=a['projectKey']),lambda a,b,r:b['rows'].append(copy.deepcopy(b['rows'][0])),lambda a,b,r:b['rows'][0].update(cost=b['rows'][0]['cost']+1),lambda a,b,r:b['rows'][0].update(priceSource=''),lambda a,b,r:b['rows'][0].update(provenance=[]),lambda a,b,r:b['rows'][0].update(name='unrelated drift'),lambda a,b,r:b.update(readyForConstruction=True),lambda a,b,r:r['after'].update(revision=r['before']['revision'])]
        for i,mutate in enumerate(bad):
            x,y,r=copy.deepcopy((a,b,req));mutate(x,y,r)
            try: mod.compare(x,y,r)
            except ValueError: pass
            else: raise AssertionError(f'{use}: negative {i} accepted')
        (out/(use+'-request.json')).write_text(json.dumps(req,indent=2))
        (out/(use+'-receipt.json')).write_text(json.dumps(receipt,ensure_ascii=False,indent=2))
        print(json.dumps({'use':use,'rows':rows,'changed':2,'unchanged':rows-2,'negativeChecks':len(bad),'delta':receipt['knownSubtotalDelta']}))
