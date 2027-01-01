"""Replay actual synthetic combined-budget outputs, not fabricated budget rows."""
import copy
import importlib.util
import json
import sys
from pathlib import Path

spec = importlib.util.spec_from_file_location('receipt', Path(__file__).with_name('native-budget-revision-receipt.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
root = Path(sys.argv[1])
failures = []
for use in ('residential', 'office'):
    pair = json.loads((root / (use + '.json')).read_text())
    strict = json.loads((root / (use + '-strict.json')).read_text())
    a, b, stale = pair['before'], strict['strictMapped'], strict['fresh']
    def pin(report):
        return {'revision': report['projectRevision'], 'projectKey': report['projectKey'], 'projectSHA256': report['projectSHA256']}
    request = {'projectId': a['projectId'], 'currency': a['currency'], 'before': pin(a), 'after': pin(b), 'affectedObjectIds': ['L01-W-S', 'pipe-0']}
    assert stale['projectSHA256'] != b['projectSHA256']
    assert stale['projectKey'] == b['projectKey'] and stale['projectRevision'] == b['projectRevision']
    assert stale['rows'] == b['rows']
    result = mod.compare(a, b, request)
    assert len(result['changed']) == 2
    assert abs(float(result['knownSubtotalDelta']) - pair['summary']['delta']) < 1e-7
    cases = [('same-geometry-old-source', stale, copy.deepcopy(request))]
    for side in ('before', 'after'):
        missing = copy.deepcopy(request)
        del missing[side]['projectSHA256']
        cases.append(('missing-' + side + '-pin', b, missing))
    bad = copy.deepcopy(request)
    bad['after']['projectSHA256'] = '0' * 64
    cases.append(('wrong-full-pin', b, bad))
    for label, report, req in cases:
        try:
            mod.compare(a, report, req)
        except ValueError:
            print(use, label, 'REJECTED')
        else:
            failures.append((use, label))
            print(use, label, 'ACCEPTED INVALID')
    print(use, 'legitimate delta', result['knownSubtotalDelta'], 'unchanged', len(result['unchangedScopeIdentities']))
assert not failures, failures
