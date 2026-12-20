"""Reopen an actual edited INSERT and check the width-only revision gate."""
import copy
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys
import unittest

import ezdxf
import test_dxf_projected_room_batch as fixture

SCRIPT = fixture.SCRIPT.with_name("review-window-revision.py")
spec = importlib.util.spec_from_file_location("revision", SCRIPT)
revision = importlib.util.module_from_spec(spec)
spec.loader.exec_module(revision)


class WindowRevisionTest(unittest.TestCase):
    def setUp(self):
        self.data = f = fixture.ProjectedRoomBatch()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.request, self.drawing = f.root/"input.json", f.root/"overlay.dxf"
        self.meta = dict(projectId="public-test", levelId="L1", frameId="F1",
                         roomId="L1R1", openingId="L1-window-11", units="m")
        self.height = dict(valueM=1.5, state="confirmed", source="synthetic dimension")

    def native(self, change=None, move_wall=True):
        f = self.data
        floor = f.plan["floors"][0]
        old = floor["selection"]["sourceSHA256"]
        before = dict(revision=7, plan="before.json",
                      planSHA256=f.write_json(f.root/"before.json", f.plan))
        window = floor["selection"]["entities"][11]["handlePath"][0]
        wall = floor["selection"]["entities"][4]["handlePath"][0]

        def edit(doc):
            doc.entitydb[window].dxf.xscale = 1.375
            if move_wall:
                doc.entitydb[wall].dxf.start = (8.375, 4, 0)
            if change:
                change(doc)

        f.edit(1, "edited.dxf", edit)
        floor["projection"] = "edited-plane.json"
        f.rebind(1)
        after = dict(revision=8, previousSourceSHA256=old, plan="after.json",
                     planSHA256=f.write_json(f.root/"after.json", f.plan))
        return dict(self.meta, before=before, after=after, height=self.height)

    def explicit(self):
        old = dict(revision="A", sourceSHA256="d"*64, handlePath=["window", "segment"],
                   segmentM=[[2, 0], [4, 0]], wallSegments=[
                       dict(handlePath=["left"], segmentM=[[2, 0], [0, 0]]),
                       dict(handlePath=["gap"], segmentM=[[4.6, 0], [7, 0]])])
        new = copy.deepcopy(old)
        new.update(revision="B", previousSourceSHA256=old["sourceSHA256"],
                   segmentM=[[2, 0], [4.5, 0]])
        return dict(self.meta, before=old, after=new)

    def check(self, req):
        return revision.review(self.request, self.data.write_json(self.request, req))

    def cli(self, req, status=2, pin=None):
        sha = self.data.write_json(self.request, req)
        run = subprocess.run([sys.executable, str(SCRIPT), str(self.request), pin or sha,
                              "--drawing", str(self.drawing)], capture_output=True, text=True,
                             encoding="utf-8", timeout=150)
        self.assertEqual(run.returncode, status, run.stderr)
        if status == 2:
            return json.loads(run.stdout)
        self.assertEqual(run.stdout, "")
        return run.stderr

    def test_raw_width_and_independent_overlay(self):
        req = self.native()
        source = self.data.root/"floor-1.dxf"
        original = source.read_bytes()
        result = self.cli(req)
        self.assertEqual(original, source.read_bytes())
        self.assertTrue(result["sourceReplayVerified"])
        self.assertTrue(result["twoEndedRoomSupport"])
        self.assertEqual(result["before"]["effectiveInsunits"], 6)
        self.assertEqual(result["before"]["netAreaM2"], 5*4)
        self.assertEqual(result["after"]["netAreaM2"], 5*4)
        self.assertEqual(len(result["changedWalls"]), 1)
        self.assertEqual(result["unchangedSelectedWallCount"], 7)
        self.assertEqual(result["impact"]["roomPlanAreaDeltaM2"], 0)
        self.assertEqual(result["impact"]["openingWidthDeltaM"], .375)
        self.assertEqual(result["impact"]["singleFaceGeometricDeltaM2"], -.5625)
        self.assertIsNone(result["impact"]["budgetDelta"])
        self.assertFalse(any(result[k] for k in ("exteriorConfirmed", "hostWallConfirmed",
                                                "quantityEligible", "engineeringApproved")))
        self.assertEqual(result["drawing"]["sha256"], fixture.sha(self.drawing))
        doc = ezdxf.readfile(self.drawing)
        self.assertEqual(doc.units, 6)
        self.assertEqual([math.dist(line.dxf.start, line.dxf.end)
                          for line in doc.modelspace().query("LINE")], [1, 1.375])
        self.assertEqual([t.dxf.text for t in doc.modelspace().query("TEXT")],
                         ["REVIEW BEFORE W=1.000000000 m", "REVIEW AFTER W=1.375000000 m"])
        self.assertEqual(doc.modelspace()[0].get_xdata("TA_WINDOW_REVIEW")[1].value,
                         fixture.sha(source))
        doc.modelspace()[1].dxf.text = "REVIEW MODIFIED"
        saved = self.data.root/"edited-overlay.dxf"
        doc.saveas(saved)
        self.assertEqual(ezdxf.readfile(saved).modelspace()[1].dxf.text, "REVIEW MODIFIED")
        self.assertEqual(result["drawing"]["sha256"], fixture.sha(self.drawing))

    def test_raw_unchanged_wall_crossing_width_is_not_support(self):
        result = self.check(self.native(move_wall=False))
        self.assertFalse(result["twoEndedRoomSupport"])
        self.assertIn("endpoint-1-unsupported", result["after"]["issues"])
        self.assertEqual(result["after"]["collinearOverlaps"][0]["overlapM"], .375)
        self.assertEqual(result["impact"]["openingWidthDeltaM"], .375)
        self.assertIsNone(result["impact"]["singleFaceGeometricDeltaM2"])

    def test_raw_unrelated_rebound_edit_rejected(self):
        label = self.data.edit_handles[1][1]
        req = self.native(lambda doc: setattr(doc.entitydb[label].dxf, "text", "other 19m2"))
        with self.assertRaisesRegex(ValueError, "Unrelated selected"):
            self.check(req)

    def test_native_stale_bytes_and_wrong_frame(self):
        req = self.native()
        with self.assertRaisesRegex(ValueError, "Wrong projection frame"):
            self.check(dict(req, frameId="F2"))
        with (self.data.root/"edited.dxf").open("ab") as f:
            f.write(b" ")
        with self.assertRaisesRegex(ValueError, "mismatch|Mismatch"):
            self.check(req)

    def test_gap_unconfirmed_height_and_duplicate_walls(self):
        req = self.explicit()
        for row in (req["before"], req["after"]):
            row["wallSegments"].append(dict(handlePath=["other"], segmentM=[[2, 0], [1, 0]]))
        result = self.check(dict(req, height=dict(self.height, state="provisional")))
        self.assertFalse(result["sourceReplayVerified"])
        self.assertFalse(result["twoEndedRoomSupport"])
        for row in (result["before"], result["after"]):
            self.assertIn("endpoint-0-ambiguous", row["issues"])
            self.assertIn("endpoint-1-unsupported", row["issues"])
            self.assertIn("no-closed-ring", row["issues"])
        self.assertEqual(result["impact"]["openingWidthDeltaM"], .5)
        self.assertAlmostEqual(result["before"]["collinearGaps"][1][0]["gapM"], .6)
        self.assertAlmostEqual(result["after"]["collinearGaps"][1][0]["gapM"], .1)
        for key in ("roomPlanAreaDeltaM2", "rectangularOpeningAreaDeltaM2",
                    "singleFaceGeometricDeltaM2", "budgetDelta"):
            self.assertIsNone(result["impact"][key])

    def test_unchanged_unverified_ring_and_changed_shape(self):
        req = self.explicit()
        for row in (req["before"], req["after"]):
            row["roomRingM"] = [[0, 0], [7, 0], [7, 2], [0, 2], [0, 0]]
        result = self.check(dict(req, height=self.height))
        self.assertEqual(result["before"]["netAreaM2"], 14)
        self.assertIsNone(result["impact"]["singleFaceGeometricDeltaM2"])
        req["after"]["roomRingM"] = [[0, 0], [7, 0], [8, 2], [1, 2], [0, 0]]
        with self.assertRaisesRegex(ValueError, "Room geometry changed"):
            self.check(req)

    def test_shrinking_rotated_centre_and_provisional_ring(self):
        req = self.explicit()
        for name, span in (("before", [[-3, -4], [3, 4]]),
                           ("after", [[-1.5, -2], [1.5, 2]])):
            req[name].update(segmentM=span, wallSegments=[],
                             roomRingM=[[0, 0], [1, 1], [0, 1], [1, 0], [0, 0]])
        result = self.check(dict(req, height=self.height))
        self.assertIn("invalid-room-ring", result["before"]["issues"])
        self.assertEqual(result["impact"]["openingWidthDeltaM"], -5)
        self.assertEqual(result["impact"]["rectangularOpeningAreaDeltaM2"], -7.5)
        self.assertIsNone(result["impact"]["singleFaceGeometricDeltaM2"])

    def test_invalid_edits_and_pins(self):
        for patch in (dict(previousSourceSHA256="b"*64), dict(handlePath=["wrong"]),
                      dict(revision="A"), dict(segmentM=[[2, 0], [4, 0]]),
                      dict(segmentM=[[2, 0], [5, .001]]), dict(segmentM=[[3, 0], [7, 0]]),
                      dict(wallSegments=[]), dict(segmentM=[[2, True], [5, 0]])):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                req = self.explicit()
                req["after"].update(patch)
                self.check(req)
        req = self.explicit()
        self.assertIn("SHA256", self.cli(req, 1, "0"*64))
        self.assertFalse(self.drawing.exists())
        self.drawing.write_bytes(b"preserve")
        self.cli(req, 1)
        self.assertEqual(self.drawing.read_bytes(), b"preserve")
