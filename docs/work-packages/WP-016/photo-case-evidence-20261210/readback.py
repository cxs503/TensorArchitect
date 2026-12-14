"""Read the independent browser replay using ZIP, Pillow, PyMuPDF and ezdxf."""
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import fitz
from PIL import Image

directory = Path(sys.argv[1])
digest = lambda data: hashlib.sha256(data).hexdigest()
read = lambda name: (directory / name).read_bytes()
browser = json.loads(read("browser.json"))
assert browser["synthetic"] and not browser["engineeringApproved"]
packet = read("sender.zip")
assert packet == read("received.zip") and digest(packet) == browser["archiveSHA256"]
with ZipFile(io.BytesIO(packet)) as archive:
    assert archive.testzip() is None
    manifest = json.loads(archive.read("manifest.json"))
    raw = archive.read("photo-drawings.json")
    workspace = json.loads(raw)
    assert len(raw) == manifest["workspace"]["bytes"] and digest(raw) == manifest["workspace"]["sha256"]
    assert workspace == json.loads(read("sender.json")) == json.loads(read("received.json"))
    assert manifest["caseId"] == browser["sourceCase"] == workspace["project"]["id"]
    assert manifest["engineeringApproved"] is False and manifest["constructionReady"] is False
    images = {}
    for item in manifest["originals"]:
        data = archive.read(item["path"])
        assert len(data) == item["bytes"] and digest(data) == item["sha256"]
        with Image.open(io.BytesIO(data)) as im:
            im.load()
            assert im.format == "PNG" and im.size == (448, 240)
        images[digest(data)] = len(data)
    assert len(images) == 2 and browser["excludedSHA256"] not in images
    assert sorted(archive.namelist()) == sorted(["manifest.json", "photo-drawings.json"] + [o["path"] for o in manifest["originals"]])
    states = [(None, workspace)] + [(r["id"], r) for r in workspace["revisions"]]
    expected_refs = [(rid, state["drawingSettings"]["revision"], e["id"], e["fileName"], e["sha256"], "included")
                     for rid, state in states for e in state["project"]["evidence"]]
    assert all(name == "same.png" and sha in images for _, _, _, name, sha, _ in expected_refs)
    assert expected_refs == [tuple(r[key] for key in ("revisionId", "drawingRevision", "evidenceId", "fileName", "sha256", "status"))
                             for r in manifest["references"]]
drawings = []
for record, expected in zip(workspace["revisions"], [(4200, 1500), (4480, 1600)], strict=True):
    label = record["drawingSettings"]["revision"]
    rise, width = expected
    assert all(p["status"] == "assumed" for p in record["project"]["parameters"].values())
    assert not record["project"]["review"]["engineeringApproved"]
    pdf = fitz.open(directory / (label + ".pdf"))
    assert len(pdf) == 6
    sheet_ids = ["A-001", "A-101", "A-201", "A-301", "A-501", "A-502"]
    for page, sheet in zip(pdf, sheet_ids, strict=True):
        mm = [v * 25.4 / 72 for v in (page.rect.width, page.rect.height)]
        assert abs(mm[0] - 420) < 0.5 and abs(mm[1] - 297) < 0.5
        text = page.get_text()
        assert f"{sheet} / {label}" in text and "实测记录 0 / 18" in text and "初稿未签发" in text
    assert f"{rise} mm" in pdf[0].get_text() and f"{width} mm" in pdf[0].get_text()
    assert f"{width}*" in pdf[1].get_text() and f"{rise}*" in pdf[3].get_text()
    fingerprint = re.search(r"geometry-v1-[a-f0-9]+", pdf[0].get_text())[0]
    pdf.close()
    drawing = ezdxf.readfile(directory / (label + ".dxf"))
    assert drawing.header["$INSUNITS"] == 4
    model = drawing.modelspace()
    titles = {}
    for e in model.query("TEXT"):
        title = re.fullmatch(r"TA-STAIR-01 / (A-\d+) / " + label, e.dxf.text)
        if title:
            titles[title[1]] = e.dxf.insert.x
    assert list(titles) == sheet_ids
    dims = {}
    for sheet, following in [("A-101", "A-201"), ("A-201", "A-301"), ("A-301", "A-501")]:
        dims[sheet] = Counter()
        for e in model.query('LINE[layer=="DIMENSIONS"]'):
            start, end = e.dxf.start, e.dxf.end
            if titles[sheet] <= min(start.x, end.x) <= max(start.x, end.x) < titles[following]:
                direction = "vertical" if math.isclose(start.x, end.x) else "horizontal" if math.isclose(start.y, end.y) else "other"
                dims[sheet][direction, round((end - start).magnitude, 4)] += 1
    assert dims["A-101"]["horizontal", width] == 2
    for sheet in ["A-201", "A-301"]:
        assert dims[sheet]["vertical", rise] == 1 and dims[sheet]["vertical", rise / 2] == 2
    drawings.append({"revision": label, "sheets": sheet_ids, "pdfPages": 6, "a3ToleranceMm": 0.5,
                     "geometryFingerprint": fingerprint, "DXFFlightWidthMm": width, "DXFTotalRiseMm": rise,
                     "DXFLandingRiseMm": rise / 2, "measuredParameters": 0, "sourcePhotoSHA256":record["project"]["evidence"][0]["sha256"]})
assert drawings[0]["geometryFingerprint"] != drawings[1]["geometryFingerprint"]
assert drawings[0]["sourcePhotoSHA256"] != drawings[1]["sourcePhotoSHA256"]
result = {"synthetic": True, "engineeringApproved": False, "packetSHA256": digest(packet), "members": 4,
          "originals": images, "checkedReferences": len(expected_refs), "identicalReexport": True, "drawings": drawings}
(directory / "readback.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
print("Verified", len(drawings), "DXFs, 12 A3 drawing pages, 2 original images and", len(expected_refs), "references")
