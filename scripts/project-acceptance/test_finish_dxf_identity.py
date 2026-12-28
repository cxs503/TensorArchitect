"""Cross-format tests using real production sheets, ezdxf and a temporary archive."""
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

import ezdxf
from finish_dxf_receipt import receive, digest


PRODUCE = """
import {createProductionSheets, productionSheetFiles} from './dist/core/production-drawings.js';
import {hashJSON} from './dist/core/production-data.js';
const rooms = [['house','ground','living'],['office','upper','work']];
const inputSHA256 = await hashJSON({rooms,revision:2});
const association = {inputSHA256,projectSHA256:await hashJSON(rooms)};
const sheets = [], files = [];
for(const [buildingId,levelId,spaceId] of rooms) {
  const taskId='finish-'+await hashJSON([buildingId,levelId,spaceId]);
  const table={id:'schedule',title:'饰面',columns:[{key:'room',label:'房间'}],rows:[{room:spaceId}]};
  const drawings=createProductionSheets({tables:[table]},{
    projectName:'Cross-format',discipline:'interiors',taskId,revision:2,inputSHA256});
  for(const s of drawings) sheets.push({sheetId:s.id,title:s.title,buildingId,levelId,spaceId,
    sourceReferences:s.sourceReferences,scaleLabel:s.scaleLabel,
    dxf:'drawings/'+s.id+'.dxf',svg:'drawings/'+s.id+'.svg'});
  files.push(...productionSheetFiles(drawings));
}
console.log(JSON.stringify({association,sheets,files}));
"""


class SheetIdentity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = subprocess.check_output(
            ['node', '--input-type=module', '-e', PRODUCE],
            cwd=Path(__file__).resolve().parents[2])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'batch.zip'
        self.manifest = json.loads(self.raw)
        self.files = {f['name']: f['content'].encode() for f in self.manifest.pop('files')}
        self.manifest.update(engineeringApproved=False, readyForConstruction=False,
                             wholeProjectBudget=None)
        self.first, self.second = self.manifest['sheets']

    def archive(self):
        self.manifest['files'] = [{'name': n, 'sha256': digest(b)} for n, b in self.files.items()]
        with zipfile.ZipFile(self.path, 'w') as z:
            z.writestr('manifest.json', json.dumps(self.manifest))
            for n, b in self.files.items():
                z.writestr(n, b)
        a = self.manifest['association']
        return self.path, digest(self.path.read_bytes()), a['projectSHA256'], a['inputSHA256']

    def edit(self, operation):
        name = self.first['dxf']
        doc = ezdxf.read(io.StringIO(self.files[name].decode()))
        operation(doc)
        buf = io.StringIO()
        doc.write(buf)
        self.files[name] = buf.getvalue().encode()

    def test_production_pair(self):
        result = receive(*self.archive())
        self.assertEqual(len(result['sheets']), 2)
        self.assertFalse(result['engineeringApproved'])

    def test_rehashed_sheet_swap(self):
        x, y = self.first['dxf'], self.second['dxf']
        self.files[x], self.files[y] = self.files[y], self.files[x]
        with self.assertRaisesRegex(ValueError, 'primitive mismatch'):
            receive(*self.archive())

    def test_changed_room(self):
        self.first['spaceId'] = 'unrelated'
        with self.assertRaisesRegex(ValueError, 'room binding'):
            receive(*self.archive())

    def test_shifted_line(self):
        def shift(doc):
            doc.modelspace().query('LINE')[0].dxf.start += (1, 0, 0)
        self.edit(shift)
        with self.assertRaisesRegex(ValueError, 'primitive mismatch'):
            receive(*self.archive())

    def test_plot_disabled(self):
        self.edit(lambda doc: setattr(doc.layers.get('TA_TEXT').dxf, 'plot', 0))
        with self.assertRaisesRegex(ValueError, 'not printable'):
            receive(*self.archive())

    def test_hidden_frame(self):
        self.edit(lambda doc: doc.layers.get('TA_FRAME').freeze())
        with self.assertRaisesRegex(ValueError, 'not printable'):
            receive(*self.archive())

    def test_invisible_entity(self):
        self.edit(lambda d: setattr(d.modelspace().query('TEXT')[0].dxf, 'invisible', 1))
        with self.assertRaisesRegex(ValueError, 'not printable'):
            receive(*self.archive())

    @unittest.skipUnless(os.environ.get('TA_PROOF_FONT'), 'set TA_PROOF_FONT to a CJK font')
    def test_print_gate(self):
        from finish_dxf_plot import proof
        pdf = self.path.with_suffix('.pdf')
        args = os.environ['TA_PROOF_FONT'], int(os.environ.get('TA_FONT_INDEX', '0')), pdf
        result = proof(*self.archive(), *args)
        self.assertEqual(len(result['sheets']), 2)
        pdf.unlink()
        self.edit(lambda doc: doc.layers.get('TA_TEXT').off())
        with self.assertRaisesRegex(ValueError, 'not printable'):
            proof(*self.archive(), *args)
        self.assertFalse(pdf.exists())
