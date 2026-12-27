"""Independent ezdxf receiving check for the two synthetic window replay fixtures.
Usage: python validate-native-window-dxf.py <replay-dir> <new-output-dir>
Not a DWG, target-client, or construction acceptance test.
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import ezdxf


def require(ok, message):
    if not ok:
        raise ValueError(message)


def close(a, b):
    return math.isclose(a, b, rel_tol=0, abs_tol=1e-5)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def metadata(entity):
    if not entity.has_xdata('TA_BIM'):
        return {}
    return dict(v.split('=', 1) for c, v in entity.get_xdata('TA_BIM')
                if c == 1000 and '=' in v)


def geometry(path, project, level, kind, width, height):
    doc = ezdxf.readfile(path)
    require(doc.units == 4 and not doc.audit().errors, 'DXF units or audit')
    selected = [(e, metadata(e)) for e in doc.modelspace()
                if metadata(e).get('objectId') == 'WIN']
    require(selected and all(m.get('projectId') == project and m.get('levelId') == level
                            for _, m in selected), 'window identity')
    pts = [p for e, m in selected if e.dxftype() == 'LINE'
           and m.get('category') == 'window' and m.get('role') in ('projection', 'cut')
           for p in (e.dxf.start, e.dxf.end)]
    require(pts, 'missing physical window lines')
    bounds = [min(p.x for p in pts), max(p.x for p in pts),
              min(p.y for p in pts), max(p.y for p in pts)]
    require(close(bounds[1] - bounds[0], width), 'window geometry width')
    if kind == 'elevation':
        require(close(bounds[3] - bounds[2], height), 'window geometry height')
    else:
        dims = [(e.dxf.text, float(m['measurementMetres'])) for e, m in selected
                if e.dxftype() == 'TEXT' and m.get('role') == 'dimension-value']
        require(len(dims) == 1 and close(float(dims[0][0]), width)
                and close(dims[0][1] * 1000, width), 'window plan dimension')
    return doc, bounds


def pinned(path, expected):
    require(digest(path) == expected, 'drawing evidence digest mismatch')


def main():
    root, out = map(Path, sys.argv[1:])
    out.mkdir()  # exclusive, no overwrite of source evidence
    records = []
    negatives = 0
    for name, level, widths, height in [('office', 'L01', (1000, 1300), 1200),
                                         ('storage', 'L03', (1400, 1800), 1500)]:
        project = 'SYN-WINDOW-' + name
        prior = {}
        for revision, side, width in zip((1, 2), ('before', 'after'), widths):
            stem = name + '-' + side
            receipt = json.loads((root / (stem + '-drawing-evidence.json')).read_text())
            budget = json.loads((root / (stem + '-budget.json')).read_text())
            require(receipt['projectId'] == budget['projectId'] == project
                    and receipt['revision'] == budget['projectRevision'] == revision
                    and receipt['projectSHA256'] == budget['projectSHA256']
                    and receipt['levelId'] == budget['levelId'] == level
                    and receipt['objectId'] == 'WIN' and receipt['unit'] == 'mm', 'mixed receipt')
            files = receipt['files']
            require(set(files) == {stem + ext for ext in ('-plan.dxf', '-elevation.dxf', '.ifc', '-budget.json')}, 'inventory')
            for filename, sha in files.items():
                pinned(root / filename, sha)
            for kind in ('plan', 'elevation'):
                filename = stem + '-' + kind + '.dxf'
                path = root / filename
                doc, bounds = geometry(path, project, level, kind, width, height)
                doc.saveas(out / filename)
                _, reopened = geometry(out / filename, project, level, kind, width, height)
                require(all(close(a, b) for a, b in zip(bounds, reopened)), 'DXF save/reopen changed geometry')
                pinned(path, files[filename])
                if side == 'before':
                    prior[kind] = (path, bounds)
                else:
                    old, old_bounds = prior[kind]
                    require(close(bounds[0], old_bounds[0]) and all(close(bounds[i], old_bounds[i]) for i in (2, 3)), 'unintended window movement')
                    for check in (lambda: pinned(old, files[filename]),
                                  lambda: geometry(old, project, level, kind, width, height)):
                        try:
                            check()
                        except ValueError:
                            negatives += 1
                        else:
                            raise ValueError('old drawing accepted as new')
                records.append({'file': filename, 'revision': revision, 'boundsMm': bounds,
                                'sourceSHA256': files[filename], 'reopenedSHA256': digest(out / filename)})
    require(len(records) == 8 and negatives == 8, 'case coverage')
    report = {'ezdxf': ezdxf.__version__, 'drawings': records, 'staleRejections': negatives,
              'targetClientVerified': False, 'engineeringApproved': False}
    (out / 'dxf-receiving-report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
