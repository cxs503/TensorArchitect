"""Opt-in actual PDF rendering tests; require ezdxf, PyMuPDF, fontTools and explicit CAD_REVIEW_FONT."""
import importlib.util, os, tempfile, unittest
from pathlib import Path
import ezdxf, fitz
font = Path(os.environ.get('CAD_REVIEW_FONT', '/usr/share/fonts/truetype/arphic-gbsn00lp/gbsn00lp.ttf'))
script = Path(__file__).resolve().parents[2]/'scripts/project-acceptance/plot-dxf-review.py'
spec=importlib.util.spec_from_file_location('plot_review',script);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ActualPlotTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.src=self.root/'synthetic.dxf';self.dst=self.root/'review.pdf'
        self.doc=ezdxf.new('R2007');self.doc.header['$INSUNITS']=4
        space=self.doc.modelspace();space.add_lwpolyline([(0,0),(10000,0),(10000,5000),(0,5000)],close=True)
        space.add_line((0,-1000),(30000,-1000));space.add_text('合成示例',dxfattribs={'insert':(1000,1000),'height':300});self.doc.saveas(self.src)
    def tearDown(self):self.tmp.cleanup()
    def test_actual_vector_page_includes_axis_aligned_extreme(self):
        before=m.digest(self.src);r=m.render_review(self.src,self.dst,font,100);self.assertEqual(m.digest(self.src),before);self.assertEqual(r['missingGlyphs'],0);self.assertFalse(r['receivingCadAccepted']);self.assertAlmostEqual(r['renderedWidthMM'],300,places=5);self.assertAlmostEqual(r['pdfContentWidthMM'],300,delta=.5)
        with fitz.open(self.dst) as d:
            self.assertEqual(len(d),1);self.assertAlmostEqual(d[0].rect.width/m.MM,594,delta=.1);self.assertAlmostEqual(d[0].rect.height/m.MM,420,delta=.1)
            self.assertIn('REVIEW ONLY',d[0].get_text());self.assertGreater(len(d[0].get_drawings()),5)
    def test_fixed_scale_out_of_page_rejected(self):
        with self.assertRaisesRegex(ValueError,'does not fit'):m.render_review(self.src,self.dst,font,10)
        self.assertFalse(self.dst.exists())
    def test_unsupported_geometry_rejected(self):
        self.doc.modelspace().add_arc((10,10),1,0,90);self.doc.saveas(self.src)
        with self.assertRaisesRegex(ValueError,'unsupported'):m.render_review(self.src,self.dst,font)
        self.assertFalse(self.dst.exists())
    def test_existing_output_preserved(self):
        self.dst.write_bytes(b'existing');
        with self.assertRaisesRegex(ValueError,'new PDF'):m.render_review(self.src,self.dst,font)
        self.assertEqual(self.dst.read_bytes(),b'existing')
    def test_unknown_glyph_rejected(self):
        self.doc.modelspace().add_text('\U0010ffff',dxfattribs={'height':300});self.doc.saveas(self.src)
        with self.assertRaisesRegex(ValueError,'missing font glyphs'):m.render_review(self.src,self.dst,font)
        self.assertFalse(self.dst.exists())
if __name__=='__main__':unittest.main()
