#!/usr/bin/env python3
"""GET and hash all 192 public assets from one immutable TensorArchitect commit.

No request is made until main() runs with an explicit --asset-revision. Requests
use GET, stream the complete body, reject redirects, and check bytes plus SHA-256.
This verifies remote delivery only; it does not rerun Blender or certify a design.
"""
from __future__ import annotations

import argparse
import concurrent.futures
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request


REPOSITORY = "cxs503/TensorArchitect"
KEYS = {"blend", "mesh", "exterior", "opposite", "exteriorPng", "oppositePng", "manifest", "validation"}
MAX_BYTES = 64 * 1024 * 1024


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def inventory(catalogue_path: Path, revision: str):
    raw = catalogue_path.read_bytes()
    catalogue = json.loads(raw)
    if catalogue.get("format") != "tensorarchitect-world-catalogue":
        raise ValueError("Wrong catalogue format")
    if catalogue.get("assetRevision") != revision:
        raise ValueError("Catalogue assetRevision must equal the explicit immutable commit")
    models = catalogue.get("models", [])
    if len(models) != 24 or len({m.get("id") for m in models}) != 24:
        raise ValueError("Expected 24 distinct cases")
    files = []
    for model in models:
        case_id = model.get("id", "")
        if not re.fullmatch(r"[a-z0-9-]+", case_id):
            raise ValueError("Invalid case ID")
        if model.get("status") != "verified-rendered" or set(model.get("files", {})) != KEYS:
            raise ValueError("Incomplete case record: " + case_id)
        for kind, record in model["files"].items():
            filename = record.get("filename", "")
            size = record.get("bytes")
            sha256 = record.get("sha256", "")
            if not re.fullmatch(r"[a-z0-9.-]+", filename) or filename in {".", ".."}:
                raise ValueError("Invalid asset filename")
            if type(size) is not int or not 0 < size <= MAX_BYTES:
                raise ValueError("Invalid asset length")
            if not re.fullmatch(r"[a-f0-9]{64}", sha256):
                raise ValueError("Invalid asset SHA-256")
            relative = f"examples/world-buildings/{case_id}/{filename}"
            files.append({"caseId": case_id, "kind": kind, "path": relative,
                          "url": f"https://raw.githubusercontent.com/{REPOSITORY}/{revision}/{relative}",
                          "expectedBytes": size, "expectedSHA256": sha256})
    if len(files) != 192 or len({f["path"] for f in files}) != 192:
        raise ValueError("Expected 192 unique asset paths")
    return files, hashlib.sha256(raw).hexdigest()


def check_asset(record, timeout):
    started = time.monotonic()
    result = dict(record, method="GET", startedAt=utc_now(), passed=False)
    request = urllib.request.Request(record["url"], method="GET", headers={
        "User-Agent": "TensorArchitect-asset-delivery-verifier/1.0",
        "Accept-Encoding": "identity", "Cache-Control": "no-cache",
    })
    # Construct an opener per worker; no cookies, credentials or custom auth.
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            result["httpStatus"] = response.status
            result["resolvedURL"] = response.geturl()
            if response.status != 200 or response.geturl() != record["url"]:
                raise ValueError("Unexpected status or redirect")
            length_header = response.headers.get("Content-Length")
            result["contentLengthHeader"] = length_header
            result["contentType"] = response.headers.get("Content-Type")
            if length_header is not None and int(length_header) != record["expectedBytes"]:
                raise ValueError("Content-Length mismatch")
            count = 0
            digest = hashlib.sha256()
            while True:
                chunk = response.read(min(512 * 1024, record["expectedBytes"] - count + 1))
                if not chunk:
                    break
                count += len(chunk)
                if count > record["expectedBytes"]:
                    raise ValueError("Response exceeds expected length")
                digest.update(chunk)
            result["actualBytes"] = count
            result["actualSHA256"] = digest.hexdigest()
            if count != record["expectedBytes"]:
                raise ValueError("Truncated response")
            if digest.hexdigest() != record["expectedSHA256"]:
                raise ValueError("SHA-256 mismatch")
            result["passed"] = True
    except urllib.error.HTTPError as error:
        result["httpStatus"] = error.code
        result["error"] = f"HTTP {error.code}"
    except Exception as error:
        result["error"] = f"{type(error).__name__}: {error}"
    result["elapsedSeconds"] = round(time.monotonic() - started, 3)
    return result


def write_report(path, report):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    temp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asset-revision", required=True)
    parser.add_argument("--catalogue", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--timeout", type=float, default=45)
    parser.add_argument("--list-only", action="store_true", help="Validate inventory without any network requests")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.asset_revision):
        parser.error("--asset-revision must be a full 40-character lowercase commit SHA")
    if not 1 <= args.workers <= 6 or not 1 <= args.timeout <= 120:
        parser.error("workers must be 1–6 and timeout must be 1–120 seconds")
    files, catalogue_sha = inventory(args.catalogue, args.asset_revision)
    report = {"format": "tensorarchitect-world-remote-asset-validation", "schemaVersion": 1,
              "repository": REPOSITORY, "assetRevision": args.asset_revision,
              "catalogueSHA256": catalogue_sha, "script": "scripts/verify-world-assets-get.py",
              "scriptSHA256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
              "execution": "complete-HTTP-GET-and-SHA256",
              "status": "not-executed" if args.list_only else "running", "startedAt": utc_now(),
              "expectedFiles": 192, "expectedCases": 24,
              "expectedBytes": sum(f["expectedBytes"] for f in files),
              "checks": [], "engineeringApproved": False,
              "scope": "Verifies immutable remote asset availability, complete bytes and SHA-256; no Blender rerender or engineering approval."}
    if args.list_only:
        report["execution"] = "inventory-only-no-network"
        report["inventory"] = files
        write_report(args.output, report)
        print(json.dumps({"status": report["status"], "files": 192, "networkRequests": 0}))
        return 0
    write_report(args.output, report)
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(check_asset, file, args.timeout): file for file in files}
        for future in concurrent.futures.as_completed(futures):
            result = future.result()
            report["checks"].append(result)
            if len(report["checks"]) % 8 == 0 or not result["passed"]:
                write_report(args.output, report)
                print(json.dumps({"completed": len(report["checks"]), "expected": 192,
                                  "failed": sum(not c["passed"] for c in report["checks"])}), flush=True)
    report["checks"].sort(key=lambda c: c["path"])
    passed = sum(c["passed"] for c in report["checks"])
    report.update(status="passed" if passed == 192 else "failed", passedFiles=passed,
                  failedFiles=192-passed, completedAt=utc_now())
    write_report(args.output, report)
    print(json.dumps({"status": report["status"], "passed": passed, "failed": 192-passed,
                      "report": str(args.output)}), flush=True)
    return 0 if passed == 192 else 1


if __name__ == "__main__":
    sys.exit(main())
