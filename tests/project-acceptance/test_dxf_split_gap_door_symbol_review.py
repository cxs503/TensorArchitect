"""Independent analytic public DXF symbol fixtures, not building acceptance."""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('door', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-split-gap-door-symbol-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class DoorSymbol(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src, self.wall, self.gap, self.symbol = [Path(tmp.name)/p for p in ('a.dxf', 'wall.json', 'gap.json', 'symbol.json')]

    def fixture(self, unit=6, factor=1., angle=0, mirror=1, extrusion=1, width=1.2):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        t = math.radians(angle)
        def point(x, y):
            return ((10+mirror*x*math.cos(t)-y*math.sin(t))/factor,
                    (20+mirror*x*math.sin(t)+y*math.cos(t))/factor, 0)
        def line(a, b):
            return m.add_line(point(*a), point(*b)).dxf.handle
        def wall(a, b):
            return [line((a,-.15),(b,-.15)), line((b,.15),(a,.15))]
        pairs = [wall(-3,0), wall(width,4)]
        jambs = [line((0,-.15),(0,.15)), line((width,-.15),(width,.15))]
        base = (5/factor, 7/factor, 0)
        block = doc.blocks.new('SWING_TEST', base_point=base)
        radius = width/(factor*2)
        if extrusion == 1:
            arc = block.add_arc(base, radius, 0, 90)
            closed = 0
        else:
            arc = block.add_arc((-base[0],base[1],0), radius, 90, 180, dxfattribs={'extrusion': (0,0,-1)})
            closed = 1
        leaf = block.add_line(base, (base[0],base[1]+radius,0))
        block.add_attdef('HEIGHT', insert=base, text='UNKNOWN')
        insert = m.add_blockref('SWING_TEST', point(0,0), dxfattribs={'rotation':angle,'xscale':mirror*2,'yscale':2,'zscale':2})
        entry = {'gapIndex':0,'insertHandle':insert.dxf.handle,'arcHandle':arc.dxf.handle,'leafHandle':leaf.dxf.handle,'closedEnd':closed}
        return doc,pairs,jambs,entry,point

    def write(self, path, data):
        path.write_text(json.dumps(data), encoding='utf8')
        return digest(path)

    def selections(self, pairs, jambs, entry, extra=None, kind='door'):
        s = digest(self.src)
        w = self.write(self.wall, {'sourceSHA256':s,'selectionSource':'synthetic','pairs':pairs})
        g = self.write(self.gap, {'sourceSHA256':s,'wallSelectionSHA256':w,'selectionSource':'synthetic',
            'gaps':[{'hostWallLineHandles':pairs,'endEdgeLineHandles':jambs,'declaredKind':kind}]})
        y = self.write(self.symbol, {'sourceSHA256':s,'gapSelectionSHA256':g,'selectionSource':'synthetic','symbols':[entry]+(extra or [])})
        return s,w,g,y

    def inspect(self, hashes):
        s,w,g,y = hashes
        return mod.inspect(self.src,s,self.wall,w,self.gap,g,self.symbol,y)

    def test_independent_coordinates(self):
        count, error = 0, 0.
        for unit,factor in ((4,.001),(6,1.)):
            for fmt in ('asc','bin'):
                for angle in (0,37,137,271):
                    for mirror in (-1,1):
                        for extrusion in (-1,1):
                            doc,pairs,jambs,entry,point = self.fixture(unit,factor,angle,mirror,extrusion)
                            doc.saveas(self.src,fmt=fmt)
                            report = self.inspect(self.selections(pairs,jambs,entry))
                            row = report['symbolRecords'][0]
                            for k,xy in [('hingeMetres',(0,0)),('closedEndpointMetres',(1.2,0)),('openEndpointMetres',(0,1.2)),('arcMidpointMetres',(1.2/math.sqrt(2),1.2/math.sqrt(2)))]:
                                expected = [x*factor for x in point(*xy)]
                                err = math.dist(row[k],expected)
                                self.assertLessEqual(err,1e-8)
                                error = max(error,err)
                            self.assertEqual(row['sweepDegrees'],90)
                            self.assertFalse(row['kindVerified'])
                            self.assertFalse(report['engineeringApproved'])
                            self.assertFalse(report['intakeReady'])
                            self.assertEqual(len(row['unselectedBlockHandles']),1)
                            count += 1
        self.assertEqual(count,64)
        print(f'{count} analytic cases, max coordinate error {error:.17g} m')

    def test_edit_save_reopen(self):
        doc,pairs,jambs,entry,_ = self.fixture()
        doc.saveas(self.src)
        old = self.selections(pairs,jambs,entry)
        self.assertAlmostEqual(self.inspect(old)['records'][0]['planWidthMetres'],1.2)
        doc = ezdxf.readfile(self.src)
        for h in pairs[1]+[jambs[1]]:
            e=doc.entitydb[h]
            if abs(e.dxf.start.x-11.2)<1e-8: e.dxf.start=(12,e.dxf.start.y,0)
            if abs(e.dxf.end.x-11.2)<1e-8: e.dxf.end=(12,e.dxf.end.y,0)
        arc=doc.entitydb[entry['arcHandle']]; arc.dxf.radius=1
        leaf=doc.entitydb[entry['leafHandle']]; leaf.dxf.end=(5,8,0)
        doc.saveas(self.src,fmt='bin')
        with self.assertRaises(ValueError): self.inspect(old)
        fresh=self.selections(pairs,jambs,entry)
        with self.assertRaises(ValueError): self.inspect((*fresh[:3],old[3]))
        report=self.inspect(fresh)
        self.assertAlmostEqual(report['records'][0]['planWidthMetres'],2)
        self.assertAlmostEqual(report['symbolRecords'][0]['closedEndpointMetres'][0],12)

    def test_reject_bad_symbols(self):
        for defect in ('shift','wrong-arc','wrong-leaf','wrong-end','nonuniform','nonplanar','hidden','wrong-radius','short-leaf','duplicate','window','clipped','wrong-member'):
            with self.subTest(defect=defect):
                doc,pairs,jambs,entry,_=self.fixture()
                ins=doc.entitydb[entry['insertHandle']]; arc=doc.entitydb[entry['arcHandle']]; leaf=doc.entitydb[entry['leafHandle']]
                extra=None; kind='door'
                if defect=='shift': ins.dxf.insert=(10.1,20,0)
                elif defect=='wrong-arc': entry['arcHandle']=entry['leafHandle']
                elif defect=='wrong-leaf': entry['leafHandle']='FFFF'
                elif defect=='wrong-end': entry['closedEnd']=1
                elif defect=='nonuniform': ins.dxf.yscale=3
                elif defect=='nonplanar': arc.dxf.extrusion=(0,1,0)
                elif defect=='hidden': leaf.dxf.invisible=1
                elif defect=='wrong-radius': arc.dxf.radius=.5
                elif defect=='short-leaf': leaf.dxf.end=(5,7.2,0)
                elif defect=='duplicate': extra=[entry]
                elif defect=='window': kind='window'
                elif defect=='clipped':
                    from ezdxf.xclip import XClip
                    XClip(ins).set_block_clipping_path([(4,6),(6,8)])
                elif defect=='wrong-member':
                    other=doc.blocks.new('OTHER'); entry['arcHandle']=other.add_arc((5,7),.6,0,90).dxf.handle
                doc.saveas(self.src)
                with self.assertRaises(ValueError): self.inspect(self.selections(pairs,jambs,entry,extra,kind))


if __name__ == '__main__':
    unittest.main()
