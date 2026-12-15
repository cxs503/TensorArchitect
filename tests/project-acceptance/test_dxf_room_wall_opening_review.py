"""Actual public synthetic DXF; independently known opening widths and face intervals."""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('review', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-room-wall-opening-review.py')
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class RoomWallOpening(unittest.TestCase):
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
            return b.add_line(tuple(x/factor for x in a),tuple(x/factor for x in c))
        outer = poly([(0,0),(6,0),(6,4),(0,4)])
        hole = poly([(2,1),(4,1),(4,3),(2,3)])
        # First host extends beyond room edge. Two non-overlapping openings: one full, one partial.
        walls = [(line((8,0),(-2,0)),line((-2,-.2),(8,-.2))),
                 (line((6,0),(6,4)),line((5.8,4),(5.8,0))),
                 (line((2,1),(4,1)),line((4,1.25),(2,1.25))),
                 (line((0,5),(6,5)),line((6,5.3),(0,5.3)))]
        def jamb(x,y,z): return line((x,y),(x,z))
        j = [(jamb(1,0,-.2),jamb(2.2,-.2,0)),(jamb(5.5,0,-.2),jamb(7,-.2,0)),
             (line((6,1),(5.8,1)),line((5.8,2),(6,2))),
             (jamb(2.4,1,1.25),jamb(3.1,1.25,1)),(jamb(1,5,5.3),jamb(2,5.3,5))]
        group=d.blocks.new('GROUP')
        nested=group.add_blockref('ROOM',(0,0,0),dxfattribs={'rotation':angle,'xscale':scale,'yscale':scale,'zscale':scale})
        top=d.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
        prefix=[top.dxf.handle,nested.dxf.handle]
        def path(e):return prefix+[e.dxf.handle]
        wp=[[path(a),path(c)] for a,c in walls]
        entries=[{'wallLinePaths':wp[i],'jambLinePaths':[path(a),path(c)],'declaredKind':kind} for i,(a,c),kind in zip((0,0,1,2,3),j,('door','window','door','window','unspecified'))]
        f=self.root/'source.dxf';d.saveas(f,fmt=fmt)
        return d,f,path(outer),path(hole),wp,entries

    def args(self,f,o,h,w,e):
        bind={'sourceSHA256':sha(f),'unitEvidenceSHA256':None}
        plane,ps=self.sidecar('plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
        bind['projectionEvidenceSHA256']=ps
        sel,ss=self.sidecar('room.json',{**bind,'selectionSource':'explicit room','outer':[o],'holes':[[h]]})
        bind['boundarySelectionSHA256']=ss
        wall,ws=self.sidecar('wall.json',{**bind,'selectionSource':'explicit host faces','pairs':w})
        bind['wallSelectionSHA256']=ws
        openings,os=self.sidecar('opening.json',{**bind,'selectionSource':'explicit jamb pairs','openings':e})
        return f,sel,ss,plane,ps,wall,ws,openings,os

    def test_real_nested_geometry(self):
        maxerr=0.; count=0
        for unit in (4,6):
            for fmt in ('asc','bin'):
                for angle in (0,37,137,271):
                    for scale in (.5,2):
                        _,f,o,h,w,e=self.fixture(unit,angle,scale,fmt)
                        old=f.read_bytes();r=review.inspect(*self.args(f,o,h,w,e));rows=r['openingRecords']
                        self.assertEqual([x['status'] for x in rows],['full-local-outside-face-review','partial-local-outside-face-review','room-side-conflict-review','full-local-outside-face-review','no-positive-room-boundary-overlap'])
                        self.assertEqual(rows[3]['roomEdgeMatches'][0]['ringIndex'],1)
                        actual=[x['planWidthMetres'] for x in rows]+[x['roomEdgeMatches'][0]['lengthMetres'] for x in rows[:4]]
                        expected=[v*scale for v in (1.2,1.5,1,.7,1,1.2,.5,1,.7)]
                        # First wall face points independently rotate the original x coordinates (face reversed).
                        t=math.radians(angle)
                        actual += [v for p in rows[0]['roomFaceEndpointsMetres'] for v in p[:2]]
                        expected += [v for x in (2.2,1) for v in (x*scale*math.cos(t),x*scale*math.sin(t))]
                        for a,b in zip(actual,expected):
                            err=abs(a-b);maxerr=max(maxerr,err);count+=1;self.assertLessEqual(err,1e-8)
                        self.assertTrue(all(not x['kindVerified'] for x in rows));self.assertFalse(r['intakeReady']);self.assertEqual(old,f.read_bytes())
        print(f'32 actual DXF; {count} independent scalar checks; max error {maxerr:.17g} m')

    def test_edit_reopen_and_stale_binding(self):
        _,f,o,h,w,e=self.fixture();old=f.read_bytes();args=self.args(f,o,h,w,e)
        self.assertAlmostEqual(review.inspect(*args)['openingRecords'][0]['planWidthMetres'],1.2)
        d=ezdxf.readfile(f);j=d.entitydb[e[0]['jambLinePaths'][1][-1]]
        j.dxf.start=(2.5,-.2,0);j.dxf.end=(2.5,0,0)
        new=self.root/'edited.dxf';d.saveas(new)
        self.assertEqual(f.read_bytes(),old)
        with self.assertRaises(ValueError):review.inspect(new,*args[1:])
        self.assertAlmostEqual(review.inspect(*self.args(new,o,h,w,e))['openingRecords'][0]['planWidthMetres'],1.5)

    def test_multi_edge_span_is_not_single_edge_confirmation(self):
        d,f,o,h,w,e=self.fixture()
        d.entitydb[o[-1]].set_points([(0,0),(1.5,0),(6,0),(6,4),(0,4)])
        d.saveas(f)
        row=review.inspect(*self.args(f,o,h,w,e))['openingRecords'][0]
        self.assertEqual(row['status'],'multiple-room-edges-review')
        self.assertEqual(len(row['roomEdgeMatches']),2)
        for a,b in zip(sorted(x['lengthMetres'] for x in row['roomEdgeMatches']),(.5,.7)):
            self.assertAlmostEqual(a,b,places=8)
        self.assertTrue(all(x['extent']=='partial' for x in row['roomEdgeMatches']))

    def test_cross_host_opening_overlap_repair(self):
        d,f,o,h,w,e=self.fixture(fmt='bin')
        block=d.blocks.get('ROOM')
        def path(a,b):
            return o[:-1]+[block.add_line(a,b).dxf.handle]
        host=[path((-2,0),(8,0)),path((-2,-.3),(8,-.3))]
        jambs=[path((1.5,0),(1.5,-.3)),path((2.7,0),(2.7,-.3))]
        w.append(host)
        e.append({'wallLinePaths':host,'jambLinePaths':jambs,'declaredKind':'door'})
        d.saveas(f,fmt='bin'); original=f.read_bytes(); args=self.args(f,o,h,w,e)
        r=review.inspect(*args); conflicts=r['roomEdgeOpeningConflicts']
        self.assertEqual(len(conflicts),1)
        c=conflicts[0]
        self.assertEqual(c['openingIndexes'],[0,5])
        self.assertEqual(c['wallLinePaths'],[w[0],host])
        self.assertEqual(c['jambLinePaths'],[e[0]['jambLinePaths'],jambs])
        self.assertEqual(c['boundaryHandlePath'],o)
        self.assertAlmostEqual(c['overlapLengthMetres'],.7)
        self.assertEqual(r['openingRecords'][0]['status'],'cross-host-room-edge-conflict-review')
        self.assertEqual(r['openingRecords'][5]['localStatus'],'full-local-outside-face-review')
        self.assertEqual(r['openingRecords'][1]['status'],'partial-local-outside-face-review')
        self.assertFalse(r['intakeReady'])
        changed=ezdxf.readfile(f)
        for x,handles in zip((3.,4.),jambs):
            j=changed.entitydb[handles[-1]];j.dxf.start=(x,0,0);j.dxf.end=(x,-.3,0)
        new=self.root/'revised.dxf';changed.saveas(new,fmt='bin')
        with self.assertRaises(ValueError):review.inspect(new,*args[1:])
        revised=review.inspect(*self.args(new,o,h,w,e))
        self.assertEqual(revised['roomEdgeOpeningConflicts'],[])
        self.assertEqual(revised['openingRecords'][5]['status'],'full-local-outside-face-review')
        self.assertAlmostEqual(revised['openingRecords'][5]['planWidthMetres'],1.)
        self.assertTrue(any(x['multiplyCoveredMetres']>0 for x in revised['roomWallReview']['edgeCoverage']))
        self.assertFalse(revised['engineeringApproved']);self.assertEqual(f.read_bytes(),original)

    def test_reject_invalid_selection_and_geometry(self):
        for defect in ('hidden','offplane','short','slanted','missing','reuse','wrong-host','reversed-host','overlap','touch','stale','kind'):
            with self.subTest(defect=defect):
                d,f,o,h,w,e=self.fixture()
                j=d.entitydb[e[0]['jambLinePaths'][0][-1]]
                if defect=='hidden':j.dxf.invisible=1
                elif defect=='offplane':j.dxf.end=(1,-.2,.01)
                elif defect=='short':j.dxf.end=(1,-.1,0)
                elif defect=='slanted':j.dxf.end=(1.1,-.2,0)
                elif defect=='missing':e[0]['jambLinePaths'][0][-1]='FFFFFF'
                elif defect=='reuse':e[0]['jambLinePaths'][0]=w[0][0]
                elif defect=='wrong-host':e[0]['wallLinePaths']=w[1]
                elif defect=='reversed-host':e[0]['wallLinePaths']=list(reversed(w[0]))
                elif defect in ('overlap','touch'):
                    j=d.entitydb[e[1]['jambLinePaths'][0][-1]];x=2.0 if defect=='overlap' else 2.2
                    j.dxf.start=(x,0,0);j.dxf.end=(x,-.2,0)
                elif defect=='kind':e[0]['declaredKind']='verified-door'
                d.saveas(f);args=self.args(f,o,h,w,e)
                if defect=='stale':
                    data=json.loads(args[7].read_text());data['wallSelectionSHA256']='0'*64
                    p,s=self.sidecar('wrong.json',data);args=(*args[:7],p,s)
                with self.assertRaises(ValueError):review.inspect(*args)


if __name__=='__main__':unittest.main()
