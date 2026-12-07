#!/usr/bin/env python3
"""Optional independent replay of the 500 seeded BIM SAT audit cases.

Run from any directory:
    python scripts/validate-bim-geometry-independent.py

Requires Node and optional Python packages numpy, scipy and shapely. These are
not new mandatory CI dependencies. Exact engine versions, script/source hashes,
seed, case-data hash and results are written to the report. The audit compares
350 rotated boxes with GEOS polygon intersections through Shapely, and 150
arbitrarily oriented rectangular sweeps with Qhull + HiGHS convex feasibility.
It does not certify analytic circular clashes, clearance distances or a whole
building. Those separately declared faceted semantics have dedicated JS tests.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parent.parent
SEED = 693821
NODE_GENERATOR = r"""
import {elementGeometry,geometryClashes} from './dist/core/bim-geometry.js';
let state=693821;
const rand=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
const range=(a,b)=>a+(b-a)*rand();
const project={levels:[{id:'L',buildingId:'B',elevation:0}],buildings:[{id:'B',x:0,y:0}]};
function make(index){
  let geometry;
  if(index<350){
    geometry={kind:'box',x:range(-3,3),y:range(-3,3),z:range(-1,1),
      width:range(.2,4),depth:range(.2,3),height:range(.2,3),rotation:range(-180,180)};
  }else{
    const start=[range(-2,2),range(-2,2),range(-2,2)];
    geometry={kind:'segment',start,end:start.map(v=>v+range(-3,3)),
      section:'rectangle',width:range(.2,2),height:range(.2,2),wallThickness:0};
  }
  return elementGeometry({levelId:'L',geometry},project);
}
const cases=[];
for(let i=0;i<500;i++){
  const a=make(i),b=make(i);
  const result=geometryClashes([{id:'a',...a},{id:'b',...b}],{tolerance:0});
  if(result.truncated)throw new Error('Unexpected truncation in independent two-object case '+i);
  cases.push({kind:i<350?'rotated-box':'tilted-segment',a:a.vertices,b:b.vertices,
    actual:result.clashes.some(c=>c.kind==='hard')});
}
process.stdout.write(JSON.stringify({nodeVersion:process.version,cases}));
"""


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate(node: str) -> dict:
    try:
        import numpy as np
        import scipy
        from scipy.optimize import linprog
        from scipy.spatial import ConvexHull
        import shapely
        from shapely.geometry import Polygon
    except ImportError as error:
        raise RuntimeError(
            "Optional independent audit dependencies are missing. Install numpy, "
            "scipy and shapely to run this explicit audit; the normal application "
            "and mandatory JavaScript geometry tests do not need them."
        ) from error

    run = subprocess.run(
        [node, "--input-type=module", "-e", NODE_GENERATOR], cwd=ROOT,
        check=True, capture_output=True, text=True, timeout=120,
    )
    generated = json.loads(run.stdout)
    cases = generated["cases"]
    if len(cases) != 500:
        raise RuntimeError("Expected exactly the existing 500 audit cases")
    counts: dict[str, int] = {}
    mismatches, ambiguous = [], []
    for index, case in enumerate(cases):
        a, b = np.array(case["a"]), np.array(case["b"])
        kind = case["kind"]
        counts[kind] = counts.get(kind, 0) + 1
        if kind == "rotated-box":
            # The first four box vertices are the lower XY ring. This engine
            # computes an actual 2D polygon intersection, not the JS SAT axes.
            area = Polygon(a[:4, :2]).intersection(Polygon(b[:4, :2])).area
            height = min(a[:, 2].max(), b[:, 2].max()) - max(a[:, 2].min(), b[:, 2].min())
            expected = area > 1e-9 and height > 1e-9
        else:
            # Qhull independently recovers the solid halfspaces from vertices.
            # Maximise a common inscribed sphere by linear programming; r>0
            # means a positive-volume intersection, including containment.
            hulls = np.vstack((ConvexHull(a).equations, ConvexHull(b).equations))
            matrix = np.column_stack((hulls[:, :3], np.linalg.norm(hulls[:, :3], axis=1)))
            solved = linprog(
                [0, 0, 0, -1], A_ub=matrix, b_ub=-hulls[:, 3],
                bounds=[(None, None)] * 4, method="highs",
            )
            if not solved.success:
                raise RuntimeError(f"Independent convex feasibility failed in case {index}: {solved.message}")
            if abs(solved.x[3]) < 1e-8:
                ambiguous.append({"case": index, "kind": kind, "inscribedRadius": float(solved.x[3])})
                continue
            expected = solved.x[3] > 0
        if bool(expected) != case["actual"]:
            mismatches.append({"case": index, "kind": kind, "expected": bool(expected), "actual": case["actual"]})

    sources = [
        "dist/core/bim-geometry.js", "dist/vendor/earcut.js",
        "scripts/validate-bim-geometry-independent.py",
    ]
    canonical_cases = json.dumps(cases, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return {
        "format": "tensorarchitect-bim-independent-geometry-validation",
        "schemaVersion": 1,
        "status": "passed" if not mismatches and not ambiguous else "failed" if mismatches else "inconclusive",
        "optionalVerification": True,
        "seed": SEED,
        "generator": "LCG unsigned32: state = 1664525 * state + 1013904223; exact replay in this script",
        "cases": counts,
        "totalCases": len(cases),
        "mismatchCount": len(mismatches),
        "ambiguousCount": len(ambiguous),
        "mismatches": mismatches,
        "ambiguousCases": ambiguous,
        "engines": {
            "node": generated["nodeVersion"], "python": sys.version.split()[0],
            "numpy": np.__version__, "scipy": scipy.__version__, "shapely": shapely.__version__,
            "planarReference": "Shapely/GEOS polygon intersection multiplied by Z overlap",
            "spatialReference": "SciPy/Qhull halfspaces and HiGHS maximum-inscribed-sphere linear feasibility",
        },
        "tolerances": {"jsSAT": 0, "polygonAreaThreshold": 1e-9, "zOverlapThreshold": 1e-9, "lpAmbiguityRadius": 1e-8},
        "sourceSha256": {name: sha256(ROOT / name) for name in sources},
        "caseDataSha256": hashlib.sha256(canonical_cases).hexdigest(),
        "scope": [
            "350 rotated solid boxes and 150 tilted solid rectangular sweeps, with deterministic pseudo-random dimensions and positions.",
            "Checks hard intersection only; circles use separately documented display facets and clearance remains a broad-phase candidate.",
            "This is implementation validation, not engineering approval or whole-model completeness certification.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/bim-geometry-independent-validation.json")
    parser.add_argument("--node", default="node", help="Node executable; defaults to node on PATH")
    args = parser.parse_args()
    try:
        report = validate(args.node)
    except (RuntimeError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        return 2
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], "cases": report["totalCases"], "mismatches": report["mismatchCount"], "ambiguous": report["ambiguousCount"], "report": str(args.output)}, ensure_ascii=False))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
