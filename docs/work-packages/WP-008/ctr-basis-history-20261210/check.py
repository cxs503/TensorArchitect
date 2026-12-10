"""Read both archived REScheck wall rows and compare each with the calculation reviewed for that revision."""
import hashlib
import json
import math
import re
import subprocess
import sys
from zipfile import ZipFile

def check(archive):
    with ZipFile(archive) as z:
        dossier = json.loads(z.read("project-dossier.json"))
        originals = {r["documentId"]: r for r in json.loads(z.read("source-files.json"))}
        calculations = {r["id"]: r for r in json.loads(z.read("calculation-records.json"))}
        standard, = [r for r in dossier["standards"] if r["code"] == "EXT WALL - FIBER CEMENT - SMALL"]
        change, = standard["history"]
        reviews = [r for r in dossier["reviews"] if r.get("calculationRef") and r["taskId"] == "energy.analysis"]
        assert len(reviews) == 2 and change["reviewIds"] == [reviews[0]["id"]]
        rows = []
        for basis, review in zip([change["basis"], standard], reviews, strict=True):
            doc_id, = basis["documentIds"]
            doc = originals[doc_id]
            pdf = z.read(doc["path"])
            assert hashlib.sha256(pdf).hexdigest() == doc["sha256"] == review["pdfCitation"]["sha256"]
            assert review["pdfCitation"]["documentId"] == doc_id and review["pdfCitation"]["page"] == 2
            page = subprocess.run(["pdftotext", "-f", "2", "-l", "2", "-layout", "-", "-"],
                                  input=pdf, capture_output=True, check=True).stdout.decode()
            line, = [line for line in page.splitlines() if basis["code"] in line]
            assert review["pdfCitation"]["quote"] in line
            match = re.search(r'5,618\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s*$', line)
            cavity, continuous, u_ip, ua = map(float, match.groups())
            watts = 5618 * u_ip * 1055.05585262 * 1.8 / 3600
            result = calculations[review["calculationRef"]["id"]]
            assert result["projectId"] == dossier["id"] and result["sourceRevision"] == review["sourceRevision"]
            assert result["example"] is False and review["outcome"] == "needs-information"
            assert math.isclose(result["report"]["results"]["envelopeSensibleW"], watts, rel_tol=1e-11)
            assert doc["sha256"] in result["report"]["input"]["basis"]["source"]
            rows.append(dict(edition=basis["edition"], sourceRevision=review["sourceRevision"], original=doc["originalName"],
                             cavityR=cavity, continuousR=continuous, uImperial=u_ip, printedUA=ua, wattsAtOneKelvin=watts))
        assert [r["sourceRevision"] for r in rows] == [change["throughRevision"], change["throughRevision"]+1]
        assert rows[-1]["sourceRevision"] == dossier["sourceRevision"]
        return {"projectId": dossier["id"], "rows": rows, "professionalAcceptanceRecorded": False}

if __name__ == "__main__":
    print(json.dumps(check(sys.argv[1]), ensure_ascii=False, indent=2))
