"""Synthetic real DXF round trips; independent expected lengths in metres."""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('review', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-room-wall-face-review.py')
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class RoomWallFaceReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def sidecar(self, name, data):
        p = self.root/name
        p.write_text(json.dumps(data), encoding='utf-8')
        return p, sha(p)

    def fixture(self, unit=6, angle=0, scale=1, fmt='asc'):
        factor = .001 if unit == 4 else 1.
        d = ezdxf.new('R2013', units=unit)
        b = d.blocks.new('ROOM')
        def poly(pts):
            return b.add_lwpolyline([(x/factor,y/factor) for x,y in pts], close=True)
        def line(a,c):
            return b.add_line(tuple(x/factor for x in a), tuple(x/factor for x in c))
        outer = poly([(0,0),(6,0),(6,4),(0,4)])
        hole = poly([(2,1),(4,1),(4,3),(2,3)])
        pairs = [(line((5,0),(1,0)),line((1,-.2),(5,-.2))),
                 (line((2,0),(4,0)),line((2,-.4),(4,-.4))),
                 (line((6,1),(6,3)),line((5.8,1),(5.8,3))),
                 (line((2,1),(4,1)),line((4,1.25),(2,1.25))),
                 (line((7,0),(8,0)),line((7,-.3),(8,-.3)))]
        g = d.blocks.new('GROUP')
        nested = g.add_blockref('ROOM',(0,0,0),dxfattribs={'rotation':angle,'xscale':scale,'yscale':scale,'zscale':scale})
        top = d.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
        prefix = [top.dxf.handle,nested.dxf.handle]
        def path(e): return prefix+[e.dxf.handle]
        file = self.root/'source.dxf'
        d.saveas(file, fmt=fmt)
        return d,file,path(outer),path(hole),[[path(a),path(c)] for a,c in pairs]

    def args(self, file, outer, hole, pairs):
        bind = {'sourceSHA256':sha(file),'unitEvidenceSHA256':None}
        plane, ps = self.sidecar('plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
        bind['projectionEvidenceSHA256'] = ps
        sel, ss = self.sidecar('room.json',{**bind,'selectionSource':'explicit room','outer':[outer],'holes':[[hole]]})
        wall, ws = self.sidecar('wall.json',{**bind,'boundarySelectionSHA256':ss,'selectionSource':'explicit pairs','pairs':pairs})
        return file,sel,ss,plane,ps,wall,ws

    def test_real_units_rotations_scales_and_coverage(self):
        max_error = 0.
        checks = 0
        for unit in (4,6):
            for fmt in ('asc','bin'):
                for angle in (0,37,137,271):
                    for scale in (.5,2):
                        _,f,o,h,p = self.fixture(unit,angle,scale,fmt)
                        original = f.read_bytes()
                        r = review.inspect(*self.args(f,o,h,p))
                        rows = r['wallRecords']
                        self.assertEqual([x['matches'][0]['localSide'] if x['matches'] else None for x in rows],['outside-room-side','outside-room-side','inside-room-side','outside-room-side',None])
                        self.assertEqual(rows[3]['matches'][0]['ringIndex'],1)
                        actual = [x['nominalThicknessMetres'] for x in rows]+[x['matches'][0]['lengthMetres'] for x in rows[:4]]
                        e = next(e for e in r['edgeCoverage'] if e['ringIndex']==0 and e['multiplyCoveredMetres']>review.TOL)
                        actual += [e['coveredMetres'],e['multiplyCoveredMetres'],e['uncoveredMetres']]
                        expected = [x*scale for x in (.2,.4,.2,.25,.3,4,2,2,2,4,2,2)]
                        for got,want in zip(actual,expected):
                            max_error=max(max_error,abs(got-want));checks+=1
                            self.assertLessEqual(abs(got-want),1e-8)
                        self.assertEqual(len(e['gapsMetres']),2)
                        self.assertFalse(r['intakeReady']);self.assertFalse(r['engineeringApproved'])
                        self.assertEqual(f.read_bytes(),original)
        print(f'32 DXF cases; {checks} independent scalars; max abs error {max_error:.17g} m')

    def test_edit_save_reopen_and_old_binding_rejected(self):
        _,f,o,h,p = self.fixture()
        old = f.read_bytes(); args = self.args(f,o,h,p)
        self.assertAlmostEqual(review.inspect(*args)['wallRecords'][0]['nominalThicknessMetres'],.2)
        doc = ezdxf.readfile(f)
        line = doc.entitydb[p[0][1][-1]]
        line.dxf.start=(1,-.6,0);line.dxf.end=(5,-.6,0)
        new=self.root/'edited.dxf';doc.saveas(new)
        self.assertEqual(f.read_bytes(),old)
        with self.assertRaises(ValueError): review.inspect(new,*args[1:])
        updated=review.inspect(*self.args(new,o,h,p))
        self.assertAlmostEqual(updated['wallRecords'][0]['nominalThicknessMetres'],.6)
        self.assertNotEqual(updated['sourceSHA256'],sha(f))

    def test_invalid_wall_records_and_bindings(self):
        for defect in ('hidden','nonplanar','slanted','missing','reused','stale'):
            d,f,o,h,p=self.fixture()
            with self.subTest(defect=defect):
                if defect in ('hidden','nonplanar','slanted'):
                    e=d.entitydb[p[0][1][-1]]
                    if defect=='hidden': e.dxf.invisible=1
                    elif defect=='nonplanar': e.dxf.end=(5,-.2,.01)
                    else: e.dxf.end=(5,-.3,0)
                    d.saveas(f)
                elif defect=='missing': p[0][1][-1]='FFFFFF'
                elif defect=='reused': p[1][1]=p[0][1]
                args=self.args(f,o,h,p)
                if defect=='stale':
                    value=json.loads(args[5].read_text());value['boundarySelectionSHA256']='0'*64
                    wall,ws=self.sidecar('wrong.json',value);args=(*args[:5],wall,ws)
                with self.assertRaises(ValueError): review.inspect(*args)

    def test_coverage_unions_touching_and_duplicate(self):
        r=review.coverage(10,[[0,2],[2,4],[3,5],[8,10]])
        self.assertEqual(r,{'coveredMetres':7.,'multiplyCoveredMetres':1.,'uncoveredMetres':3.,'gapsMetres':[[5,8]]})
        self.assertIsNone(review.overlap((0,0),(2,0),[[2,0,0],[3,0,0]],[[2,-1,0],[3,-1,0]]))
        self.assertIsNone(review.overlap((0,0),(2,0),[[0,.1,0],[2,.1,0]],[[0,-1,0],[2,-1,0]]))


if __name__=='__main__':
    unittest.main()
