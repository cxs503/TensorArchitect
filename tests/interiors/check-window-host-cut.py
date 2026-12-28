"""Independent ezdxf receipt of emitted rough-host cuts; not target client approval."""
from pathlib import Path
import json
import sys
import ezdxf

root = Path(sys.argv[1])
count = lines = 0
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
assert count == 8 and lines == 80, (count, lines)
print('DXF cut edit/reopen:', count, 'geometry lines:', lines)
