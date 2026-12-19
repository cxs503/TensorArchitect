import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
import ezdxf

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('receiving', ROOT / 'scripts/project-acceptance/dxf-native-receiving-audit.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


class NativeReceivingAudit(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.p = Path(self.temp.name)
        self.source = self.p / 'source.dxf'
        d = ezdxf.new('R2007', units=4)
        d.header['$DIMSTYLE'] = ''
        d.appids.new('TA_TEST')
        for y, tags in [(0, ['A', 'first']), (50, ['B', 'second'])]:
            e = d.modelspace().add_line((0, y), (100, y))
            e.set_xdata('TA_TEST', [(1000, t) for t in tags])
        d.saveas(self.source)

    def changed(self, change):
        d = ezdxf.readfile(self.source)
        change(d)
        p = self.p / 'changed.dxf'
        d.saveas(p)
        return M.audit(self.source, p)

    def test_actual_native_roundtrip(self):
        engine = ROOT / 'dist/vendor/native-dwg'
        code = '''import fs from 'node:fs';import {pathToFileURL} from 'node:url';
const [dir,src,out,dwg]=process.argv.slice(1);
const create=(await import(pathToFileURL(dir+'/native-dwg-engine.js').href)).default;
const m=await create({wasmBinary:fs.readFileSync(dir+'/native-dwg-engine.wasm'),print:()=>{},printErr:()=>{}});
m.FS.writeFile('/input.dxf',fs.readFileSync(src));
const c=m._ta_convert();if(c>=128)throw Error('encode '+c);
const b=m.FS.readFile('/output.dwg');if(Buffer.from(b.slice(0,6)).toString()!=='AC1032')throw Error('not R2018');fs.writeFileSync(dwg,b);
const r=m._ta_readback();if(r>=128)throw Error('readback '+r);fs.writeFileSync(out,m.FS.readFile('/readback.dxf'));'''
        out = self.p / 'actual.dxf'
        subprocess.run(['node', '--input-type=module', '-e', code, str(engine), str(self.source), str(out), str(self.p/'actual.dwg')], check=True, timeout=60)
        result = M.audit(self.source, out)
        self.assertTrue(result['passed'], result)
        self.assertEqual(result['source']['linkedEntities'], 2)
        self.assertFalse(result['engineeringApproved'])
        self.assertFalse(result['customerCadAccepted'])

    def test_actual_native_roundtrip_with_style(self):
        d = ezdxf.readfile(self.source)
        d.header['$DIMSTYLE'] = 'Standard'
        d.saveas(self.source)
        self.test_actual_native_roundtrip()
        result = M.audit(self.source, self.p / 'actual.dxf')
        self.assertEqual(result['source']['active'], 'STANDARD')
        self.assertEqual(result['readback']['active'], 'STANDARD')

    def test_swapped_metadata_rejected(self):
        def swap(d):
            a, b = list(d.modelspace()); x, y = list(a.get_xdata('TA_TEST')), list(b.get_xdata('TA_TEST'))
            a.set_xdata('TA_TEST', y); b.set_xdata('TA_TEST', x)
        r = self.changed(swap)
        self.assertFalse(r['passed']); self.assertEqual(r['missingPairedRecords'], 2)
        self.assertEqual(r['source']['linkedEntities'], r['readback']['linkedEntities'])

    def test_tag_order_and_geometry_rejected(self):
        for change in (lambda d: list(d.modelspace())[0].set_xdata('TA_TEST', [(1000,'first'),(1000,'A')]),
                       lambda d: setattr(list(d.modelspace())[0].dxf, 'end', (101,0,0))):
            self.assertFalse(self.changed(change)['passed'])

    def test_invalid_source_reference(self):
        d = ezdxf.readfile(self.source); d.header['$DIMSTYLE'] = 'ABSENT_STYLE'; d.saveas(self.source)
        r = self.changed(lambda d: d.header.__setitem__('$DIMSTYLE', ''))
        self.assertFalse(r['passed']); self.assertEqual(r['dimstyleFinding'], 'source-reference-unresolved')

    def test_valid_source_style_dropped(self):
        d = ezdxf.readfile(self.source); d.dimstyles.new('CUSTOM'); d.header['$DIMSTYLE'] = 'CUSTOM'; d.saveas(self.source)
        def drop(d):
            d.header['$DIMSTYLE'] = ''; d.dimstyles.remove('CUSTOM')
        r = self.changed(drop)
        self.assertFalse(r['passed']); self.assertEqual(r['dimstyleFinding'], 'readback-style-difference')

    def test_unsupported_xdata_rejected(self):
        r = self.changed(lambda d: list(d.modelspace())[0].set_xdata('TA_TEST', [(1070,1)]))
        self.assertFalse(r['passed']); self.assertIn('Unsupported XDATA', r['error'])


if __name__ == '__main__':
    unittest.main()
