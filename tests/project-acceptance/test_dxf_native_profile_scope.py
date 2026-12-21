"""Actual native DXF profile scope, not engineering room or metering admission."""
import hashlib
import importlib.util
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/project-acceptance/review-native-metering.py"
spec = importlib.util.spec_from_file_location("native_profile_scope", SCRIPT)
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


class NativeProfileScopeTest(unittest.TestCase):
    def test_same_layer_frame_open_outline_and_concave_crossing(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "synthetic.dxf"
            doc = ezdxf.new("R2013", units=6)
            m = doc.modelspace()
            doc.layers.new("MEASUREMENT")

            def ring(points, closed=True, extrusion=(0, 0, 1)):
                return m.add_lwpolyline(points, close=closed, dxfattribs={
                    "layer": "MEASUREMENT", "extrusion": extrusion,
                }).dxf.handle

            outer = ring([(0, 0), (10, 0), (10, 5), (0, 5)])
            left = ring([(1, 1), (4, 1), (4, 4), (1, 4)])
            right = ring([(-6, 1), (-9, 1), (-9, 4), (-6, 4)], extrusion=(0, 0, -1))
            opened = ring([(1, 1), (4, 1), (4, 4), (1, 4)], False)
            concave = ring([(20, 0), (26, 0), (26, 6), (24, 6), (24, 2), (22, 2), (22, 6), (20, 6)])
            crossing = ring([(21, 3), (25, 3), (25, 4), (21, 4)])
            touch = ring([(0, 1), (.5, 1), (.5, 2), (0, 2)])
            a = m.add_text("A ?", dxfattribs={"insert": (2, 2, 0)}).dxf.handle
            b = m.add_text("B", dxfattribs={"insert": (7, 2, 0)}).dxf.handle
            m.add_text("C", dxfattribs={"insert": (21.5, 3.5, 0)})
            doc.saveas(path)
            original = path.read_bytes()
            sha = hashlib.sha256(original).hexdigest()
            receipt = native.review(path, sha, [a])
            self.assertEqual(receipt["sourceSHA256"], sha)
            self.assertTrue(receipt["texts"][a]["questionMark"])
            self.assertEqual(set(receipt["rings"]), {outer, left, right, concave, crossing, touch})
            scope = receipt["profileScopeDiagnostics"]
            rec = scope["records"]
            self.assertTrue(scope["nestingComplete"])
            self.assertFalse(scope["quantityEligible"])
            self.assertFalse(scope["engineeringApproved"])
            self.assertEqual(rec[outer]["scopeClass"], "enclosing-multiple-labelled-outlines")
            self.assertEqual(rec[outer]["distinctContainedTextHandles"], sorted([a, b]))
            self.assertEqual(rec[outer]["containedProfileHandles"], sorted([left, right]))
            self.assertEqual(rec[left]["scopeClass"], "selected-label-outline-candidate")
            self.assertEqual(rec[left]["containingProfileHandles"], [outer])
            self.assertEqual(rec[right]["scopeClass"], "other-outline-candidate")
            self.assertEqual(rec[opened]["scopeClass"], "excluded-open-outline")
            self.assertIsNone(rec[opened]["areaM2"])
            self.assertFalse(rec[opened]["sourceClosed"])
            self.assertNotIn(crossing, rec[concave]["containedProfileHandles"])
            self.assertNotIn(touch, rec[outer]["containedProfileHandles"])

            # Independent topology/coordinate replay on the actually reopened DXF.
            saved = ezdxf.readfile(path)
            polys = {}
            for h in receipt["rings"]:
                entity = saved.entitydb[h]
                points = [tuple(v)[:2] for v in entity.vertices_in_wcs()]
                polys[h] = Polygon(points)
                self.assertTrue(polys[h].is_valid)
                self.assertEqual(rec[h]["sourceHandle"], h)
                self.assertEqual(rec[h]["sourceOwnerHandle"], entity.dxf.owner)
                self.assertEqual(rec[h]["handlePath"], [h])
                self.assertEqual(rec[h]["blockNestingDepth"], 0)
                self.assertTrue(rec[h]["sourceClosed"])
                self.assertFalse(rec[h]["quantityEligible"])
                self.assertAlmostEqual(rec[h]["areaM2"], polys[h].area, places=9)
                tr = rec[h]["ocsToWCSM"]
                self.assertEqual(tr["sourceScaleM"], 1.)
                for (u, v), actual in zip(entity.get_points("xy"), points):
                    predicted = [tr["originM"][i] + tr["sourceScaleM"] *
                                 (u*tr["axisXWCS"][i] + v*tr["axisYWCS"][i]) for i in range(3)]
                    self.assertLess(math.dist(predicted[:2], actual), 1e-12)
            for h, poly in polys.items():
                expected = sorted(k for k, other in polys.items() if k != h and
                                  poly.contains(other) and poly.boundary.disjoint(other.boundary))
                self.assertEqual(rec[h]["containedProfileHandles"], expected)
            self.assertEqual(rec[opened]["sourceOwnerHandle"], saved.entitydb[opened].dxf.owner)
            self.assertEqual(rec[right]["sourceExtrusion"], [0, 0, -1])

            # Existing admission gates remain: aggregate selection is ambiguous;
            # the open outline cannot be a metering ring even when manually selected.
            ambiguous = native.review(path, sha, [a], profiles=[left, outer])
            self.assertEqual(ambiguous["profileDifference"]["state"], "multiple-texts-review")
            self.assertIn(b, ambiguous["profileDifference"]["competingTextHandles"])
            self.assertFalse(ambiguous["quantityEligible"])
            with self.assertRaisesRegex(ValueError, "two distinct source rings required"):
                native.review(path, sha, [a], profiles=[left, opened])
            self.assertEqual(path.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
