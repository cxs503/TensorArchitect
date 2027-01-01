"""Recheck retained native budget output and adversarial receipt inputs."""
import copy
import importlib.util
import json
import sys
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location('receipt', Path(__file__).with_name('native-budget-revision-receipt.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
archive = Path(sys.argv[1])
failures = []
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for use in ('residential', 'office'):
        pair = json.loads(z.read(use+'.json'))
        a, b = pair['before'], pair['after']
        req = {'projectId':a['projectId'],'currency':a['currency'],'before':{'revision':a['projectRevision'],'projectKey':a['projectKey']},'after':{'revision':b['projectRevision'],'projectKey':b['projectKey']},'affectedObjectIds':['L01-W-S']}
        assert len(mod.compare(a,b,req)['changed']) == 2
        def target(report):
            return next(r for r in report['rows'] if r['objectIds'] == ['L01-W-S'] and r['cost'] is not None)
        def hide_amount(report):
            row = target(report)
            report['knownCost'] -= row['cost']
            row['cost'] = None
        def hide_reason(report):
            row = next(r for r in report['rows'] if r['cost'] is None)
            row['status'] = 'priced'
        def omit_required_gap(report):
            report['missing'] = [m for m in report['missing'] if m['code'] != 'discipline-cost-missing']
        cases = {
            'suppressed-amount': hide_amount,
            'false-priced': hide_reason,
            'priced-with-reasons': lambda p: target(p).update(reasons=[{'code':'price-source-missing','message':'missing'}]),
            'wrong-currency-summary': lambda p: p['totals'][0].update(currency='USD'),
            'wrong-discipline-subtotal': lambda p: p['byDiscipline'][0].update(knownCost=0),
            'wrong-unpriced-count': lambda p: p['totals'][0].update(unpricedCount=0),
            'missing-required-discipline-gaps': omit_required_gap,
            'dropped-discipline-summary': lambda p: p['byDiscipline'].pop(0),
        }
        for label, mutate in cases.items():
            y = copy.deepcopy(b)
            mutate(y)
            # Missing-price row itself is affected for this test, so the gate must
            # reject the invalid state rather than rely on unrelated-object drift.
            r = copy.deepcopy(req)
            if label == 'false-priced':
                r['affectedObjectIds'].append(next(row['objectIds'][0] for row in b['rows'] if row['cost'] is None))
            try:
                mod.compare(a,y,r)
            except ValueError:
                print(use, label, 'REJECTED')
            else:
                failures.append((use,label))
                print(use, label, 'ACCEPTED INVALID')
assert not failures, failures
