"""Independent ezdxf receipt of emitted rough-host cuts; not target client approval."""
from pathlib import Path
import json
import math
import sys
import ezdxf

root = Path(sys.argv[1])
count = lines = typed = expected_lines = layer_dims = 0

def expected_layer_segments(cut):
    layers = cut['constructionLayers']
    assert layers and all(math.isfinite(l['thickness']) and l['thickness'] > 0 for l in layers)
    t = sum(l['thickness'] for l in layers)
    v = -t / 2
    boundaries = [v]
    for layer in layers:
        assert abs(layer['v0M'] - v) < 1e-8
        v += layer['thickness']
        assert abs(layer['v1M'] - v) < 1e-8
        boundaries.append(v)
    assert cut['axes'] in (['u', 'v'], ['v', 'z'])
    def point(u, v):
        return (u, v) if cut['axes'] == ['u', 'v'] else (v, u)
    expected = []
    end = -math.inf
    for a, b in cut['solidIntervalsM']:
        assert math.isfinite(a) and math.isfinite(b) and end < a < b
        end = b
        lo, hi = boundaries[0], boundaries[-1]
        expected.extend((point(a, v), point(b, v)) for v in boundaries)
        expected.extend((point(u, lo), point(u, hi)) for u in (a, b))
    return expected

def segment_key(a, b):
    return tuple(sorted((tuple(round(x, 8) for x in a), tuple(round(x, 8) for x in b))))

for idx in sorted(root.glob('*/*/index.json')):
    j = json.loads(idx.read_text())
    assert [s['diagram']['id'] for s in j['sheets'][-2:]] == ['host-window-plan-cut', 'host-window-vertical-cut']
    for s in j['sheets'][-2:]:
        p = idx.parent / (s['id'] + '.dxf')
        raw = p.read_bytes()
        d = ezdxf.readfile(p)
        assert d.units == 4
        ents = [e for e in d.modelspace().query('LINE') if e.dxf.layer == 'TA_GEOMETRY']
        r = s['sourceReferences'][0]
        seg = s['diagram']['lines']
        assert len(ents) == len(seg)
        cut = s['diagram']['cut']
        if 'constructionLayers' in cut:
            expected = expected_layer_segments(cut)
            def source_point(p):
                return tuple((p[k] - r['paperOriginMm'][k]) * r['scale'] / 1000 + r['sourceOrigin'][k] for k in range(2))
            actual = [segment_key(source_point(e.dxf.start), source_point(e.dxf.end)) for e in ents]
            assert sorted(actual) == sorted(segment_key(a, b) for a, b in expected), 'typed layer cut mismatch'
            expected_lines += len(expected)
            typed += 1
            # Actual dimension witness lines and visible labels in the received
            # A3 DXF. Recover source lengths independently from paper scale.
            links = cut['layerDimensions']
            assert len(links) == len(cut['constructionLayers'])
            dim_lines = list(d.modelspace().query('LINE[layer=="TA_TABLE"]'))
            assert len(dim_lines) == 5 * len(s['diagram']['dimensions'])
            labels = []
            for label in d.modelspace().query('TEXT[layer=="TA_TEXT"]'):
                try:
                    labels.append(float(label.dxf.text))
                except ValueError:
                    pass
            assert len(labels) == len(s['diagram']['dimensions'])
            anchor = cut['solidIntervalsM'][-1][1]
            for i, link in enumerate(links):
                layer = cut['constructionLayers'][i]
                assert (link['layerIndex'], link['typeId'], link['materialId']) == (i, layer['typeId'], layer['materialId'])
                k = link['dimensionIndex']; witness_a, witness_b, dim, _, _ = dim_lines[k*5:k*5+5]
                is_plan = cut['axes'] == ['u', 'v']
                point = lambda v: (anchor, v) if is_plan else (v, anchor)
                for actual, expected in [(source_point(witness_a.dxf.start), point(layer['v0M'])),
                                         (source_point(witness_b.dxf.start), point(layer['v1M']))]:
                    assert all(abs(a-b) < 1e-7 for a,b in zip(actual, expected))
                expected_mm = layer['thickness'] * 1000
                assert abs(dim.dxf.start.distance(dim.dxf.end) * r['scale'] - expected_mm) < 1e-5
                assert abs(labels[k] - expected_mm) < 1e-6
                assert abs(link['thicknessM'] - layer['thickness']) < 1e-8
                layer_dims += 1
        else:
            expected_lines += 4 * len(cut['solidIntervalsM'])
        for e, ln in zip(ents, seg):
            for a, b in [(e.dxf.start, ln['a']), (e.dxf.end, ln['b'])]:
                assert all(abs(a[k] - ((b[k] - r['sourceOrigin'][k]) * 1000 / r['scale'] + r['paperOriginMm'][k])) < 1e-6 for k in range(2))
        x = ents[0].dxf.end.x + 1
        ents[0].dxf.end = (x, ents[0].dxf.end.y, 0)
        new = p.with_suffix('.edited.dxf')
        d.saveas(new)
        e = [e for e in ezdxf.readfile(new).modelspace().query('LINE') if e.dxf.layer == 'TA_GEOMETRY'][0]
        assert abs(e.dxf.end.x - x) < 1e-8
        assert p.read_bytes() == raw
        count += 1
        lines += len(ents)
assert count == 8 and lines == expected_lines, (count, lines, expected_lines)
# Preserve the original unlayered regression baseline.
if not typed:
    assert lines == 80, lines
print('DXF cut edit/reopen:', count, 'geometry lines:', lines, 'source-linked layer dimensions:', layer_dims)
