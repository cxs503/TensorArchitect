#!/usr/bin/env python3
"""Independent EPA EPANET 2.2 hydraulic and complex nodal-admittance audit.

Dependencies are pinned in docs/ci-engineering-requirements.txt. No internet or
real project files are read. This script exits nonzero for failed comparisons.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import warnings

ROOT = Path(__file__).resolve().parent.parent
# EPANET writes float32 outputs and uses a different turbulent friction
# approximation. Head differences are normalized by hydraulic head CHANGE,
# never by the much larger absolute elevation/pressure head.
TOLERANCES = {"epanetFlow": 0.02, "epanetHeadChange": 0.02,
              "complexNodalCurrent": 1e-10, "complexNodalComponents": 1e-10,
              "curveMinimumNormalized": 1e-8}
SOURCES = ["dist/core/mep-advanced-tools.js", "dist/core/bim-mep.js",
           "dist/core/bim-engineering-math.js", "scripts/mep-advanced-audit-cases.mjs",
           "scripts/validate-mep-advanced-independent.py"]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def hydraulic_reference(case, directory, wntr):
    model, actual = case["input"], case["actual"]
    network = wntr.network.WaterNetworkModel()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        network.options.hydraulic.headloss = "D-W"
    network.options.hydraulic.accuracy = 1e-10
    network.options.hydraulic.trials = 500
    network.options.hydraulic.demand_model = "DD"
    fluid = model["fluid"]
    network.options.hydraulic.viscosity = fluid["dynamicViscosityPaS"]/fluid["densityKgM3"]/(1.1e-5*.3048**2)
    network.options.time.duration = 0
    for node in model["nodes"]:
        if node["kind"] == "reservoir":
            network.add_reservoir(node["id"], base_head=node["headM"])
        else:
            network.add_junction(node["id"], base_demand=node["demandM3S"], elevation=node["elevationM"])
            if node["emitter"] is not None:
                emitter = node["emitter"]
                assert emitter["exponent"] == .5 and emitter["thresholdHeadM"] == 0, "Independent EPANET subset"
                network.get_node(node["id"]).emitter_coefficient = emitter["coefficientM3SPerHeadPower"]
    for link in model["links"]:
        if link["kind"] == "pipe":
            network.add_pipe(link["id"], link["from"], link["to"], length=link["lengthM"],
                             diameter=link["diameterM"], roughness=link["roughnessM"],
                             minor_loss=link["minorLossCoefficient"])
        elif link["kind"] == "pump":
            qmax = link["maximumFlowM3S"]
            points = [(q, link["shutoffHeadM"]-link["coefficientMPerFlowSquared"]*q*q)
                      for q in (0, qmax/2, qmax)]
            curve_id = "CURVE_"+link["id"]
            network.add_curve(curve_id, "HEAD", points)
            network.add_pump(link["id"], link["from"], link["to"], pump_type="HEAD", pump_parameter=curve_id)
        else:
            raise AssertionError("This independent EPANET fixture must use physical pipes/pumps")
    reference = wntr.sim.EpanetSimulator(network).run_sim(file_prefix=str(directory/case["id"]), version=2.2, convergence_error=True)
    flows = reference.link["flowrate"].loc[0]
    heads = reference.node["head"].loc[0]
    demands = reference.node["demand"].loc[0]
    flow_scale = max(1e-12, max(abs(float(v)) for v in flows.values))
    head_change_scale = max(1e-6, max(abs(float(heads[l["from"]])-float(heads[l["to"]])) for l in model["links"]))
    flow_error = max(abs(link["flowM3S"]-float(flows[link["id"]]))/flow_scale for link in actual["links"])
    head_error = max(abs(node["headM"]-float(heads[node["id"]]))/head_change_scale for node in actual["nodes"])
    outlet_errors = [abs(node["emitterFlowM3S"]+node["demandM3S"]-float(demands[node["id"]]))/flow_scale
                     for node in actual["nodes"] if node["kind"] == "junction"]
    demand_error = max(outlet_errors, default=0)
    passed = actual["converged"] and actual["hydraulicallyAdmissible"] and flow_error <= TOLERANCES["epanetFlow"] and head_error <= TOLERANCES["epanetHeadChange"] and demand_error <= TOLERANCES["epanetFlow"]
    return {"id": case["id"], "reference": "EPA EPANET 2.2 native engine via WNTR",
            "regime": case["regime"], "linkCount": len(model["links"]),
            "cycleRank": actual["cycleRank"], "flowNormalizedError": flow_error,
            "headChangeNormalizedError": head_error, "outletDemandNormalizedError": demand_error,
            "continuityResidualM3S": actual["continuityResidualM3S"],
            "energyResidualM": actual["energyResidualM"], "passed": bool(passed)}


def electrical_reference(case, np, scipy_linalg, scipy_optimize):
    model, actual = case["input"], case["actual"]
    node_ids = [model["source"]["id"]]+[c["id"] for c in model["circuits"]]
    index = {nid: i for i, nid in enumerate(node_ids)}
    records = []
    for scenario in model["scenarios"]:
        # Construct a full complex nodal admittance network, including shunt
        # Norton source. Constrain the selected fault node to zero, solve all
        # other node voltages with LAPACK, and sum currents INTO the fault.
        # This is independent of the product's radial series path summation.
        Y = np.zeros((len(node_ids), len(node_ids)), dtype=complex)
        phase_voltage = scenario["voltageFactor"]*model["source"]["lineVoltageV"]/np.sqrt(3)
        source_z = complex(scenario["sourceResistanceOhm"], scenario["sourceReactanceOhm"])
        Y[0, 0] += 1/source_z
        injection = np.zeros(len(node_ids), dtype=complex)
        injection[0] = phase_voltage/source_z
        for circuit in model["circuits"]:
            factor = next(f["factor"] for f in circuit["resistanceFactors"] if f["scenarioId"] == scenario["id"])
            z = complex(circuit["impedance"]["resistanceOhm"]*factor, circuit["impedance"]["reactanceOhm"])
            a, b = index[circuit["parentId"]], index[circuit["id"]]
            Y[a, a] += 1/z; Y[b, b] += 1/z; Y[a, b] -= 1/z; Y[b, a] -= 1/z
        for node_id in node_ids:
            fault = index[node_id]
            free = [i for i in range(len(node_ids)) if i != fault]
            voltages = np.zeros(len(node_ids), dtype=complex)
            # Y is complex symmetric, not Hermitian. Explicitly request general
            # LU: the pinned SciPy default structure detector yielded a large
            # Kirchhoff residual in the first audit. Keep that failed report;
            # do not relax tolerances or use the product as the reference.
            voltages[free] = scipy_linalg.solve(Y[np.ix_(free, free)], injection[free], assume_a="gen")
            current = injection[fault]-Y[fault, :]@voltages
            observed = next(f for f in actual["faults"] if f["scenarioId"] == scenario["id"] and f["nodeId"] == node_id)
            scale = abs(current)
            magnitude_error = abs(observed["currentA"]-scale)/scale
            component_error = abs(complex(observed["currentRealA"], observed["currentImaginaryA"])-current)/scale
            residual = np.linalg.norm((Y@voltages-injection)[free])/max(np.linalg.norm(injection), 1e-12)
            records.append({"scenarioId": scenario["id"], "nodeId": node_id,
                            "normalizedMagnitudeError": float(magnitude_error),
                            "normalizedComponentError": float(component_error),
                            "referenceKirchhoffResidual": float(residual)})
    curve_checks=[]
    devices={c["protection"]["id"]:c["protection"] for c in model["circuits"]}
    for pair in actual["pairChecks"]:
        upper=devices[pair["upstreamDeviceId"]]["curve"]["points"]
        lower=devices[pair["downstreamDeviceId"]]["curve"]["points"]
        low, high = pair["minimumCurrentA"], pair["maximumCurrentA"]
        covered = low >= max(upper[0]["currentA"],lower[0]["currentA"]) and high <= min(upper[-1]["currentA"],lower[-1]["currentA"])
        if not covered:
            curve_checks.append({"upstream":pair["upstreamDeviceId"],"downstream":pair["downstreamDeviceId"],"referenceStatus":"not-covered","passed":pair["status"]=="not-covered"})
            continue
        def separation(log_current):
            # NumPy interpolation plus bounded scalar numerical minimization;
            # independent of product's symbolic power-law stationary roots.
            up = np.exp(np.interp(log_current, np.log([p["currentA"] for p in upper]), np.log([p["minimumOperatingTimeS"] for p in upper])))
            down = np.exp(np.interp(log_current, np.log([p["currentA"] for p in lower]), np.log([p["maximumClearingTimeS"] for p in lower])))
            return float(up-down)
        knots=sorted(set([low,high]+[p["currentA"] for p in upper+lower if low<=p["currentA"]<=high]))
        minimum=min(separation(np.log(value)) for value in knots)
        for start,end in zip(knots,knots[1:]):
            optimum=scipy_optimize.minimize_scalar(separation,bounds=(np.log(start),np.log(end)),method="bounded",options={"xatol":1e-12})
            if not optimum.success: raise AssertionError("Independent scalar minimizer failed")
            minimum=min(minimum,float(optimum.fun))
        error=abs(minimum-pair["minimumSeparationS"])/max(1,abs(minimum))
        expected_status="pass" if minimum>=pair["requiredMarginS"] else "fail"
        curve_checks.append({"upstream":pair["upstreamDeviceId"],"downstream":pair["downstreamDeviceId"],"referenceStatus":expected_status,"minimumSeparationS":minimum,"normalizedMinimumError":error,"passed":error<=TOLERANCES["curveMinimumNormalized"] and pair["status"]==expected_status})
    passed = all(r["normalizedMagnitudeError"] <= TOLERANCES["complexNodalCurrent"] and r["normalizedComponentError"] <= TOLERANCES["complexNodalComponents"] and r["referenceKirchhoffResidual"] < 1e-10 for r in records) and all(c["passed"] for c in curve_checks)
    return {"id": case["id"], "reference": "Independent complex Y-bus with SciPy LAPACK node-voltage solution",
            "faultCases": records, "maxMagnitudeError": max(r["normalizedMagnitudeError"] for r in records),
            "maxComplexComponentError": max(r["normalizedComponentError"] for r in records),
            "curveReference":"NumPy logarithmic interpolation and SciPy bounded numerical minimization",
            "curveComparisons":curve_checks,"passed": bool(passed)}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--node", default="node")
    parser.add_argument("--output", default="docs/mep-advanced-independent-validation.json")
    args=parser.parse_args()
    import numpy as np
    import scipy
    from scipy import linalg, optimize
    import wntr
    before = {name: sha(ROOT/name) for name in SOURCES}
    output = subprocess.run([args.node, "scripts/mep-advanced-audit-cases.mjs"], cwd=ROOT, capture_output=True, text=True, check=True, timeout=120).stdout
    cases = json.loads(output)
    comparisons=[]
    with tempfile.TemporaryDirectory(prefix="ta-mep-advanced-epanet-") as directory:
        for case in cases["water"]:
            comparisons.append(hydraulic_reference(case, Path(directory), wntr))
    for case in cases["electrical"]:
        comparisons.append(electrical_reference(case, np, linalg, optimize))
    after = {name: sha(ROOT/name) for name in SOURCES}
    failures = [row for row in comparisons if not row["passed"]]
    if before != after: failures.append({"id":"source-changed-during-verification"})
    report={"format":"tensorarchitect-mep-advanced-independent-validation","schemaVersion":1,
            "status":"passed" if not failures else "failed", "sourceHashes":before,
            "sourceUnchangedDuringRun":before==after,"caseDataSHA256":hashlib.sha256(output.encode()).hexdigest(),
            "versions":{"node":cases["nodeVersion"],"python":sys.version.split()[0],"numpy":np.__version__,"scipy":scipy.__version__,"WNTR":wntr.__version__,"EPANET":"2.2"},
            "predeclaredTolerances":TOLERANCES,
            "counts":{"EPANETNetworks":len(cases["water"]),"complexNodalNetworks":len(cases["electrical"]),"complexFaultCases":sum(len(r.get("faultCases",[])) for r in comparisons),"curvePairs":sum(len(r.get("curveComparisons",[])) for r in comparisons)},
            "comparisons":comparisons,"failureCount":len(failures),"failures":failures,
            "initialReferenceAudit":{"retainedReport":"docs/mep-advanced-reference-initial-validation.json","reason":"Pinned SciPy automatic structure selection produced nonphysical node-voltage solutions for complex-symmetric non-Hermitian Y-bus. Independent Kirchhoff residual detected this. Explicit general LU is used; tolerances and product algorithm were unchanged."},
            "limitations":["All cases are synthetic numerical/physical verification, never actual project or Chinese-code design approval.",
                           "EPANET comparison allows 2% for different turbulent friction correlations and float32 outputs; normalization uses head change, not absolute pressure.",
                           "Emitter reference covers explicit square-root zero-threshold outlets. Other exponents/thresholds have separate closed-form Node tests.",
                           "EPANET does not certify our pump/valve control behavior; this tool rejects invalid curve-domain final states and does not switch valves.",
                           "Electrical reference validates balanced three-phase RMS calculation. Numerical protection-envelope verification never proves a manufacturer-tested selective combination."]}
    destination=Path(args.output)
    if not destination.is_absolute(): destination=ROOT/destination
    destination.parent.mkdir(parents=True,exist_ok=True)
    destination.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({"status":report["status"],"counts":report["counts"],"failureCount":len(failures),"report":str(destination),"comparisons":[{k:v for k,v in row.items() if k not in ['faultCases']} for row in comparisons]},ensure_ascii=False))
    return 0 if not failures else 1

if __name__=="__main__":sys.exit(main())
