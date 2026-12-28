"""Independent DXF receipt probe; no claim of target-client DWG/IFC acceptance."""
import hashlib, json, re, sys
from pathlib import Path
from collections import Counter
import ezdxf

root = Path(sys.argv[1])
counts = Counter()

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def edge(a, b):
    return tuple(sorted((tuple(round(float(x), 6) for x in a[:2]), tuple(round(float(x), 6) for x in b[:2]))))

for path in sorted(root.glob('*/*/*.dxf')):
    if path.stem.endswith('-edited'):
        continue
    source = json.loads((path.parent / 'expected.json').read_text())
    original = digest(path)
    doc = ezdxf.readfile(path)
    assert doc.units == 4, path
    msp = doc.modelspace()
    texts = [e.dxf.text for e in msp.query('TEXT')]
    assert any('合成工程' in s for s in texts), path
    assert any(re.fullmatch(r'INPUT SHA256 [0-9a-f]{64}', s) for s in texts), path
    views = [s for s in texts if s.startswith('VIEW-ID ')]
    if views:
        assert len(views) == 1
        view = json.loads(views[0].split(' ', 2)[2])
        diagram = next(d for d in source['diagrams'] if d['id'] == view)
        control = next(s for s in texts if s.startswith('SOURCE CONTROL M '))
        match = re.fullmatch(r'SOURCE CONTROL M ([^ ]+) PAPER MM ([^ ]+) SCALE 1:(\d+)', control)
        assert match, control
        origin, paper = [list(map(float, v.split(','))) for v in match.group(1, 2)]
        scale = int(match.group(3))
        def world(p):
            return [origin[i] + (p[i] - paper[i]) * scale / 1000 for i in range(2)]
        actual = [e for e in msp.query('LINE') if e.dxf.layer == 'TA_GEOMETRY']
        assert Counter(edge(world(e.dxf.start), world(e.dxf.end)) for e in actual) == Counter(edge(l['a'], l['b']) for l in diagram['lines']), path
        if view == 'finish-' + source['side']:
            # Finish drawing is ordered as outer 4 edges and explicit hole 4 edges.
            hole = [world(e.dxf.start) for e in actual[4:8]]
            span = [max(v[i] for v in hole) - min(v[i] for v in hole) for i in range(2)]
            assert all(abs(v - w) < 1e-6 for v, w in zip(span, source['expectedHole'])), path
            counts['hole_checks'] += 1
        if view == 'finish-elevations':
            assert any(abs(world(e.dxf.start)[1] - source['expectedZ']) < 1e-6 for e in actual), path
            counts['elevation_checks'] += 1
        counts['geometry_lines'] += len(actual)
        counts['views'] += 1
    # Modify a native TEXT entity in a detached copy, save, reopen and inspect.
    target = next(e for e in msp.query('TEXT') if 'TensorArchitect' == e.dxf.text)
    target.dxf.text = '接收测试-EDITED'
    output = path.with_name(path.stem + '-edited.dxf')
    doc.saveas(output)
    reopened = ezdxf.readfile(output)
    assert reopened.units == 4
    assert any(e.dxf.text == '接收测试-EDITED' for e in reopened.modelspace().query('TEXT'))
    assert digest(path) == original
    counts['files'] += 1
assert counts == Counter(files=20, views=12, geometry_lines=56, hole_checks=4, elevation_checks=4), counts
print(json.dumps(dict(counts), sort_keys=True))
