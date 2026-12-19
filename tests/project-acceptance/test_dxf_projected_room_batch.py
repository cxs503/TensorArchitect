"""Native DXF replay into the existing finite-source room review, not authoring."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/project-acceptance/review-projected-cad-room-batch.py"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ProjectedRoomBatch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.plan_path = self.root / "plan.json"
        self.plan = {"schemaVersion": 1, "floors": []}
        self.edit_handles = {}
        for i in range(1, 5):
            self.add_floor(i)

    def write_json(self, path, value):
        path.write_text(json.dumps(value, ensure_ascii=True, allow_nan=False), encoding="utf-8")
        return sha(path)

    def add_floor(self, i):
        level, frame, z = f"L{i}", f"F{i}", (i - 1) * 3.2
        doc = ezdxf.new("R2018")
        doc.header["$INSUNITS"] = 6  # metres, no external unit override
        doc.layers.new("DOORS")
        doc.layers.new("WINDOWS")
        doc.layers.new("WALL-FACE")
        doc.layers.new("COLUMN-FACE")
        m = doc.modelspace()
        entities = []

        def bind(kind, path, indices):
            entity_id = f"{level}-{kind}-{len(entities)}"
            entities.append({"id": entity_id, "kind": kind, "handlePath": path,
                             "segmentIndices": indices})

        def line(kind, a, b, layer="WALL-FACE"):
            e = m.add_line((*a, z), (*b, z), dxfattribs={"layer": layer})
            bind(kind, [e.dxf.handle], [0])

        # One actual facade spans both rooms; openings occupy explicit native
        # finite spans. No gap closure or area-driven reconstruction.
        for a, b in [
            ((10, 0), (0, 0)), ((0, 0), (0, 4)), ((10, 0), (10, 4)),
            ((0, 4), (7, 4)), ((8, 4), (10, 4)),
            ((5, 0), (5, .5)), ((5, 1.5), (5, 2)), ((5, 3), (5, 4))
        ]:
            line("wall", a, b)
        line("door", (5, .5), (5, 1.5), "DOORS")
        line("door", (5, 3), (5, 2), "DOORS")
        column = m.add_lwpolyline([(1, 1), (2, 1), (2, 2), (1, 2)],
                                  close=True, dxfattribs={"elevation": z, "layer": "COLUMN-FACE"})
        bind("column", [column.dxf.handle], [0, 1, 2, 3])

        # Real INSERT child path, not a synthetic report record.
        window = doc.blocks.new("WINDOW_FINITE_FACE")
        child = window.add_line((0, 0, 0), (1, 0, 0))
        insert = m.add_blockref("WINDOW_FINITE_FACE", (7, 4, z), dxfattribs={"layer": "WINDOWS"})
        bind("window", [insert.dxf.handle, child.dxf.handle], [0])
        rooms = []
        for j, (x, area) in enumerate([(3, 19), (7, 20)]):
            rid = f"{level}R{j}"
            label = m.add_text(f"Room {j} {area}m2",
                               dxfattribs={"insert": (x, 2, z), "height": .2})
            rooms.append({"id": rid, "name": f"Room {j}", "labelId": rid + "A",
                          "labelPath": [label.dxf.handle],
                          "sourceEntityIds": [e["id"] for e in entities]})
            if j == 0:
                self.edit_handles[i] = (column.dxf.handle, label.dxf.handle)
        source = self.root / f"floor-{i}.dxf"
        doc.saveas(source, fmt="bin" if i % 2 == 0 else "asc")
        selection = {"levelId": level, "frameId": frame, "elevationM": z,
                     "sourceSHA256": sha(source), "unitEvidenceSHA256": None,
                     "selectionSource": "public synthetic explicit native handles",
                     "entities": entities, "rooms": rooms}
        floor = {"source": source.name, "projection": f"plane-{i}.json",
                 "unitEvidence": None, "selection": selection}
        self.plan["floors"].append(floor)
        self.rebind(i)

    def rebind(self, i):
        floor = self.plan["floors"][i - 1]
        s = floor["selection"]
        s["sourceSHA256"] = sha(self.root / floor["source"])
        plane = {"sourceSHA256": s["sourceSHA256"], "unitEvidenceSHA256": None,
                 "frameId": s["frameId"], "source": "synthetic exact XY plane",
                 "reviewState": "confirmed", "reviewReference": "synthetic only",
                 "originMetres": [0, 0, s["elevationM"]],
                 "uAxis": [1, 0, 0], "vAxis": [0, 1, 0]}
        s["projectionEvidenceSHA256"] = self.write_json(self.root / floor["projection"], plane)

    def cli(self, expected_sha, exit_code):
        p = subprocess.run([sys.executable, str(SCRIPT), str(self.plan_path), expected_sha],
                           capture_output=True, text=True, encoding="utf-8", timeout=140)
        self.assertEqual(p.returncode, exit_code, p.stderr)
        if exit_code == 2:
            return json.loads(p.stdout)
        self.assertEqual(p.stdout, "")
        return p.stderr

    def run_plan(self):
        return self.cli(self.write_json(self.plan_path, self.plan), 2)

    def edit(self, i, name, mutate):
        floor = self.plan["floors"][i - 1]
        original = self.root / floor["source"]
        frozen = original.read_bytes()
        doc = ezdxf.readfile(original)
        mutate(doc)
        changed = self.root / name
        doc.saveas(changed)
        self.assertEqual(original.read_bytes(), frozen)
        floor["source"] = name

    def test_actual_four_floor_dxf_to_existing_candidate_index(self):
        before = {f["source"]: (self.root / f["source"]).read_bytes()
                  for f in self.plan["floors"]}
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 8)
        self.assertEqual(result["selectedRoomCount"], 8)
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]], [19, 20] * 4)
        self.assertEqual(sum(r["boundaryAreaM2"] for r in result["rooms"]), 156)
        self.assertEqual(result["excluded"], [])
        self.assertEqual(len(result["sourceReplayReceipts"]), 4)
        self.assertTrue(result["sourceReplayVerified"])
        self.assertTrue(result["candidateOnly"])
        self.assertFalse(result["intakeReady"])
        self.assertFalse(result["engineeringApproved"])
        self.assertFalse(result["quantityEligible"])
        self.assertEqual(len([b for b in result["sourceBindings"]
                              if b.get("kind") == "window" and len(b["handlePath"]) == 2]), 4)
        self.assertEqual([r["sourceSHA256"] for r in result["sourceReplayReceipts"]],
                         [sha(self.root / f["source"]) for f in self.plan["floors"]])
        for name, raw in before.items():
            self.assertEqual((self.root / name).read_bytes(), raw)

    def test_native_edit_save_reopen_rebind_and_independent_area(self):
        first = self.run_plan()
        old_plan_sha = sha(self.plan_path)
        column, label = self.edit_handles[1]

        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"

        self.edit(1, "edited.dxf", mutate)
        # Wrong source bytes under a fresh plan digest are still rejected.
        stderr = self.cli(self.write_json(self.plan_path, self.plan), 1)
        self.assertRegex(stderr, "SHA256 mismatch|source.*mismatch")
        self.assertIn("Selection plan SHA256", self.cli(old_plan_sha, 1))
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(revised["summary"]["reviewable"], 8)
        self.assertEqual(revised["rooms"][0]["boundaryAreaM2"], 18.5)
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        self.assertEqual(revised["rooms"][1:], first["rooms"][1:])
        self.assertNotEqual(revised["sourceReplayReceipts"][0]["sourceSHA256"],
                            first["sourceReplayReceipts"][0]["sourceSHA256"])
        self.assertEqual(revised["sourceReplayReceipts"][1:], first["sourceReplayReceipts"][1:])

    def test_hidden_shared_door_conflict_does_not_erase_other_floors(self):
        self.edit(1, "hidden.dxf", lambda doc: doc.layers.get("DOORS").off())
        self.rebind(1)
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 6)
        self.assertEqual(len(result["excluded"]), 2)
        self.assertTrue(all(r["sourceEvidenceStatus"] == "isolated-conflict"
                            for r in result["rooms"][:2]))
        self.assertTrue(all(r["boundaryRecovery"]["status"] == "candidate-only"
                            for r in result["rooms"][2:]))
        self.assertFalse(result["quantityEligible"])


    def use_declared_layers(self):
        for floor in self.plan["floors"]:
            s = floor["selection"]
            # Only existing native opening selections and label anchors remain.
            s["entities"] = [e for e in s["entities"] if e["kind"] in ("door", "window")]
            keep = {e["id"] for e in s["entities"]}
            for room in s["rooms"]:
                room["sourceEntityIds"] = [i for i in room["sourceEntityIds"] if i in keep]
            s["wallColumnLayers"] = [{"layer": "wall-face", "kind": "wall"},
                                     {"layer": "COLUMN-FACE", "kind": "column"}]

    def test_declared_layers_native_batch_and_edit(self):
        explicit = self.run_plan()
        self.use_declared_layers()
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 8)
        self.assertEqual(result["excluded"], [])
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]],
                         [r["boundaryAreaM2"] for r in explicit["rooms"]])
        self.assertEqual([len(f["candidates"]) for f in result["wallColumnLayerSelections"]], [9]*4)
        self.assertTrue(all(f["status"] == "candidate-pool" and f["candidateOnly"]
                            for f in result["wallColumnLayerSelections"]))
        self.assertEqual(len([b for b in result["sourceBindings"]
                              if b.get("kind") == "wall"]), 32)
        self.assertEqual(len([b for b in result["sourceBindings"]
                              if b.get("kind") == "column"]), 4)
        self.assertFalse(result["engineeringApproved"])
        self.assertFalse(result["quantityEligible"])
        column, label = self.edit_handles[1]

        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"

        self.edit(1, "layer-edited.dxf", mutate)
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(revised["summary"]["reviewable"], 8)
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        self.assertEqual(revised["rooms"][1:], result["rooms"][1:])

    def test_declared_layers_hidden_and_unsupported_isolate_floors(self):
        self.use_declared_layers()
        self.edit(1, "layer-hidden.dxf", lambda doc: doc.layers.get("WALL-FACE").off())
        self.rebind(1)
        # An ARC on a nominated layer is not silently discarded or used to
        # construct an invented straight boundary.
        self.edit(2, "layer-arc.dxf", lambda doc: doc.modelspace().add_arc(
            (2, 2, 3.2), 0.25, 0, 90, dxfattribs={"layer": "WALL-FACE"}))
        self.rebind(2)
        result = self.run_plan()
        self.assertEqual(result["selectedRoomCount"], 8)
        self.assertEqual(result["summary"]["reviewable"], 4)
        self.assertEqual(len(result["excluded"]), 4)
        self.assertEqual({r["levelId"] for r in result["rooms"]}, {"L3", "L4"})
        self.assertEqual([f["status"] for f in result["wallColumnLayerSelections"]],
                         ["isolated-conflict"]*2 + ["candidate-pool"]*2)
        self.assertTrue(any(p["reason"] == "nominated-layer-omitted-entity"
                            for p in result["wallColumnLayerSelections"][1]["problems"]))
        self.assertFalse(result["quantityEligible"])

    def test_declared_layers_conflicting_role_refused(self):
        self.use_declared_layers()
        self.plan["floors"][0]["selection"]["wallColumnLayers"].append(
            {"layer": "WALL-FACE", "kind": "column"})
        self.assertIn("DXF room replay rejected",
                      self.cli(self.write_json(self.plan_path, self.plan), 1))


    def use_declared_openings(self):
        self.use_declared_layers()
        for floor in self.plan["floors"]:
            s = floor["selection"]
            s["entities"] = []
            for room in s["rooms"]:
                room["sourceEntityIds"] = []
            s["openingBoundaryLayers"] = [
                {"layer": "doors", "kind": "door"},
                {"layer": "WINDOWS", "kind": "window", "blockName": "window_finite_face"},
            ]

    def test_declared_opening_layers_native_batch_and_edit(self):
        self.use_declared_openings()
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 8)
        self.assertEqual(result["excluded"], [])
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]], [19, 20] * 4)
        receipts = result["openingBoundaryLayerSelections"]
        self.assertEqual([len(r["candidates"]) for r in receipts], [3] * 4)
        self.assertEqual(len([b for b in result["sourceBindings"] if b.get("kind") == "door"]), 8)
        windows = [w for r in receipts for w in r["witnesses"] if w["kind"] == "window"]
        self.assertEqual(len(windows), 4)
        self.assertTrue(all(len(w["boundaryPath"]) == 2 and len(w["instancePath"]) == 1
                            for w in windows))
        self.assertFalse(result["quantityEligible"])
        self.assertFalse(result["engineeringApproved"])
        column, label = self.edit_handles[1]

        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"

        self.edit(1, "opening-edited.dxf", mutate)
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(revised["summary"]["reviewable"], 8)
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        self.assertEqual(revised["rooms"][1:], result["rooms"][1:])

    def test_declared_opening_layers_hidden_and_ambiguous_block_isolate(self):
        self.use_declared_openings()
        self.edit(1, "opening-hidden.dxf", lambda doc: doc.layers.get("DOORS").off())
        self.rebind(1)
        self.edit(2, "opening-ambiguous.dxf", lambda doc: doc.blocks.get(
            "WINDOW_FINITE_FACE").add_line((0, 0, 0), (1, 0.1, 0)))
        self.rebind(2)
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 4)
        self.assertEqual(result["selectedRoomCount"], 8)
        self.assertEqual(len(result["excluded"]), 4)
        self.assertEqual({r["levelId"] for r in result["rooms"]}, {"L3", "L4"})
        receipts = result["openingBoundaryLayerSelections"]
        self.assertEqual([r["status"] for r in receipts],
                         ["isolated-conflict"] * 2 + ["candidate-pool"] * 2)
        self.assertTrue(any(p["reason"] == "opening-block-identity-or-contents-ambiguous"
                            for p in receipts[1]["problems"]))
        self.assertFalse(result["intakeReady"])
        self.assertFalse(result["quantityEligible"])

    def use_swing_blocks(self):
        self.use_declared_openings()
        for i in range(1, 5):
            def mutate(doc):
                doc.layers.new("THRESHOLD")
                block = doc.blocks.new("SINGLE_SWING")
                block.add_line((0, 0), (1, 0), dxfattribs={"layer": "THRESHOLD"})
                block.add_line((0, 0), (0, 1))
                block.add_arc((0, 0), 1, 0, 90)
                m = doc.modelspace()
                for line in list(m.query("LINE")):
                    if line.dxf.layer == "DOORS":
                        m.delete_entity(line)
                for y in (.5, 2):
                    m.add_blockref("SINGLE_SWING", (5, y, (i-1)*3.2),
                                   dxfattribs={"layer": "DOORS", "rotation": 90})
            self.edit(i, f"swing-{i}.dxf", mutate)
            self.rebind(i)
            self.plan["floors"][i-1]["selection"]["openingBoundaryLayers"][0] = {
                "layer": "DOORS", "kind": "door", "blockName": "SINGLE_SWING",
                "thresholdChildLayer": "THRESHOLD"}

    def test_native_swing_threshold_witness_batch(self):
        self.use_swing_blocks()
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 8)
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]], [19, 20]*4)
        witnesses = [w for f in result["openingBoundaryLayerSelections"] for w in f["witnesses"]
                     if w["kind"] == "door"]
        self.assertEqual(len(witnesses), 8)
        for w in witnesses:
            self.assertEqual(len(w["boundaryPath"]), 2)
            self.assertEqual(len(w["swingWitness"]["leafPath"]), 2)
            self.assertEqual(len(w["swingWitness"]["arcPath"]), 2)
            self.assertEqual(w["swingWitness"]["sweepDegrees"], 90)
        self.assertFalse(result["quantityEligible"])
        column, label = self.edit_handles[1]
        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"
        self.edit(1, "swing-column-edit.dxf", mutate)
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        self.assertEqual(revised["rooms"][1:], result["rooms"][1:])

    def test_native_swing_rejects_bad_arc_and_hidden_threshold(self):
        self.use_swing_blocks()
        def wrong(doc):
            list(doc.blocks.get("SINGLE_SWING").query("ARC"))[0].dxf.radius = 1.1
        self.edit(1, "wrong-swing.dxf", wrong)
        self.rebind(1)
        self.edit(2, "hidden-threshold.dxf", lambda doc: doc.layers.get("THRESHOLD").off())
        self.rebind(2)
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 4)
        self.assertEqual({r["levelId"] for r in result["rooms"]}, {"L3", "L4"})
        self.assertEqual([r["status"] for r in result["openingBoundaryLayerSelections"]],
                         ["isolated-conflict"]*2 + ["candidate-pool"]*2)
        self.assertFalse(result["engineeringApproved"])


    def test_opening_room_association_native_and_revision(self):
        self.use_swing_blocks()
        first = self.run_plan()
        rows = first["openingRoomAssociations"]
        self.assertEqual(len(rows), 12)
        doors = [r for r in rows if r["kind"] == "door"]
        self.assertEqual(len(doors), 8)
        for door in doors:
            self.assertEqual(door["status"], "two-sided-candidate")
            self.assertAlmostEqual(door["finiteSourceLengthM"], 1)
            self.assertEqual({r["roomId"] for r in door["roomAssociations"]},
                             {door["levelId"]+"R0", door["levelId"]+"R1"})
            self.assertEqual({r["interiorSide"] for r in door["roomAssociations"]}, {-1, 1})
            self.assertTrue(all(r["completeFiniteSpan"] for r in door["roomAssociations"]))
            self.assertEqual(len(door["handlePath"]), 2)
        windows = [r for r in rows if r["kind"] == "window"]
        self.assertEqual(len(windows), 4)
        for window in windows:
            self.assertEqual(window["status"], "single-side-observed")
            self.assertEqual([r["roomId"] for r in window["roomAssociations"]],
                             [window["levelId"]+"R1"])
        self.assertTrue(all(not r["quantityEligible"] and not r["hostWallConfirmed"]
                            and not r["exteriorConfirmed"] for r in rows))
        column, label = self.edit_handles[1]
        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"
        self.edit(1, "opening-association-revised.dxf", mutate)
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        new = revised["openingRoomAssociations"]
        self.assertEqual([r for r in new if r["levelId"] != "L1"],
                         [r for r in rows if r["levelId"] != "L1"])
        self.assertEqual([r["status"] for r in new], [r["status"] for r in rows])
        self.assertNotEqual(new[0]["sourceSHA256"], rows[0]["sourceSHA256"])

    def test_opening_room_association_isolates_false_area(self):
        self.use_swing_blocks()
        _, label = self.edit_handles[1]
        self.edit(1, "opening-false-area.dxf", lambda doc:
                  setattr(doc.entitydb[label].dxf, "text", "Room 0 999m2"))
        self.rebind(1)
        result = self.run_plan()
        self.assertEqual(result["rooms"][0]["boundaryAreaM2"], 19)
        rows = result["openingRoomAssociations"]
        self.assertEqual(len(rows), 12)
        self.assertTrue(all(r["status"] == "isolated-conflict" and
                            "selected-floor-room-evidence-incomplete" in r["reasons"]
                            for r in rows if r["levelId"] == "L1"))
        self.assertEqual(len([r for r in rows if r["status"] == "two-sided-candidate"]), 6)
        self.assertFalse(result["quantityEligible"])


    def shared_native_file(self, copy_distinct):
        # Two declared levels using one real original DXF; only actual distinct
        # native handles may be independent source evidence. Level elevations
        # and projection origin are deliberately separate (local CAD frames).
        first, second = self.plan["floors"][:2]
        source = self.root / first["source"]
        old_selection = json.loads(json.dumps(first["selection"]))
        mapping = {}
        if copy_distinct:
            doc = ezdxf.readfile(source)
            m = doc.modelspace()
            roots = {e["handlePath"][0] for e in old_selection["entities"]}
            roots.update(r["labelPath"][0] for r in old_selection["rooms"])
            for handle in sorted(roots):
                entity = doc.entitydb[handle].copy()
                entity.translate(0, 0, 3.2)
                m.add_entity(entity)
                mapping[handle] = entity.dxf.handle
            doc.saveas(source)
            self.rebind(1)
        def path(p):
            return [mapping.get(p[0], p[0]), *p[1:]]
        for e in old_selection["entities"]:
            e["id"] = e["id"].replace("L1", "L2", 1)
            e["handlePath"] = path(e["handlePath"])
        for room in old_selection["rooms"]:
            for key in ("id", "labelId"):
                room[key] = room[key].replace("L1", "L2", 1)
            room["labelPath"] = path(room["labelPath"])
            room["sourceEntityIds"] = [v.replace("L1", "L2", 1) for v in room["sourceEntityIds"]]
        old_selection.update(levelId="L2", frameId="F2", elevationM=3.2)
        second["source"] = first["source"]
        second["selection"] = old_selection
        self.rebind(2)
        if not copy_distinct:
            plane_path = self.root / second["projection"]
            plane = json.loads(plane_path.read_text(encoding="utf-8"))
            plane["originMetres"] = [0, 0, 0]
            old_selection["projectionEvidenceSHA256"] = self.write_json(plane_path, plane)

    def test_native_cross_level_reused_handles_isolate_only_affected_levels(self):
        self.shared_native_file(False)
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 4)
        self.assertEqual(result["summary"]["isolated"], 4)
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]], [19, 20]*4)
        self.assertTrue(result["crossLevelSourceConflicts"])
        self.assertTrue(all(c["levelIds"] == ["L1", "L2"] for c in result["crossLevelSourceConflicts"]))
        self.assertTrue(any(c["nativeSegmentIndex"] is None for c in result["crossLevelSourceConflicts"]))
        for row in result["rooms"]:
            self.assertEqual(row["sourceEvidenceStatus"], "isolated-conflict" if
                             row["levelId"] in ("L1", "L2") else "reviewable-source-evidence")
        for row in result["openingRoomAssociations"]:
            self.assertEqual(row["status"] == "isolated-conflict", row["levelId"] in ("L1", "L2"))
        self.assertFalse(result["engineeringApproved"])

    def test_native_shared_file_distinct_handles_allowed(self):
        self.shared_native_file(True)
        result = self.run_plan()
        self.assertEqual(result["summary"]["reviewable"], 8)
        self.assertEqual(result["crossLevelSourceConflicts"], [])
        self.assertEqual([r["boundaryAreaM2"] for r in result["rooms"]], [19, 20]*4)
        self.assertEqual(result["excluded"], [])
        self.assertEqual(result["sourceReplayReceipts"][0]["sourceSHA256"],
                         result["sourceReplayReceipts"][1]["sourceSHA256"])
        self.assertFalse(result["quantityEligible"])



    def test_native_opening_wall_continuity_and_revision(self):
        self.use_swing_blocks()
        first = self.run_plan()
        rows = first["openingWallContinuity"]
        self.assertEqual(len(rows), 12)
        self.assertEqual({r["entityId"] for r in rows},
                         {r["entityId"] for r in first["openingRoomAssociations"]})
        for row in rows:
            self.assertEqual(row["status"], "two-ended-planar-wall-support")
            self.assertFalse(row["hostWallConfirmed"])
            self.assertFalse(row["engineeringApproved"])
            self.assertFalse(row["quantityEligible"])
            self.assertEqual(len(row["endpoints"]), 2)
            bindings = {b.get("entityId"): b for b in first["sourceBindings"]}
            for endpoint in row["endpoints"]:
                self.assertEqual(endpoint["status"], "unique-observed-continuation")
                self.assertEqual(len(endpoint["wallCandidates"]), 1)
                wall = endpoint["wallCandidates"][0]
                self.assertEqual(bindings[wall["entityId"]]["kind"], "wall")
                self.assertEqual(wall["handlePath"], bindings[wall["entityId"]]["handlePath"])
                self.assertIn(endpoint["pointM"], wall["segmentM"])
                self.assertEqual(len(wall["roomIds"]),
                                 2 if bindings[row["entityId"]]["kind"] == "door" else 1)
        column, label = self.edit_handles[1]
        def mutate(doc):
            doc.entitydb[column].set_points([(1, 1), (2.5, 1), (2.5, 2), (1, 2)], format="xy")
            doc.entitydb[label].dxf.text = "Room 0 18.5m2"
        self.edit(1, "wall-support-revised.dxf", mutate)
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(sum(r["boundaryAreaM2"] for r in revised["rooms"]), 155.5)
        new = revised["openingWallContinuity"]
        self.assertEqual([r for r in new if r["levelId"] != "L1"],
                         [r for r in rows if r["levelId"] != "L1"])
        self.assertEqual([r["status"] for r in new], [r["status"] for r in rows])
        self.assertNotEqual(new[0]["sourceSHA256"], rows[0]["sourceSHA256"])

    def test_native_adjacent_openings_do_not_invent_wall_pier(self):
        first = self.run_plan()
        selection = self.plan["floors"][0]["selection"]
        # Real finite shared-wall pier from y=1.5 to y=2 is converted into
        # another explicitly selected opening. All room boundaries stay closed.
        pier = selection["entities"][6]
        self.assertEqual(pier["kind"], "wall")
        self.edit(1, "adjacent-openings.dxf", lambda doc:
                  setattr(doc.entitydb[pier["handlePath"][0]].dxf, "layer", "DOORS"))
        pier["kind"] = "door"
        self.rebind(1)
        revised = self.run_plan()
        self.assertEqual(revised["summary"]["reviewable"], 8)
        self.assertEqual([r["boundaryAreaM2"] for r in revised["rooms"]], [19, 20]*4)
        rows = revised["openingWallContinuity"]
        self.assertEqual(len(rows), 13)
        affected = [r for r in rows if r["levelId"] == "L1" and
                    r["status"] == "unresolved-wall-support"]
        self.assertEqual(len(affected), 3)
        self.assertTrue(all(any(e["status"] == "missing-wall-continuation"
                                for e in r["endpoints"]) for r in affected))
        self.assertTrue(all(not r["hostWallConfirmed"] and not r["quantityEligible"]
                            for r in rows))
        self.assertEqual([r for r in rows if r["levelId"] != "L1"],
                         [r for r in first["openingWallContinuity"] if r["levelId"] != "L1"])


if __name__ == "__main__":
    unittest.main()
