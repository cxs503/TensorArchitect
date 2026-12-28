"""Required public synthetic native CAD -> production archive -> finish replay.

The existing verify.yml discovers test_dxf*.py. Do not skip when a producer,
dependency or receiver fails. This is not a private-project receipt.
"""
import codecs
import csv
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
REPLAY = ROOT / "docs/work-packages/WP-015/window-finish-native-replay-20261221.py"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_json(path):
    return json.loads(path.read_bytes())


class NativeWindowFinishReplay(unittest.TestCase):
    def verify_archive(self, path, receipt, project):
        self.assertEqual(digest(path.read_bytes()), receipt["zipSHA256"])
        with zipfile.ZipFile(path) as z:
            self.assertIsNone(z.testzip())
            names = z.namelist()
            self.assertEqual(len(names), len(set(names)))
            manifest_bytes = z.read("manifest.json")
            self.assertEqual(digest(manifest_bytes), receipt["manifestSHA256"])
            manifest = json.loads(manifest_bytes)
            self.assertEqual(manifest["workspaceSHA256"], receipt["workspaceSHA256"])
            self.assertFalse(manifest["engineeringApproved"])
            self.assertFalse(manifest["readyForConstruction"])
            rows = manifest["files"]
            self.assertEqual(len(rows), len({r["name"] for r in rows}))
            self.assertEqual(set(names), {"manifest.json"} | {r["name"] for r in rows})
            for row in rows:
                data = z.read(row["name"])
                self.assertEqual(len(data), row["bytes"], row["name"])
                self.assertEqual(digest(data), row["sha256"], row["name"])
            workspace = json.loads(z.read("design-production.json"))
            self.assertEqual(workspace["project"], project)
            index_bytes = z.read("room-coordination/index.json")
            self.assertEqual(digest(index_bytes), receipt["coordinationFileSHA256"])
            index = json.loads(index_bytes)
            self.assertEqual(index["projectId"], project["id"])
            self.assertEqual(index["projectRevision"], project["revision"])
            self.assertEqual(index["projectSHA256"], receipt["projectSHA256"])
            self.assertFalse(index["wholeBuildingVerified"])
            self.assertFalse(index["engineeringApproved"])
            self.assertFalse(index["readyForConstruction"])
            self.assertEqual(
                index["structuralReviewSHA256"],
                receipt["disciplineReceipts"]["structuralReviewSHA256"],
            )
            self.assertEqual(
                index["mechanicalInputSHA256"],
                receipt["disciplineReceipts"]["mechanicalInputSHA256"],
            )
            self.assertEqual(
                receipt["disciplineReceipts"]["mechanicalRoomDependencies"],
                [{"spaceId": r["spaceId"], "levelId": r["levelId"],
                  "sha256": r["mechanicalDependencySHA256"]} for r in index["rooms"]],
            )
            derived = receipt["derivedFiles"]
            self.assertEqual(derived["state"], "producer-replayed-exact-bytes")
            self.assertEqual(derived["projectSHA256"], index["projectSHA256"])
            self.assertEqual(derived["inputSHA256"], index["mechanicalInputSHA256"])
            expected = {"room-coordination/mechanical.json", "room-coordination/equipment.csv"}
            for i in range(len(index["rooms"])):
                expected.update({f"room-coordination/room-{i + 1}/plan.svg",
                                 f"room-coordination/room-{i + 1}/system.svg"})
            self.assertEqual(len(derived["files"]), len(expected))
            self.assertEqual({f["name"] for f in derived["files"]}, expected)
            for f in derived["files"]:
                body = z.read(f["name"])
                self.assertEqual(digest(body), f["sha256"])
                self.assertEqual(len(body), f["bytes"])
            return index

    def test_actual_native_replay_and_independent_receiving(self):
        with tempfile.TemporaryDirectory(prefix="ta-window-finish-native-") as tmp:
            output = Path(tmp) / "replay"
            run = subprocess.run(
                [sys.executable, str(REPLAY), str(output)], cwd=ROOT,
                capture_output=True, text=True, encoding="utf-8", timeout=240,
            )
            self.assertEqual(run.returncode, 0, run.stdout + "\n" + run.stderr)
            native = read_json(output / "native.json")
            binding = read_json(output / "binding.json")
            result = read_json(output / "revision.json")
            self.assertEqual(result, read_json(output / "finish.json"))
            self.assertTrue(binding["candidateOnly"])
            self.assertFalse(binding["quantityEligible"])
            self.assertFalse(binding["engineeringApproved"])
            self.assertFalse(binding["readyForConstruction"])
            self.assertFalse(binding["scope"]["wholeBuildingVerified"])
            self.assertEqual(binding["scope"]["kind"], "single-window-host-wall-finish")
            for entry in binding["files"]:
                body = (output / Path(entry["name"]).name).read_bytes()
                self.assertEqual(digest(body), entry["sha256"])
                self.assertEqual(len(body), entry["bytes"])
            projects, indexes = {}, {}
            for side in ("before", "after"):
                dxf = output / (side + ".dxf")
                source_bytes = dxf.read_bytes()
                self.assertEqual(digest(source_bytes), binding[side]["sourceSHA256"])
                self.assertEqual(digest(source_bytes), native["window"][side]["sourceSHA256"])
                doc = ezdxf.readfile(dxf)
                self.assertEqual(doc.units, 6)
                self.assertGreater(len(doc.modelspace()), 0)
                projects[side] = read_json(output / (side + "-project.json"))
                indexes[side] = self.verify_archive(
                    output / (side + "-delivery.zip"), binding[side], projects[side],
                )
                self.assertTrue(binding["quantityGate"][side]["confirmationBlocked"])
                self.assertTrue(result[side]["metering"]["confirmationBlocked"])
                scope = result[side]["metering"]["profileScope"]
                self.assertEqual(scope["state"], "candidate-evidence-complete")
                self.assertFalse(scope["quantityEligible"])
                source_scope = native["metering"][side]["profileScopeDiagnostics"]
                for record in scope["records"]:
                    self.assertEqual(record, source_scope["records"][record["sourceHandle"]])
                self.assertEqual({r["sourceHandle"] for r in scope["records"]},
                                 {result[side]["metering"]["profilePair"][k]["handle"] for k in ("inner", "return")})
                self.assertAlmostEqual(
                    result[side]["metering"]["distinctAreaBasis"]["netMinusNativeM2"],
                    -1.76, places=8,
                )
            self.assertNotEqual(binding["before"]["zipSHA256"], binding["after"]["zipSHA256"])
            self.assertNotEqual(binding["before"]["sourceSHA256"], binding["after"]["sourceSHA256"])
            self.assertEqual(projects["before"]["id"], projects["after"]["id"])
            self.assertGreater(projects["after"]["revision"], projects["before"]["revision"])
            opening_id = binding["openingId"]
            def selected(side):
                rooms = indexes[side]["rooms"]
                room = next(r for r in rooms if r["spaceId"] == binding["roomId"])
                self.assertEqual(room["levelId"], binding["levelId"])
                return next(a for a in room["apertures"] if a["openingId"] == opening_id)
            b, a = selected("before"), selected("after")
            self.assertAlmostEqual(a["widthM"] - b["widthM"], .375, places=8)
            self.assertAlmostEqual(a["heightM"], b["heightM"], places=8)
            self.assertAlmostEqual(result["netFaceDeltaM2"], -.5625, places=8)
            self.assertAlmostEqual(result["candidateBudget"]["knownSubtotalDelta"], -28.125, places=8)
            self.assertIsNone(result["budget"]["totalDelta"])
            self.assertIsNone(result["candidateBudget"]["totalDelta"])
            # The strict receiver now includes real A3 DXF review drawings.
            # Read their native LINE entities, verify source-to-paper mapping,
            # independently compare dimensions and area, then edit/save/reopen a copy.
            for side in ("before", "after"):
                sheet_index = read_json(output / (side + "-sheets.json"))
                self.assertEqual(sheet_index["projectSHA256"], binding[side]["projectSHA256"])
                self.assertEqual(sheet_index["sourceSHA256"], binding[side]["sourceSHA256"])
                self.assertEqual(sheet_index["projectRevision"], projects[side]["revision"])
                self.assertFalse(sheet_index["engineeringApproved"])
                self.assertFalse(sheet_index["targetClientReceivingVerified"])
                self.assertEqual(len(sheet_index["sheets"]), 7)
                self.assertEqual([v["diagram"]["id"] for v in sheet_index["sheets"][-2:]],
                                 ["host-window-plan-cut", "host-window-vertical-cut"])
                aperture = selected(side)
                elevation = sheet_index["sheets"][0]
                self.assertAlmostEqual(elevation["sourceReferences"][0]["dimensions"][1]["lengthMm"],
                                       aperture["widthM"] * 1000, places=7)
                self.assertAlmostEqual(sum(v["diagram"]["areaM2"] for v in sheet_index["sheets"][1:-2]),
                                       sum(p["areaM2"] for p in result[side]["finish"]["patches"]
                                           if p["role"] == "reveal" and p["openingId"] == opening_id), places=8)
                for view in sheet_index["sheets"]:
                    path = output / (view["id"] + ".dxf")
                    original = path.read_bytes()
                    doc = ezdxf.readfile(path)
                    self.assertEqual(doc.units, 4)
                    entities = [e for e in doc.modelspace().query("LINE")
                                if e.dxf.layer == "TA_GEOMETRY"]
                    ref = view["sourceReferences"][0]
                    lines = view["diagram"]["lines"]
                    self.assertEqual(len(entities), len(lines))
                    def paper(point):
                        return [(point[i] - ref["sourceOrigin"][i]) * 1000 / ref["scale"]
                                + ref["paperOriginMm"][i] for i in range(2)]
                    for entity, segment in zip(entities, lines):
                        for actual, expected in zip(entity.dxf.start, paper(segment["a"])):
                            self.assertAlmostEqual(actual, expected, places=6)
                        for actual, expected in zip(entity.dxf.end, paper(segment["b"])):
                            self.assertAlmostEqual(actual, expected, places=6)
                    if view is elevation or view["diagram"]["id"].endswith("-cut"):
                        first = entities[0]
                        new_x = first.dxf.end.x + 1.0
                        first.dxf.end = (new_x, first.dxf.end.y, first.dxf.end.z)
                        edited = output / (view["id"] + "-edited-sheet.dxf")
                        doc.saveas(edited)
                        again = ezdxf.readfile(edited)
                        reread = [e for e in again.modelspace().query("LINE")
                                  if e.dxf.layer == "TA_GEOMETRY"]
                        self.assertAlmostEqual(reread[0].dxf.end.x, new_x, places=7)
                        self.assertNotEqual(digest(edited.read_bytes()), digest(original))
                        self.assertEqual(path.read_bytes(), original)
            quantities = output / "quantities.csv"
            # The production CSV writer intentionally emits a UTF-8 BOM for CAD/office receivers.
            self.assertTrue(quantities.read_bytes().startswith(codecs.BOM_UTF8))
            with quantities.open(encoding="utf-8-sig", newline="") as stream:
                rows = list(csv.DictReader(stream))
            by_role = {r["role"]: r for r in rows}
            self.assertEqual(len(rows), 3)
            self.assertEqual(set(by_role), {"wall", "reveal", "skirting"})
            for row in rows:
                self.assertEqual(row["opening_id"], opening_id)
                self.assertEqual(row["before_source_sha256"], binding["before"]["sourceSHA256"])
                self.assertEqual(row["after_source_sha256"], binding["after"]["sourceSHA256"])
                self.assertEqual(row["confirmed_subset_amount_delta"], "")
                self.assertEqual(row["engineering_approved"], "false")
            self.assertAlmostEqual(float(by_role["wall"]["delta"]), -.5625, places=8)
            self.assertAlmostEqual(float(by_role["reveal"]["delta"]), .045, places=8)
            self.assertAlmostEqual(float(by_role["skirting"]["delta"]), 0, places=8)


if __name__ == "__main__":
    unittest.main()
