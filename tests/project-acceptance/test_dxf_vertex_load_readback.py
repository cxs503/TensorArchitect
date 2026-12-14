import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

import ezdxf

path = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-vertex-load-readback.py'
spec = importlib.util.spec_from_file_location('vertex_load', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class VertexLoadReadback(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cad = self.root/'model.dxf'
        self.basis = self.root/'basis.txt'
        self.basis.write_text('15 kN/m over 8 m, shared equally between listed vertices')
        self.dossier = self.root/'project.json'
        self.request = self.root/'request.json'

    def setup_selection(self, points, unit=4, closed=False, block=False):
        d = ezdxf.new('R2013', units=unit)
        target = d.blocks.new('EXTERNAL') if block else d.modelspace()
        poly = target.add_polyline3d(points, close=closed, dxfattribs={'layer': 'selection'})
        d.saveas(self.cad)
        docs = [{'id': x.stem, 'originalName': x.name, 'sha256': hashlib.sha256(x.read_bytes()).hexdigest(),
                 'bytes': x.stat().st_size} for x in [self.cad, self.basis]]
        self.dossier.write_text(json.dumps({'id': 'project', 'sourceRevision': 5, 'documents': docs}))
        return {'projectId': 'project', 'sourceRevision': 5, 'drawingId': docs[0]['id'], 'basisId': docs[1]['id'],
                'drawingSHA256': docs[0]['sha256'], 'basisSHA256': docs[1]['sha256'], 'handle': poly.dxf.handle,
                'layer': 'selection', 'lineLoadKNPerM': 15, 'loadedLengthM': 8,
                'directionWCS': [0,-1,0], 'sourceNote': 'Basis specifies equal shares over an explicit length.'}

    def run_case(self, r):
        self.request.write_text(json.dumps(r))
        return module.inspect(self.cad, self.basis, self.dossier, self.request)

    def test_nonuniform_spatial_vertices_and_independent_tributary_length(self):
        r=self.setup_selection([(0,0,0),(0,3000,4000),(2000,3000,4000)])
        out=self.run_case(r)
        self.assertEqual(out['geometricPathLengthM'],7)
        self.assertEqual(out['vertices'][1]['pointM'],(0,3,4))
        self.assertEqual(out['totalForceKN'],[0,-120,0])
        self.assertEqual([row['forceKN'] for row in out['vertices']],[[0,-40,0]]*3)
        self.assertFalse(out['engineeringApproved'])
        self.assertEqual(self.run_case({**r,'lineLoadKNPerM':0})['totalForceKN'],[0,0,0])

    def test_rejects_changed_project_source_basis_and_invalid_direction(self):
        r=self.setup_selection([(0,0,0),(1,1,1)])
        for changed in [{'projectId':'other'},{'sourceRevision':4},{'basisId':'foreign'},{'handle':'FFFFFF'},
                        {'drawingSHA256':'0'*64},{'layer':'missing'},{'directionWCS':[0,0,2]},
                        {'loadedLengthM':0},{'lineLoadKNPerM':float('nan')}]:
            with self.subTest(changed=changed),self.assertRaises(ValueError):
                self.run_case({**r,**changed})
        self.basis.write_text('changed')
        with self.assertRaises(ValueError):self.run_case(r)

    def test_excludes_reused_vertices_closed_paths_blocks_and_unknown_units(self):
        for pts,kw in [([(0,0,0),(1,1,1),(0,0,0)],{}),
                       ([(0,0,0),(1,1,1)],{'closed':True}),
                       ([(0,0,0),(1,1,1)],{'block':True}),
                       ([(0,0,0),(1,1,1)],{'unit':0})]:
            with self.subTest(kw=kw),self.assertRaises(ValueError):
                self.run_case(self.setup_selection(pts,**kw))
