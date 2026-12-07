#!/usr/bin/env python3
"""Run a pinned, external TensorFEM public frame solver on a validated BIM job.

No finite element solver algorithm is copied into this adapter. Node validates
the canonical project schema/hash; TensorFEM FrameModel/solve_frame_static owns
assembly and solution. The remaining code translates units, records provenance,
and independently sums force/moment equilibrium from actual loads and reactions.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import importlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time
import tomllib
from typing import Any

TENSORFEM_REVISION = "48327da03a6a759b896569e20b2a1319424f401d"
TENSORFEM_REPOSITORY = "https://github.com/cxs503/TensorFEM.git"
ADAPTER_VERSION = "1.0.0"
RESIDUAL_TOLERANCE = 1e-7
MAX_JSON_BYTES = 4 * 1024 * 1024
SCRIPT_ROOT = Path(__file__).resolve().parent


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _git(root: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(root), *args], check=True, capture_output=True, text=True, timeout=20
    ).stdout.strip()


def _engine(root: Path) -> tuple[Any, Any, Any, dict[str, Any]]:
    root = root.resolve()
    revision = _git(root, "rev-parse", "HEAD")
    if revision != TENSORFEM_REVISION:
        raise ValueError(f"TensorFEM revision mismatch: expected {TENSORFEM_REVISION}, got {revision}")
    if _git(root, "status", "--porcelain", "--untracked-files=normal", "--", "src/tensorfem", "pyproject.toml"):
        raise ValueError("TensorFEM source or package metadata differs from the pinned checkout")
    source = root / "src" / "tensorfem" / "frame2d.py"
    expected = subprocess.run(
        ["git", "-C", str(root), "show", f"{revision}:src/tensorfem/frame2d.py"],
        check=True, capture_output=True, timeout=20,
    ).stdout
    source_bytes = source.read_bytes()
    if source_bytes != expected:
        raise ValueError("The loaded TensorFEM frame2d.py differs from the pinned Git object")
    metadata = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf8"))
    src = str(root / "src")
    if src not in sys.path:
        sys.path.insert(0, src)
    import torch
    module = importlib.import_module("tensorfem.frame2d")
    if Path(module.__file__).resolve() != source:
        raise ValueError("A different installed TensorFEM module shadows the pinned source")
    torch.set_num_threads(1)
    return torch, module.FrameModel, module.solve_frame_static, {
        "provider": "TensorFEM", "engine": "TensorFEM", "version": metadata["project"]["version"],
        "repository": TENSORFEM_REPOSITORY, "repositoryRevision": revision,
        "sourceModule": "tensorfem.frame2d", "sourceModuleSha256": hashlib.sha256(source_bytes).hexdigest(),
        "torchVersion": str(torch.__version__), "dtype": "float64", "device": "cpu",
        "adapterVersion": ADAPTER_VERSION,
    }


def _validate(job: dict[str, Any], project: dict[str, Any] | None, expected_source_hash: str | None) -> dict[str, Any]:
    request = json.dumps({"job": job, "project": project, "expectedSourceHash": expected_source_hash}, ensure_ascii=False, allow_nan=False)
    if len(request.encode("utf8")) > MAX_JSON_BYTES:
        return {"ok": False, "code": "input-too-large", "reason": "Request exceeds the 4 MiB validation bound."}
    process = subprocess.run(
        [os.environ.get("TENSORARCHITECT_NODE", "node"), str(SCRIPT_ROOT / "tensorfem-mission-validate.mjs")],
        input=request, text=True, capture_output=True, timeout=30,
    )
    if process.returncode not in (0, 2):
        raise RuntimeError("Canonical request validator did not complete: " + process.stderr[-1500:])
    return json.loads(process.stdout)


def execute_job(job: dict[str, Any], tensorfem_root: str | Path,
                project: dict[str, Any] | None = None,
                expected_source_hash: str | None = None) -> dict[str, Any]:
    """Return explicit solved/failed/blocked evidence; never silently fall back."""
    started_at, started = _now(), time.perf_counter()
    result: dict[str, Any] = {
        "format": "tensorarchitect-analysis-result", "schemaVersion": 1, "solver": "TensorFEM",
        "capability": "linear-elastic-frame-2d", "status": "blocked", "converged": False,
        "engineeringApproved": False, "projectId": job.get("projectId"),
        "sourceRevision": job.get("sourceRevision"), "inputHash": job.get("inputHash"),
        "sourceHash": None, "objectMap": job.get("objectMap", []),
        "requestedOutputs": job.get("requestedOutputs", []),
        "units": {"length": "m", "force": "N", "moment": "N·m", "stress": "Pa", "rotation": "rad", "strainEnergy": "J"},
        "scope": "2D prismatic linear-elastic Euler–Bernoulli frame; rigid joints; zero prescribed displacement; local transverse uniform loads. No shear deformation, second-order, buckling, plasticity, reinforcement or statutory approval.",
        "execution": {"executed": False, "engine": "TensorFEM", "provider": "TensorFEM", "startedAt": started_at,
                      "sourceRevision": job.get("sourceRevision"), "sourceHash": None},
        "diagnostics": [],
    }
    try:
        validation = _validate(job, project, expected_source_hash)
        if not validation["ok"]:
            result.update(code=validation.get("code", "invalid-input"), reason=validation["reason"])
            return result
        job, model = validation["job"], validation["job"]["analysis"]
        result.update(sourceHash=validation["sourceHash"], inputHash=validation["inputHash"],
                      analysisSha256=validation["analysisSha256"], modelAssociation=validation["association"],
                      plane=model["plane"], assumptions=model["assumptions"])
        result["execution"].update(sourceHash=result["sourceHash"], inputHash=result["inputHash"])
        torch, FrameModel, solve_frame_static, provenance = _engine(Path(tensorfem_root))
        result["execution"].update(provenance)
        nodes, members = model["nodes"], model["members"]
        index = {node["id"]: i for i, node in enumerate(nodes)}
        materials = {item["id"]: item for item in model["materials"]}
        sections = {item["id"]: item for item in model["sections"]}
        forces = [0.0] * (3 * len(nodes))
        for load in model["loads"]:
            i = index[load["nodeId"]] * 3
            for j, key in enumerate(("fx", "fy", "moment")):
                forces[i + j] += load[key]
        fixed = [3 * i + j for i, node in enumerate(nodes) for j, restrained in enumerate(node["restraints"]) if restrained]
        fixed_set = set(fixed)
        free = [i for i in range(len(forces)) if i not in fixed_set]
        f64 = lambda values: torch.tensor(values, dtype=torch.float64, device="cpu")
        tensor_model = FrameModel(
            nodes=f64([[node["x"], node["y"]] for node in nodes]),
            elements=torch.tensor([[index[m["from"]], index[m["to"]]] for m in members], dtype=torch.int64),
            young_modulus=f64([materials[m["materialId"]]["E"] for m in members]),
            area=f64([sections[m["sectionId"]]["A"] for m in members]),
            inertia=f64([sections[m["sectionId"]]["I"] for m in members]),
            forces=f64(forces), fixed_dofs=torch.tensor(fixed, dtype=torch.int64),
            distributed_load_y=f64([m["uniformLoad"][1] for m in members]),
        )
        result["execution"].update(executed=True, solveStartedAt=_now())
        solved = solve_frame_static(tensor_model)
        result["execution"]["solveCompletedAt"] = _now()
        arrays = [solved.displacement, solved.reaction, solved.element_end_forces_local, solved.strain_energy]
        if not all(bool(torch.isfinite(value).all()) for value in arrays):
            raise ArithmeticError("TensorFEM returned a non-finite displacement, reaction, member force or energy")
        displacement, reaction, member_forces = (value.detach().cpu().tolist() for value in arrays[:3])
        output_nodes = [{"id": node["id"], "name": node["name"], "x": node["x"], "y": node["y"],
                         "ux": displacement[3*i], "uy": displacement[3*i+1], "rotation": displacement[3*i+2],
                         "restraints": node["restraints"],
                         "reactions": [reaction[3*i+j] if node["restraints"][j] else 0.0 for j in range(3)]}
                        for i, node in enumerate(nodes)]
        output_members, nodal_ratio = [], 0.0
        equilibrium = {"fx": 0.0, "fy": 0.0, "moment": 0.0}
        force_scale, moment_scale = max(1.0, *(abs(v) for i, v in enumerate(forces) if i % 3 != 2)), max(1.0, *(abs(forces[i]) for i in range(2, len(forces), 3)))
        for node, output, i in zip(nodes, output_nodes, range(len(nodes))):
            fx, fy, moment = (forces[3*i+j] + output["reactions"][j] for j in range(3))
            equilibrium["fx"] += fx; equilibrium["fy"] += fy
            equilibrium["moment"] += moment + node["x"]*fy - node["y"]*fx
        for member, end_forces in zip(members, member_forces):
            a, b = nodes[index[member["from"]]], nodes[index[member["to"]]]
            dx, dy = b["x"]-a["x"], b["y"]-a["y"]
            length = math.hypot(dx, dy); qy = member["uniformLoad"][1]
            # Sum the physical resultant at the member midpoint. This is an
            # independent equilibrium check, not a duplicate stiffness solver.
            fx, fy = -dy/length*qy*length, dx/length*qy*length
            equilibrium["fx"] += fx; equilibrium["fy"] += fy
            equilibrium["moment"] += (a["x"]+b["x"])/2*fy - (a["y"]+b["y"])/2*fx
            force_scale = max(force_scale, abs(qy*length), *(abs(v) for i, v in enumerate(end_forces) if i not in (2, 5)))
            moment_scale = max(moment_scale, abs(qy*length*length), abs(end_forces[2]), abs(end_forces[5]))
            for node in (a, b):
                k = index[node["id"]] * 3; nodal_ratio = max(nodal_ratio, math.hypot(displacement[k], displacement[k+1])/length)
            output_members.append({"id": member["id"], "name": member["name"], "objectId": member["objectId"], "from": member["from"], "to": member["to"], "length": length, "localEndForces": end_forces, "uniformLoad": member["uniformLoad"]})
        free_force = max((abs(reaction[i]) for i in free if i % 3 != 2), default=0.0)
        free_moment = max((abs(reaction[i]) for i in free if i % 3 == 2), default=0.0)
        relative_free = max(free_force/force_scale, free_moment/moment_scale)
        relative_equilibrium = max(abs(equilibrium["fx"])/force_scale, abs(equilibrium["fy"])/force_scale, abs(equilibrium["moment"])/moment_scale)
        converged = relative_free <= RESIDUAL_TOLERANCE and relative_equilibrium <= RESIDUAL_TOLERANCE
        if nodal_ratio > .02:
            result["diagnostics"].append("Nodal displacement exceeds 2% of a connected member length; small-displacement assumptions need review. Interior deflection extrema are not evaluated by this adapter.")
        if not converged:
            result["diagnostics"].append("Actual free-DOF residual or global equilibrium exceeds the fixed adapter tolerance.")
        result.update(status="failed" if not converged else "requires-review" if result["diagnostics"] else "solved", converged=converged,
                      nodes=output_nodes, members=output_members, strainEnergy=float(solved.strain_energy),
                      maxNodalDisplacement=max(math.hypot(node["ux"], node["uy"]) for node in output_nodes),
                      dofs={"total": len(forces), "free": len(free), "restrained": len(fixed)},
                      residuals={"relativeFreeDof": relative_free, "absoluteFreeForce": free_force, "absoluteFreeMoment": free_moment,
                                 "globalEquilibrium": equilibrium, "relativeGlobalEquilibrium": relative_equilibrium,
                                 "forceScaleN": force_scale, "momentScaleNm": moment_scale, "tolerance": RESIDUAL_TOLERANCE})
        return result
    except Exception as error:
        result.update(status="failed" if result["execution"]["executed"] else "blocked",
                      code="solver-failed" if result["execution"]["executed"] else "executor-unavailable", reason=str(error))
        return result
    finally:
        result["execution"].update(completedAt=_now(), elapsedMs=round((time.perf_counter()-started)*1000, 3), status=result["status"])


def _read_json(path: str) -> dict[str, Any]:
    source = sys.stdin.read(MAX_JSON_BYTES+1) if path == "-" else Path(path).read_text(encoding="utf8")
    if len(source.encode("utf8")) > MAX_JSON_BYTES:
        raise ValueError("JSON input exceeds 4 MiB")
    value = json.loads(source)
    if not isinstance(value, dict):
        raise ValueError("JSON input must be an object")
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tensorfem-root", required=True, help="Clean checkout at the pinned TensorFEM revision")
    parser.add_argument("--job", default="-", help="createTensorSolverJob JSON, or - for stdin")
    parser.add_argument("--project", help="Current canonical BIM project; required for associated analysis")
    parser.add_argument("--expected-source-hash", help="Expected SHA-256 of serializeBuildingProject(project)")
    parser.add_argument("--output", default="-", help="Result JSON, or - for stdout")
    args = parser.parse_args()
    try:
        job = _read_json(args.job)
        project = _read_json(args.project) if args.project else None
        result = execute_job(job, args.tensorfem_root, project, args.expected_source_hash)
    except Exception as error:
        result = {"format": "tensorarchitect-analysis-result", "schemaVersion": 1, "status": "blocked", "reason": str(error), "engineeringApproved": False, "execution": {"executed": False}}
    content = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if args.output == "-":
        sys.stdout.write(content)
    else:
        Path(args.output).write_text(content, encoding="utf8")
    return 0 if result["status"] in ("solved", "requires-review") else 2


if __name__ == "__main__":
    raise SystemExit(main())
