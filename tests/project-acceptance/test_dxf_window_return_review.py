import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2]/"scripts/project-acceptance/dxf-window-return-review.py"
spec = importlib.util.spec_from_file_location("window", SCRIPT)
window = importlib.util.module_from_spec(spec)
spec.loader.exec_module(window)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class WindowReturnTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src, self.model, self.sel = [Path(tmp.name)/n for n in ("s.dxf", "m.json", "p.json")]
        self.model.write_text(json.dumps(dict(id="sample", units="m", revision=4,
                                              levels=[dict(id="L", elevation=2.5)])))

    def fixture(self, angle=37, sx=-2400, sy=180):
        doc = self.doc = ezdxf.new("R2010", units=4)
        b = self.block = doc.blocks.new("SAMPLE")
        for x in (-.5, .5):
            b.add_line((x, .5), (x, -.5))
        for y in (-.5, -1/6, 1/6, .5):
            b.add_lwpolyline([(.5, y), (-.5, y)])
        ms = doc.modelspace()
        self.ins = ms.add_blockref("SAMPLE", (8000, 6000), dxfattribs={
            "rotation": angle, "xscale": sx, "yscale": sy})
        c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))

        def point(x, y):
            return (8000+c*x-s*y, 6000+s*x+c*y)

        self.returns = [ms.add_line(point(x, -90), point(x, 90))
                        for x in (-1200, 1200)]
        self.returns[0].dxf.start, self.returns[0].dxf.end = (
            self.returns[0].dxf.end, self.returns[0].dxf.start)
        entry = dict(symbol=self.ins.dxf.handle, jambs=[e.dxf.handle for e in self.returns])
        self.selection = dict(projectSHA256=sha(self.model), revision=4, projectId="sample",
                              levelId="L", elevationM=2.5, unitEvidenceSHA256=None,
                              offsetM=[-3, 1], selectionReference="synthetic", windows=[entry])
        self.mid = [[a*.001-3, b*.001+1] for a, b in (point(-1200, 0), point(1200, 0))]

    def run_case(self):
        self.doc.saveas(self.src)
        self.selection["sourceSHA256"] = sha(self.src)
        self.sel.write_text(json.dumps(self.selection))
        return window.review(self.src, self.model, self.sel, sha(self.sel))

    def test_signed_affine_and_reverse(self):
        for angle, sx, sy in [(0, 2400, 180), (37, -2400, 180), (90, 2400, -180),
                               (277, -2400, -180)]:
            self.fixture(angle, sx, sy)
            result = self.run_case()
            row, = result["records"]
            self.assertAlmostEqual(row["widthM"], 2.4, places=10)
            self.assertAlmostEqual(row["depthM"], .18, places=10)
            self.assertEqual(len(set(row["childHandles"])), 6)
            for x, y in zip(self.mid, row["centrelineM"]):
                self.assertLess(math.dist(x, y), 1e-10)
            self.assertFalse(any(result[k] for k in ("physicalOpeningVerified", "solverEligible",
                                                      "quantityEligible", "readyForConstruction")))

    def test_stale_or_reused(self):
        for k, v in [("projectSHA256", "0"*64), ("revision", 6), ("levelId", "X"),
                     ("offsetM", [0, True]), ("unitEvidenceSHA256", "a"*64)]:
            self.fixture()
            self.selection[k] = v
            with self.assertRaises(ValueError):
                self.run_case()
        self.fixture()
        self.selection["windows"] *= 2
        with self.assertRaises(ValueError):
            self.run_case()

    def test_reject_hidden_bulged_repeated_tilted(self):
        for mode in ("hidden", "bulge", "duplicate", "tilt", "jamb", "array", "missing"):
            with self.subTest(case=mode):
                self.fixture()
                k = list(self.block)[2]
                if mode == "hidden":
                    k.dxf.invisible = 1
                elif mode == "bulge":
                    k[0] = (.5, -.5, 0, 0, .1)
                elif mode == "duplicate":
                    k.set_points(list(self.block)[3].get_points())
                elif mode == "tilt":
                    self.ins.dxf.insert = (8000, 6000, 1)
                elif mode == "jamb":
                    self.returns[0].translate(.02, 0, 0)
                elif mode == "array":
                    self.ins.dxf.row_count = 2
                else:
                    self.block.delete_entity(k)
                with self.assertRaises(ValueError):
                    self.run_case()

    def test_wrong_source_and_digest(self):
        self.fixture()
        self.run_case()
        with self.assertRaises(ValueError):
            window.review(self.src, self.model, self.sel, "0"*64)
        self.src.write_bytes(self.src.read_bytes()+b" ")
        with self.assertRaises(ValueError):
            window.review(self.src, self.model, self.sel, sha(self.sel))

    def test_bound_provisional_units_and_wrong_frame(self):
        self.fixture()
        self.doc.units = 0
        self.doc.saveas(self.src)
        evidence = self.src.with_name("unit.json")
        self.selection["sourceSHA256"] = sha(self.src)
        for level in ("L", "other"):
            ev = dict(sourceSHA256=sha(self.src), insunits=4, unitSource="fixture grid",
                      reviewReference="synthetic", reviewState="provisional",
                      coordinateFrame=dict(frameId=level, rotationDegrees=0, source="fixture",
                                           offsetMetres=[-3, 1]))
            evidence.write_text(json.dumps(ev))
            self.selection["unitEvidenceSHA256"] = sha(evidence)
            self.sel.write_text(json.dumps(self.selection))
            args = (self.src, self.model, self.sel, sha(self.sel), evidence)
            if level == "L":
                report = window.review(*args)
                self.assertEqual(report["unitStatus"], "provisional")
                self.assertAlmostEqual(report["records"][0]["widthM"], 2.4)
            else:
                with self.assertRaises(ValueError):
                    window.review(*args)

    def test_unknown_units(self):
        self.fixture()
        self.doc.units = 0
        with self.assertRaises(ValueError):
            self.run_case()


if __name__ == "__main__":
    unittest.main()
