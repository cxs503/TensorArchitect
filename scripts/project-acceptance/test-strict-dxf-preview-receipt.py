"""Synthetic defect reproduction, not original native-engine readback evidence."""
import importlib.util
import io
from pathlib import Path

import ezdxf

spec = importlib.util.spec_from_file_location('receiver', Path(__file__).with_name('strict-dxf-preview-receipt.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

for kind, n in [('residential', 2), ('office', 4)]:
    for rev in (0, 1):
        doc = ezdxf.new('R2018')
        doc.units = 4
        ms = doc.modelspace()
        for i in range(n):
            x = i * 5000
            w = 4000 + 500 * (i == 0) * rev
            ms.add_lwpolyline([(x, 0), (x+w, 0), (x+w, 3000), (x, 3000)], close=True)
            ms.add_text(f'空间{i+1} 面积 {w*3000/1e6} m²', dxfattribs={'insert': (x, 100)})
        stream = io.StringIO()
        doc.write(stream)
        base = stream.getvalue().encode()
        needle = b'100\nAcDbBlockTableRecord\n'
        assert needle in base
        bad = base.replace(needle, needle+b'310\n \n', 1)
        fixed, receipt = m.derive(bad, m.sha(bad))
        assert fixed == base and receipt['modelspaceEntities'] == 2*n
        assert receipt['units'] == 4 and not receipt['rawStrictPassed']
        assert receipt['derivedStrictPassed'] and not receipt['engineeringApproved']
        unrelated = bad.replace(b'100\nAcDbEntity\n', b'100\nAcDbEntity\n310\n \n', 1)
        truncated = bad+b'310\n'
        for raw, expected in [(bad, '0'*64), (base, m.sha(base)), (truncated, m.sha(truncated)), (unrelated, m.sha(unrelated))]:
            try:
                m.derive(raw, expected)
                raise AssertionError('unexpected acceptance')
            except (ValueError, ezdxf.DXFStructureError):
                pass
        print(kind, rev, receipt)
print('4/4 derived strict, 16/16 negatives')
