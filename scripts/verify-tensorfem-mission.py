#!/usr/bin/env python3
"""Real TensorFEM vs closed-form beam and independent existing JS checks."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("tensorarchitect_tensorfem_executor", ROOT / "scripts/tensorfem-mission-executor.py")
executor = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = executor
spec.loader.exec_module(executor)


def value_at(value, path):
    for key in path.split("."):
        value = value[int(key)] if isinstance(value, list) else value[key]
    return value


def check_close(actual, expected, label):
    error = abs(actual - expected)
    tolerance = 1e-8 * max(1, abs(expected))
    if not math.isfinite(actual) or error > tolerance:
        raise AssertionError(f"{label}: {actual} != {expected}; error={error}, tolerance={tolerance}")
    return {"actual": actual, "expected": expected, "absoluteError": error, "tolerance": tolerance, "passed": True}


def run(tensorfem_root):
    payload = json.loads(subprocess.run(["node", str(ROOT / "scripts/tensorfem-mission-fixtures.mjs")], check=True, capture_output=True, text=True, timeout=30).stdout)
    report = {"format": "tensorarchitect-tensorfem-verification", "schemaVersion": 1,
              "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
              "repository": executor.TENSORFEM_REPOSITORY, "repositoryRevision": executor.TENSORFEM_REVISION,
              "adapterVersion": executor.ADAPTER_VERSION, "engineeringApproved": False,
              "scope": "Actual public TensorFEM FrameModel / solve_frame_static, float64 CPU; explicit numerical fixtures only. Courtyard analysis remains blocked without a model, materials, supports and loads.",
              "positive": [], "blocked": [], "failed": []}
    for fixture in payload["fixtures"]:
        result = executor.execute_job(fixture["job"], tensorfem_root, fixture.get("project"), fixture.get("expectedSourceHash"))
        if result["status"] != "solved" or not result["execution"]["executed"] or not result["converged"]:
            raise AssertionError(fixture["id"]+": "+json.dumps(result, ensure_ascii=False))
        assert result["inputHash"] == fixture["job"]["inputHash"]
        assert result["sourceRevision"] == fixture["job"]["sourceRevision"]
        assert result["objectMap"] == fixture["job"]["objectMap"]
        assert result["execution"]["repositoryRevision"] == executor.TENSORFEM_REVISION
        assert result["engineeringApproved"] is False
        analytical = [{"path": c["path"], "formula": c["formula"], **check_close(value_at(result, c["path"]), c["expected"], fixture["id"]+" "+c["path"])} for c in fixture["analytical"]]
        reference = fixture["referenceJS"]
        errors = {"nodeDisplacement": 0., "nodeRotation": 0., "reaction": 0., "memberEndForce": 0., "strainEnergy": 0.}
        for actual, expected in zip(result["nodes"], reference["nodes"]):
            assert actual["id"] == expected["id"]
            for key in ("ux", "uy", "rotation"):
                c = check_close(actual[key], expected[key], fixture["id"]+" JS node "+key)
                category = "nodeRotation" if key == "rotation" else "nodeDisplacement"
                errors[category] = max(errors[category], c["absoluteError"])
            for a, e in zip(actual["reactions"], expected["reactions"]):
                errors["reaction"] = max(errors["reaction"], check_close(a, e, fixture["id"]+" JS reaction")["absoluteError"])
        for actual, expected in zip(result["members"], reference["members"]):
            assert actual["id"] == expected["id"]
            for a, e in zip(actual["localEndForces"], expected["localEndForces"]):
                errors["memberEndForce"] = max(errors["memberEndForce"], check_close(a, e, fixture["id"]+" JS local member force")["absoluteError"])
        errors["strainEnergy"] = check_close(result["strainEnergy"], reference["strainEnergy"], fixture["id"]+" JS energy")["absoluteError"]
        assert result["residuals"]["relativeFreeDof"] <= 1e-7
        assert result["residuals"]["relativeGlobalEquilibrium"] <= 1e-7
        report["positive"].append({"id": fixture["id"], "status": "passed", "analysisJob": fixture["job"], "analytical": analytical,
                                  "jsCrossCheck": {"passed": True, "maxAbsoluteErrors": errors, "toleranceRule": "1e-8 * max(1, abs(reference))"},
                                  "result": result})
    for fixture in payload["blocked"]:
        result = executor.execute_job(fixture["job"], tensorfem_root, fixture.get("project"), fixture.get("expectedSourceHash"))
        if result["status"] != "blocked" or result.get("code") != fixture["expectedCode"] or result["execution"]["executed"]:
            raise AssertionError(fixture["id"]+": "+json.dumps(result, ensure_ascii=False))
        report["blocked"].append({"id": fixture["id"], "status": "passed", "expectedCode": fixture["expectedCode"], "actualCode": result["code"], "reason": result["reason"], "executed": False})
    for fixture in payload["failed"]:
        result = executor.execute_job(fixture["job"], tensorfem_root, fixture.get("project"))
        if result["status"] != "failed" or not result["execution"]["executed"] or result["converged"]:
            raise AssertionError(fixture["id"]+": "+json.dumps(result, ensure_ascii=False))
        report["failed"].append({"id": fixture["id"], "status": "passed", "analysisJob": fixture["job"], "result": result})
    report["summary"] = {"passed": len(report["positive"])+len(report["blocked"])+len(report["failed"]),
                         "numericalFixtures": len(report["positive"]), "blockedInputGuards": len(report["blocked"]),
                         "actualSolverFailuresDetected": len(report["failed"]), "status": "passed",
                         "maximumFreeDofResidual": max(v["result"]["residuals"]["relativeFreeDof"] for v in report["positive"]),
                         "maximumEquilibriumResidual": max(v["result"]["residuals"]["relativeGlobalEquilibrium"] for v in report["positive"])}
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tensorfem-root", required=True)
    parser.add_argument("--output", default=str(ROOT / "docs/mission-tensorfem-validation.json"))
    args = parser.parse_args()
    report = run(args.tensorfem_root)
    Path(args.output).write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf8")
    print(json.dumps(report["summary"], ensure_ascii=False))
