"""Independent CAD/CSV receiving of a synthetic review package; never design approval."""
import argparse
import collections
import csv
import hashlib
import json
import math
from pathlib import Path

import ezdxf


def verify(root, edited):
    root = root.resolve()
    edited = edited.resolve()
    assert root != edited and root not in edited.parents
    load = lambda name: json.loads((root / name).read_text(encoding='utf-8'))
    index = load('review-package-index.json')
    assert index['format'] == 'tensorarchitect-floor-biaxial-review-package'
    assert index['reviewOnly'] and all(index[k] is False for k in ('fullLengthVerified', 'engineeringApproved', 'regulatoryComplianceChecked', 'readyForConstruction', 'quantityRelease'))
    refs = {f['name']: f['sha256'] for f in index['fileRefs']}
    assert len(refs) == len(index['fileRefs']) == index['counts']['files']
    assert {str(p.relative_to(root).as_posix()) for p in root.rglob('*') if p.is_file()} == set(refs) | {'review-package-index.json'}
    for name, digest in refs.items():
        path = (root / name).resolve()
        assert root in path.parents and hashlib.sha256(path.read_bytes()).hexdigest() == digest
    calc = load('calculation/biaxial-calculation.json')
    book = load('section/review-book-index.json')
    spatial = load('spatial/spatial-review-index.json')
    preview = load('preview/review-coverage.json')
    for obj, key in [(calc, 'calculationBindingSHA256'), (book, 'reviewBookBindingSHA256'), (spatial, 'spatialBindingSHA256'), (preview, 'previewBindingSHA256')]:
        assert obj['bindingSHA256'] == index['binding'][key]
    with (root / 'calculation/biaxial-stations.csv').open(encoding='utf-8-sig', newline='') as f:
        station = list(csv.DictReader(f))
    assert len(station) == len(calc['ledger']) == index['counts']['stations']
    for a, b in zip(station, calc['ledger']):
        for k in ('memberId', 'objectId', 'childId', 'combinationId', 'side'):
            assert a[k] == b[k]
        for k in ('sourceStationM', 'axialKN', 'momentXKNm', 'momentYKNm', 'maxScaledResidual'):
            assert math.isclose(float(a[k]), b[k], rel_tol=1e-12, abs_tol=1e-12)
        assert a['bindingSHA256'] == calc['bindingSHA256'] and a['witness'] == str(b['witness']).lower()
    assert len(index['members']) == index['counts']['sourceMembers']
    for m in index['members']:
        for f in [*m['memberDrawings'], m['sectionSheet'], m['spatialSheet']]:
            assert refs[f['name']] == f['sha256']
        assert m['sectionSheet']['located'] == m['spatialSheet']['located'] == m['editableGeometry']
        assert len(m['memberDrawings']) == (2 if m['editableGeometry'] else 0)
    sections = {'section/' + x['name']: x for l in book['levels'] for x in l['pages']}
    projections = {'spatial/' + x['name']: x for x in spatial['levels']}
    counts = collections.Counter()
    read = edit = 0
    for name in refs:
        if not name.endswith('.dxf'):
            continue
        doc = ezdxf.readfile(root / name)
        audit = doc.audit()
        assert not audit.errors and not audit.fixes, name
        model = doc.modelspace()
        if name in sections:
            expected = sum(len(m['memberDrawings']) > 0 for m in index['members'] if m['sectionSheet']['name'] == name)
            assert sum(e['sectionCenterMm'] is not None for e in sections[name]['entries']) == expected
        if name in projections:
            lines = []
            for e in projections[name]['entries']:
                for q in ([] if e['axis'] is None else [e['axis'], *e['bars']]):
                    x, y = q['startMm'][:2]
                    a, b = q['endMm'][:2]
                    if q['kind'] == 'point-symbol':
                        lines.extend([((x-15, y), (x+15, y)), ((x, y-15), (x, y+15))])
                    else:
                        lines.append(((x, y), (a, b)))
            actual = [(tuple(l.dxf.start)[:2], tuple(l.dxf.end)[:2]) for l in model.query('LINE')]
            assert len(actual) == len(lines)
            for a, b in zip(actual, lines):
                assert all(math.isclose(x, y, abs_tol=.001, rel_tol=0) for q, r in zip(a, b) for x, y in zip(q, r))
        read += 1
        counts.update(e.dxftype() for e in model)
        entity = next(iter(model.query('LINE')), None)
        if entity is None:
            entity = next(iter(model.query('CIRCLE')), None)
        assert entity is not None, name
        field = 'start' if entity.dxftype() == 'LINE' else 'center'
        old = getattr(entity.dxf, field)
        setattr(entity.dxf, field, (old.x + 1, old.y, old.z))
        handle = entity.dxf.handle
        dest = edited / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        doc.saveas(dest)
        reopened = ezdxf.readfile(dest)
        assert not reopened.audit().errors and math.isclose(getattr(reopened.entitydb[handle].dxf, field).x, old.x + 1, abs_tol=1e-9)
        edit += 1
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == refs[name]
    return dict(bindingSHA256=index['bindingSHA256'], files=len(refs)+1, csvRows=len(station), maxResidual=max((r['maxScaledResidual'] for r in calc['ledger']), default=None), dxfRead=read, editReopen=edit, entities=dict(counts), auditErrors=0, auditFixes=0)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('edited', type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(args.package, args.edited), indent=2))
