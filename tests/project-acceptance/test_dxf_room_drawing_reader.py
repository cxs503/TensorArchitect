"""Independent room page acceptance must reject drift even with valid DXF syntax."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "reader", ROOT / "scripts/project-acceptance/room_drawing_reader.py")
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)


class RoomReceipt(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        payload = subprocess.check_output(['node','--input-type=module','-e',"""
import {createBimProject} from './dist/core/bim-model.js';
import {buildingProjectKey} from './dist/core/building-project.js';
import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';
import {createBimDrawingSet} from './dist/core/bim-drawings.js';
const base=createBimProject({floorCount:2});
const add=base.levels.map((l,i)=>({op:'add',collection:'rooms',value:{
  id:'Space-'+i,name:'核对 & 重名 <A>',levelId:l.id,
  profile:[[0,0],[6,0],[6,4],[0,4]],holes:[[[2,1],[4,1],[4,3],[2,3]]]
}}));
const p=applyAuthoringCommands(base,add);
console.log(JSON.stringify({p,key:buildingProjectKey(p),files:createBimDrawingSet(p).files}));
"""], cwd=ROOT)
        cls.base = json.loads(payload)

    def setUp(self):
        self.model = copy.deepcopy(self.base['p'])
        self.files = {r['name']:r['content'].encode() for r in self.base['files']}
        self.index = json.loads(self.files['BIM-drawings-index.json'])
        self.sheet = self.index['sheets'][-1]

    def read(self):
        return reader.validate_room_pages(self.files,self.model,self.index,self.base['key'])

    def test_two_levels_same_name_and_holes(self):
        existing, pages = self.read()
        self.assertEqual(len(existing), 6)
        self.assertEqual([r['modelLines'] for r in pages],[8,8])

    def test_missing_or_misbound_page(self):
        self.index['sheets'].pop()
        with self.assertRaisesRegex(ValueError,'room levels'):
            self.read()
        self.sheet['roomRegister']['revision'] += 1
        self.index['sheets'].append(self.sheet)
        with self.assertRaisesRegex(ValueError,'revision'):
            self.read()

    def test_source_geometry_not_just_consistency_between_outputs(self):
        for point in self.model['bim']['authoring']['rooms'][-1]['holes'][0]:
            point[0] += .01
        with self.assertRaisesRegex(ValueError,'source boundary'):
            self.read()

    def test_disallow_quantity_promotion_and_false_area(self):
        r = self.sheet['roomRegister']
        r['quantityEligible'] = True
        with self.assertRaisesRegex(ValueError,'review boundary'):
            self.read()
        r['quantityEligible'] = False
        r['rows'][0]['areaM2'] = 24
        with self.assertRaisesRegex(ValueError,'area'):
            self.read()

    def test_edited_dxf_with_unchanged_svg(self):
        name = self.sheet['dxf']
        doc = ezdxf.read(io.StringIO(self.files[name].decode()))
        item = next(e for e in doc.modelspace().query('TEXT') if e.dxf.text == '20.000')
        item.dxf.text = '24.000'
        out = io.StringIO()
        doc.write(out)
        self.files[name] = out.getvalue().encode()
        with self.assertRaisesRegex(ValueError,'editable text'):
            self.read()

    def test_stale_printable_book(self):
        name = 'BIM-drawing-book.html'
        self.files[name] = self.files[name].replace(self.files[self.sheet['svg']], b'')
        with self.assertRaisesRegex(ValueError,'printed page'):
            self.read()


if __name__ == '__main__':
    unittest.main()
