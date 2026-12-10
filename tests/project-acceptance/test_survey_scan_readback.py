from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from PIL import Image

script = Path(__file__).resolve().parents[2]/'scripts/project-acceptance/survey-scan-readback.py'
spec = importlib.util.spec_from_file_location('scan_readback', script)
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)


def span(name, start, end, length=None):
    val = {'name': name, 'start': start, 'end': end}
    if length is not None:
        val['lengthMM'] = length
    return val


class SurveyScanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        folder = Path(self.tmp.name)
        self.original, self.dossier, self.selection = [folder/n for n in ('scan.png','dossier.json','selection.json')]
        Image.new('L', (180,150)).save(self.original)
        raw = self.original.read_bytes()
        d = {'id':'scan-1','originalName':'original.png','bytes':len(raw),'sha256':sha256(raw).hexdigest()}
        self.dossier.write_text(json.dumps({'id':'project-1','sourceRevision':5,'documents':[d]}))
        self.req = {'projectId':'project-1','sourceRevision':5,'documentId':d['id'],'sha256':d['sha256'],
                    'viewName':'survey plan','viewType':'orthographic-survey-drawing','viewPixels':[4,4,170,145],
                    'xReference':span('dim x',[10,10],[90,30],400),'yReference':span('dim y',[120,100],[130,60],100),
                    'independentCheck':span('independent',[30,90],[75,80],(200**2+50**2)**0.5),'toleranceMM':1,
                    'spans':[span('run',[50,80],[90,90])]}

    def read(self, req):
        self.selection.write_text(json.dumps(req))
        return reader.inspect(self.original, self.dossier, self.selection)

    def test_rotated_reversed_and_differently_scaled_axes(self):
        result = self.read(self.req)
        self.assertEqual(result['scaleCheck'], 'within-tolerance')
        self.assertAlmostEqual(result['spans'][0]['readbackMM'],200)
        self.assertFalse(result['physicalSiteMeasurementEstablished'])
        self.assertEqual(result['requestSHA256'],sha256(self.selection.read_bytes()).hexdigest())

    def test_disagreement_is_preserved_without_refitting(self):
        self.req['independentCheck']['lengthMM'] += 14
        result = self.read(self.req)
        self.assertEqual(result['scaleCheck'],'outside-tolerance')
        self.assertAlmostEqual(result['independentCheck']['differenceMM'],-14)
        self.assertAlmostEqual(result['spans'][0]['readbackMM'],200)

    def test_rejects_mismatched_sources(self):
        for key,value in [('sourceRevision',6),('projectId','other'),('documentId','other'),('sha256','0'*64)]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                self.read({**self.req,key:value})
        self.original.write_bytes(self.original.read_bytes()+b'x')
        with self.assertRaises(ValueError): self.read(self.req)

    def test_requires_a_distinct_check_and_valid_view(self):
        for change in [
            {'viewType':'perspective-photo'},
            {'viewPixels':[0,0,190,160]},
            {'spans':[span('outside',[0,0],[25,25])]},
            {'spans':[span('dim x',[20,20],[25,25])]},
            {'spans':[span('zero',[10,10],[10,10])]},
            {'spans':[span('line\nbreak',[10,10],[42,25])]},
            {'yReference':span('along x',[12,10],[92,30],400)},
            {'independentCheck':span('reused',[90,30],[10,10],400)},
            {'toleranceMM':float('nan')},
        ]:
            with self.subTest(change=change),self.assertRaises(ValueError): self.read({**self.req,**change})

    def test_dxf_uses_local_mm_and_retains_failed_check(self):
        import ezdxf
        self.req['independentCheck']['lengthMM'] += 10
        result = self.read(self.req)
        path = self.original.with_suffix('.dxf')
        reader.write_dxf(result,path)
        doc = ezdxf.readfile(path)
        self.assertFalse(doc.audit().errors)
        self.assertEqual(doc.header['$INSUNITS'],4)
        lines=list(doc.modelspace().query('LINE'))
        self.assertEqual([x.dxf.layer for x in lines],['REFERENCE','REFERENCE','CHECK','READBACK'])
        self.assertAlmostEqual(lines[-1].dxf.start.distance(lines[-1].dxf.end),200)
        self.assertEqual([tag.value for tag in lines[-1].get_xdata('TA_SURVEY')],[self.req['sha256'],result['requestSHA256'],'outside-tolerance'])

    def test_multipage_and_rotated_files_are_explicit(self):
        for multiframe in [True,False]:
            img = Image.new('L',(180,150))
            options = {'save_all':True,'append_images':[img]} if multiframe else {'tiffinfo':{274:6}}
            img.save(self.original,format='TIFF',**options)
            raw=self.original.read_bytes(); digest=sha256(raw).hexdigest()
            data=json.loads(self.dossier.read_text())
            data['documents'][0].update(bytes=len(raw),sha256=digest)
            self.dossier.write_text(json.dumps(data))
            with self.subTest(multiframe=multiframe),self.assertRaisesRegex(ValueError,'oriented'):
                self.read({**self.req,'sha256':digest})
