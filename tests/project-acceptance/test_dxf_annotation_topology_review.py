"""Actual synthetic annotation DXF, no inferred closure or engineering approval."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import ezdxf

SCRIPT=Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-annotation-topology-review.py'
spec=importlib.util.spec_from_file_location('topology',SCRIPT)
topology=importlib.util.module_from_spec(spec); spec.loader.exec_module(topology)


def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()


class AnnotationTopology(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.root=Path(tmp.name)
        doc=ezdxf.new('R2013'); doc.header['$INSUNITS']=4; m=doc.modelspace()
        # First 2 m is a dangling tail; final vertex lands inside the first native edge.
        e=m.add_lwpolyline([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,0)],dxfattribs={'const_width':100})
        self.handle=e.dxf.handle
        self.labels=[[m.add_text(t,dxfattribs={'insert':p}).dxf.handle] for t,p in [('24 m²',(1000,1000)),('25 m²',(2000,2000))]]
        self.source=self.root/'source.dxf'; doc.saveas(self.source)

    def write(self,name,v):
        p=self.root/name; p.write_text(json.dumps(v),encoding='utf-8'); return p,sha(p)

    def bound(self,source,labels,groups=None):
        base={'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
        p,ps=self.write('projection.json',{**base,'frameId':'L1','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[0,0,0],'uAxis':[1,0,0],'vAxis':[0,1,0]})
        selection={**base,'projectionEvidenceSHA256':ps,'handle':self.handle,'snapGridM':.001,'areaPaths':labels}
        if groups is not None: selection['areaPathGroups']=groups
        s,ss=self.write('selection.json',selection)
        return s,ss,p,ps

    def edit(self,points):
        doc=ezdxf.readfile(self.source); doc.entitydb[self.handle].set_points(points)
        out=self.root/'edited.dxf'; doc.saveas(out,fmt='bin'); self.assertEqual(len(ezdxf.readfile(out).entitydb[self.handle]),len(points)); return out

    def test_native_cycle_width_and_edit(self):
        original=self.source.read_bytes(); old=self.bound(self.source,self.labels[:1]); r=topology.inspect(self.source,*old)
        self.assertFalse(r['nativeClosedFlag']); self.assertEqual(r['rawAreaM2'],6*4); self.assertEqual(r['snapAreaM2'],24)
        self.assertEqual(r['rawFaces'][0]['independentAreaM2'],24); self.assertEqual(r['rawFaces'][0]['labelStatus'],'unique-selected')
        self.assertEqual(r['sourceSegments'][0]['usedLengthM'],6); self.assertEqual(r['sourceSegments'][0]['unusedGeometry']['coordinates'],((-2.0,0.0),(0.0,0.0)))
        self.assertFalse(r['quantityAllowed']); self.assertFalse(r['engineeringApproved']); self.assertEqual(r['constantDisplayWidthSourceUnits'],100)
        self.assertEqual(original,self.source.read_bytes())
        strict=topology._spatial.inspect(self.source); self.assertTrue(any(x['handlePath']==[self.handle] for x in strict['omissions']))
        edited=self.edit([(-2000,0),(5000,0),(5000,4000),(0,4000),(0,0)])
        with self.assertRaisesRegex(ValueError,'SHA256'): topology.inspect(edited,*old)
        new=topology.inspect(edited,*self.bound(edited,self.labels[:1])); self.assertEqual(new['rawAreaM2'],5*4); self.assertFalse(new['rawFaces'][0]['labels'][0]['matchesRawArea']); self.assertEqual(new['rawFaces'][0]['labels'][0]['signedDifferenceM2'],-4)
        print('Independent native centerline 24 -> 20 m2; tail 2 m; strict width refusal retained')

    def test_open_gap_grid_cannot_promote(self):
        edited=self.edit([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,.4)])
        r=topology.inspect(edited,*self.bound(edited,self.labels[:1]))
        self.assertEqual(r['rawFaces'],[]); self.assertAlmostEqual(r['endToEarlierSegmentsM'],.0004)
        self.assertEqual(r['snapAreaM2'],24); self.assertTrue(r['snapDiagnosticOnly']); self.assertFalse(r['intakeReady'])

    def test_competing_labels_and_overlap(self):
        r=topology.inspect(self.source,*self.bound(self.source,self.labels))
        self.assertEqual(r['rawFaces'][0]['labelStatus'],'competing')
        edited=self.edit([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,0),(3000,0)])
        r=topology.inspect(edited,*self.bound(edited,self.labels[:1]))
        self.assertEqual(r['sourceOverlaps'],[{'segments':[0,4],'lengthM':3.0}]); self.assertFalse(r['quantityAllowed'])

    def split_source(self, unit='m', exponent='2', exponent_point=(1400,1200)):
        doc=ezdxf.readfile(self.source); m=doc.modelspace()
        group=[[m.add_text(t,dxfattribs={'insert':p}).dxf.handle] for t,p in [('24',(1000,1200)),(unit,(1300,1200)),(exponent,exponent_point)]]
        source=self.root/'split.dxf'; doc.saveas(source,fmt='bin')
        return source,group

    def test_split_glyphs_reopen_and_edit(self):
        source,group=self.split_source(); original=source.read_bytes()
        old=self.bound(source,[],[group]); r=topology.inspect(source,*old)
        label=r['rawFaces'][0]['labels'][0]
        self.assertEqual(label['annotatedAreaM2'],'24'); self.assertTrue(label['matchesRawArea'])
        self.assertEqual([x['handlePath'] for x in label['sources']],group)
        self.assertFalse(r['quantityAllowed']); self.assertEqual(original,source.read_bytes())
        doc=ezdxf.readfile(source); doc.entitydb[group[0][0]].dxf.text='25'
        edited=self.root/'split-edited.dxf'; doc.saveas(edited,fmt='bin')
        self.assertEqual(ezdxf.readfile(edited).entitydb[group[0][0]].dxf.text,'25')
        with self.assertRaisesRegex(ValueError,'SHA256'): topology.inspect(edited,*old)
        label=topology.inspect(edited,*self.bound(edited,[],[group]))['rawFaces'][0]['labels'][0]
        self.assertEqual(label['signedDifferenceM2'],-1); self.assertFalse(label['matchesRawArea'])

    def test_split_glyphs_reject_ambiguity_and_preserve_gap(self):
        source,group=self.split_source()
        face=topology.inspect(source,*self.bound(source,[],[group[:2]]))['rawFaces'][0]
        self.assertEqual(face['labelStatus'],'missing')  # bare m is never square metres
        face=topology.inspect(source,*self.bound(source,self.labels[:1],[group]))['rawFaces'][0]
        self.assertEqual(face['labelStatus'],'competing')
        with self.assertRaisesRegex(ValueError,'Repeated area path'): topology.inspect(source,*self.bound(source,[group[0]],[group]))
        doc=ezdxf.readfile(source); doc.entitydb[self.handle].set_points([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,.4)])
        gap=self.root/'split-gap.dxf'; doc.saveas(gap,fmt='bin')
        result=topology.inspect(gap,*self.bound(gap,[],[group]))
        self.assertEqual(result['rawFaces'],[]); self.assertEqual(result['snapAreaM2'],24)
        self.assertEqual(result['unassignedSplitAreaGroups'][0]['handlePaths'],group)
        self.assertFalse(result['intakeReady'])
        source,group=self.split_source(exponent_point=(7000,1200))
        label=topology.inspect(source,*self.bound(source,[],[group]))['rawFaces'][0]['labels'][0]
        self.assertEqual(label['sources'][2]['status'],'outside'); self.assertIsNone(label['annotatedAreaM2'])
        source,group=self.split_source(unit='m²')
        label=topology.inspect(source,*self.bound(source,[],[group[:2]]))['rawFaces'][0]['labels'][0]
        self.assertTrue(label['matchesRawArea'])

    def test_unassigned_literal_area_survives_gap_and_repair(self):
        gap=self.edit([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,.4)])
        paths=self.labels[:1]+[['FFFFFF']]
        binding=self.bound(gap,paths)
        result=topology.inspect(gap,*binding)
        self.assertEqual(result['rawFaces'],[])
        self.assertEqual(result['snapAreaM2'],24)
        unassigned=result['unassignedAreaPaths']
        self.assertEqual([a['handlePath'] for a in unassigned],paths)
        self.assertEqual([a['status'] for a in unassigned],['no-raw-face','unsupported-or-hidden'])
        self.assertEqual(unassigned[0]['sourceRecord']['text'],'24 m²')
        self.assertTrue(all(a['annotatedAreaM2'] is None and a['matchesRawArea'] is None for a in unassigned))
        self.assertFalse(result['quantityAllowed'])
        doc=ezdxf.readfile(gap)
        doc.entitydb[self.handle].set_points([(-2000,0),(6000,0),(6000,4000),(0,4000),(0,0)])
        repaired=self.root/'repaired.dxf'; doc.saveas(repaired,fmt='bin')
        self.assertEqual(list(ezdxf.readfile(repaired).entitydb[self.handle].get_points('xy')[-1]),[0.,0.])
        with self.assertRaisesRegex(ValueError,'SHA256'): topology.inspect(repaired,*binding)
        result=topology.inspect(repaired,*self.bound(repaired,paths))
        self.assertEqual(result['unassignedAreaPaths'],[])
        self.assertEqual(result['rawAreaM2'],24)
        self.assertTrue(result['rawFaces'][0]['labels'][0]['matchesRawArea'])
        self.assertFalse(result['intakeReady'])
