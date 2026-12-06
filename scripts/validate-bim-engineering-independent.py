#!/usr/bin/env python3
"""Replay against closed forms, PyNiteFEA, EPA EPANET 2.2 and the official IDS XSD.

Optional audit packages: PyNiteFEA==3.2.2 wntr==1.5.0 xmlschema==4.3.2.
Run in a suitable Python environment; --dependency-path can point to an isolated
pip --target directory. The application itself has no dependency on these tools.
"""
from __future__ import annotations
import argparse
import hashlib
import importlib.metadata
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import warnings

ROOT = Path(__file__).resolve().parent.parent
TOLERANCES = {
    "closedFormNormalized": 1e-9,
    "independentFrameNormalized": 1e-7,
    "epanetFlowRelative": 0.02,
    "epanetHeadLossRelative": 0.02,
}


def normalized_error(actual, expected, floor=1e-12):
    return abs(actual - expected) / max(abs(expected), floor)


def run(node):
    import numpy as np
    from Pynite import FEModel3D
    import wntr
    import xmlschema
    sources = [
        "dist/core/bim-engineering-schema.js", "dist/core/bim-engineering-math.js",
        "dist/core/bim-engineering.js", "dist/core/bim-mep.js",
        "dist/core/bim-structural.js", "dist/core/bim-rules.js", "dist/core/bim-rules-spatial.js", "dist/core/bim-lifecycle.js",
        "scripts/bim-engineering-audit-cases.mjs", "scripts/validate-bim-engineering-independent.py",
    ]
    before = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in sources}
    raw = subprocess.run([node, "scripts/bim-engineering-audit-cases.mjs"], cwd=ROOT,
                         check=True, capture_output=True, text=True, timeout=120).stdout
    cases = json.loads(raw)
    comparisons, failures = [], []
    for case in cases["analytical"]:
        expected, actual = case["expected"], case["actual"]
        if expected["kind"] == "inclined-cantilever-tip":
            pairs = [(actual["nodes"][1][key], expected[key]) for key in ["ux", "uy", "rotation"]]
        else:
            pairs = [(actual["members"][0]["samples"][16]["transverseDisplacement"], expected["midspan"]),
                     (actual["nodes"][0]["reactions"][1], expected["reaction"])]
        error = max(normalized_error(a, b) for a, b in pairs)
        row = {"id": case["id"], "reference": expected["kind"], "maxNormalizedError": error,
               "tolerance": TOLERANCES["closedFormNormalized"], "passed": error <= TOLERANCES["closedFormNormalized"]}
        comparisons.append(row)
        if not row["passed"]: failures.append(row)
    for case in cases["frames"]:
        model = case["model"]
        material, section = model["materials"][0], model["sections"][0]
        ss = FEModel3D()
        ss.add_material("M", material["E"], material["E"]/(2*1.3), .3, 0)
        ss.add_section("S", section["A"], section["I"], section["I"], 2*section["I"])
        for n in model["nodes"]:
            ss.add_node(n["id"], n["x"], n["y"], 0)
            fixed=n["restraints"]
            ss.def_support(n["id"], fixed[0], fixed[1], True, True, True, fixed[2])
        for member in model["members"]:
            ss.add_member(member["id"], member["from"], member["to"], "M", "S")
        for load in model["loads"]:
            ss.add_node_load(load["nodeId"], "FX", load["fx"])
            ss.add_node_load(load["nodeId"], "FY", load["fy"])
        ss.analyze_linear()
        max_error = 0
        pairs = []
        for n in case["actual"]["nodes"]:
            r = ss.nodes[n["id"]]
            pairs.extend([(n["ux"], float(r.DX["Combo 1"])), (n["uy"], float(r.DY["Combo 1"])),
                          (n["rotation"], float(r.RZ["Combo 1"]))])
        scale = max(1e-9, max(abs(b) for _, b in pairs))
        max_error = max(abs(a-b)/scale for a, b in pairs)
        row = {"id": case["id"], "reference": "PyNiteFEA 3D elastic frame with planar constraints", "nodes": len(model["nodes"]),
               "members": len(model["members"]), "maxNormalizedError": max_error,
               "tolerance": TOLERANCES["independentFrameNormalized"], "passed": max_error <= TOLERANCES["independentFrameNormalized"]}
        comparisons.append(row)
        if not row["passed"]: failures.append(row)
    with tempfile.TemporaryDirectory(prefix="tensorarchitect-epanet-") as directory:
        for case in cases["networks"]:
            model, actual = case["model"], case["actual"]
            fluid = model["fluid"]
            wn = wntr.network.WaterNetworkModel()
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                wn.options.hydraulic.headloss = "D-W"
            wn.options.hydraulic.accuracy = 1e-10
            wn.options.hydraulic.trials = 300
            wn.options.hydraulic.viscosity = fluid["dynamicViscosity"]/fluid["density"]/(1.1e-5*.3048**2)
            wn.options.time.duration = 0
            source_head = None
            for n in model["nodes"]:
                z = n["position"][2]
                if n.get("pressure") is not None:
                    source_head = n["pressure"]/(fluid["density"]*fluid["gravity"]) + z
                    wn.add_reservoir(n["id"], base_head=source_head)
                else:
                    wn.add_junction(n["id"], base_demand=n.get("demand",0), elevation=z)
            for e in model["edges"]:
                wn.add_pipe(e["id"], e["from"], e["to"], length=e["length"], diameter=e["diameter"],
                            roughness=e["roughness"], minor_loss=e["minorLoss"])
            reference = wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=str(Path(directory)/case["id"]), version=2.2)
            flows = reference.link["flowrate"].loc[0]
            heads = reference.node["head"].loc[0]
            flow_scale = max(1e-12, max(abs(float(v)) for v in flows.values))
            flow_error = max(abs(e["flow"]-float(flows[e["id"]]))/flow_scale for e in actual["edges"])
            headloss_scale = max(1e-5, max(abs(source_head-float(heads[n["id"]])) for n in model["nodes"]))
            head_error = max(abs(n["hydraulicPotential"]/(fluid["density"]*fluid["gravity"])-float(heads[n["id"]]))/headloss_scale for n in actual["nodes"])
            passed = actual["converged"] and flow_error <= TOLERANCES["epanetFlowRelative"] and head_error <= TOLERANCES["epanetHeadLossRelative"]
            row = {"id": case["id"], "reference": "EPA EPANET 2.2 through WNTR", "inputRegime": case["regime"],
                   "maxFlowErrorNormalizedByNetworkFlow": flow_error, "maxHeadErrorNormalizedByHeadLoss": head_error,
                   "tolerances": {"flow": TOLERANCES["epanetFlowRelative"], "headLoss": TOLERANCES["epanetHeadLossRelative"]},
                   "actualResiduals": actual["residuals"], "passed": bool(passed)}
            comparisons.append(row)
            if not passed: failures.append(row)
    schema_root = ROOT/"tests/fixtures/ids-1.0"
    source_rows = json.loads((schema_root/"sources.json").read_text())
    for row in source_rows:
        if "sha256" in row and hashlib.sha256((schema_root/row["name"]).read_bytes()).hexdigest()!=row["sha256"]:
            raise RuntimeError("Pinned official schema bytes changed: "+row["name"])
    uri_mapper = {r["url"]: str(schema_root/r["name"]) for r in source_rows if "sha256" in r}
    uri_mapper.update({key.replace("https://","http://"): value for key,value in list(uri_mapper.items())})
    schema = xmlschema.XMLSchema(schema_root/"ids.xsd", uri_mapper=uri_mapper, allow="local", defuse="always")
    schema_errors = [str(error) for error in schema.iter_errors(cases["ids"])]
    if schema_errors: failures.append({"id":"ids-xsd", "errors":schema_errors})
    after = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in sources}
    unchanged = before == after
    if not unchanged: failures.append({"id":"source-changed-during-validation"})
    report = {"format":"tensorarchitect-independent-engineering-validation", "schemaVersion":1,
              "status":"passed" if not failures else "failed", "seed":cases["seed"],
              "sourceHashes":before,"sourceUnchangedDuringRun":unchanged,
              "caseDataSha256":hashlib.sha256(raw.encode()).hexdigest(),
              "versions":{"node":cases["nodeVersion"],"python":sys.version.split()[0],
                          "numpy":np.__version__,"PyNiteFEA":importlib.metadata.version("PyNiteFEA"),
                          "WNTR":wntr.__version__,"EPANET":"2.2", "XMLSchema":xmlschema.__version__},
              "predefinedTolerances":TOLERANCES,
              "counts":{"closedFormBeams":len(cases["analytical"]),"PyNiteFrames":len(cases["frames"]),
                        "EPANETNetworks":len(cases["networks"]),"IDSFiles":1},
              "comparisons":comparisons,"ids":{"errors":schema_errors,"sourceSchemaSha256":hashlib.sha256((schema_root/"ids.xsd").read_bytes()).hexdigest()},
              "failureCount":len(failures),"failures":failures,
              "limitations":["These bounded calculations do not establish structural design, code compliance or whole-building engineering approval.",
                  "The hydraulic comparison permits 2% for differing turbulent friction correlations (implicit Colebrook versus EPANET's approximation) and single-precision EPANET output; it is normalized by head loss, not total pressure.",
                  "No transient, compressible, pressure-dependent-demand, plastic, buckling or seismic cases are included.",
                  "IDS XSD validity is distinct from semantic auditing and validation of an actual delivered IFC.",
                  "An initial anaStruct float32 reference comparison is retained in reference-precision-study.json; its stricter 1e-7 frame gate was not weakened when selecting the independent 64-bit PyNite reference."]}
    return report, cases


def main():
    parser=argparse.ArgumentParser();parser.add_argument("--dependency-path");parser.add_argument("--node",default="node");parser.add_argument("--output",default="docs/bim-engineering-independent-validation.json")
    args=parser.parse_args()
    if args.dependency_path:sys.path.insert(0,args.dependency_path)
    report,cases=run(args.node)
    destination=ROOT/args.output;destination.parent.mkdir(parents=True,exist_ok=True)
    destination.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
    artifacts=ROOT/"artifacts/bim-engineering";artifacts.mkdir(parents=True,exist_ok=True)
    (artifacts/"audit-cases.json").write_text(json.dumps(cases,ensure_ascii=False,separators=(",",":"))+"\n")
    (artifacts/"information-requirements.ids").write_text(cases["ids"])
    print(json.dumps({"status":report["status"],"counts":report["counts"],"failureCount":report["failureCount"],"failures":report["failures"],"report":str(destination)},ensure_ascii=False))
    return 0 if report["status"]=="passed" else 1

if __name__=="__main__":sys.exit(main())
