#!/usr/bin/env python3
"""Independent continuum manufactured-solution and variational CST verification.

The JS implementation is a black box. Python derives basis gradients from a
Vandermonde interpolation system and assembles the tensor energy bilinear form,
then uses SciPy. No JS stiffness, strain matrices or reference outputs are read.
The non-affine polynomial solution and its body force are independently defined
below; a 6x6 Duffy/Gauss rule integrates nodal loads and continuum error norms.
"""
import argparse
import hashlib
import json
import math
import platform
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import scipy
from scipy.linalg import solve

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ["dist/core/structural-plane-stress.js",
           "dist/core/structural-plane-stress-tools.js",
           "scripts/validate-structural-plane-stress-independent.py"]
TOLERANCES = {"discreteRelative": 1e-9, "discreteReactionRelative": 1e-8,
              "fineDisplacementL2": .06, "fineStressL2": .25,
              "minimumDisplacementOrder": 1.5, "minimumStressOrder": .8}
G, W = np.polynomial.legendre.leggauss(6)
G, W = (G + 1) / 2, W / 2
Q = [(np.array([(1-s)*(1-t), s, (1-s)*t]), ws*wt*(1-s))
     for s, ws in zip(G, W) for t, wt in zip(G, W)]


def fingerprints():
    return {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in SOURCES}


def relative(a, b):
    a, b = np.asarray(a), np.asarray(b)
    return float(np.linalg.norm(a-b) / max(np.linalg.norm(b), 1e-20))


def constitutive(E, nu):
    return E*nu/(1-nu**2), E/(2*(1+nu))


def manufactured(x, y, E=70e9, nu=.27):
    """u=[a,b] x(2-x)y(1-y), homogeneous zero displacement on four edges."""
    a, b = 1e-4, -7e-5
    phi = x*(2-x)*y*(1-y)
    px, py = (2-2*x)*y*(1-y), x*(2-x)*(1-2*y)
    pxx, pyy, pxy = -2*y*(1-y), -2*x*(2-x), (2-2*x)*(1-2*y)
    lam, mu = constitutive(E, nu)
    grad = np.array([[a*px, a*py], [b*px, b*py]])
    strain = (grad+grad.T)/2
    stress = 2*mu*strain + lam*np.trace(strain)*np.eye(2)
    force = -np.array([(lam+2*mu)*a*pxx + mu*a*pyy + (lam+mu)*b*pxy,
                       mu*b*pxx + (lam+2*mu)*b*pyy + (lam+mu)*a*pxy])
    return np.array([a*phi, b*phi]), stress, force


def mesh(n, distorted=False, heterogeneous=False):
    data = dict(format="tensorarchitect-plane-stress-cst", schemaVersion=1,
                id=f"MMS-{n}-{int(distorted)}-{int(heterogeneous)}",
                source="Independent polynomial manufactured-solution continuum verification.",
                units=dict(length="m", force="N", stress="Pa"), nodes=[], elements=[])
    for j in range(n+1):
        for i in range(n+1):
            x, y = 2*i/n, j/n
            boundary = i in (0, n) or j in (0, n)
            if distorted and not boundary:
                x += .12/n*math.sin(i+2*j)
                y += .08/n*math.cos(2*i-j)
            data["nodes"].append(dict(id=f"N{i}:{j}", xy=[x,y],
                fixed=[boundary,boundary], force=[0.,0.],
                loadSource="Six-point-per-axis Gauss integration of analytical -div(sigma) body force.",
                supportSource="Exact polynomial solution vanishes on the whole rectangular boundary."))
    for j in range(n):
        for i in range(n):
            a,b,c,d = f"N{i}:{j}",f"N{i+1}:{j}",f"N{i+1}:{j+1}",f"N{i}:{j+1}"
            for tri in [[a,b,c],[a,c,d]]:
                if (i+j)%2: tri = tri[::-1]
                data["elements"].append(dict(id=f"T{len(data['elements'])}", nodes=tri,
                    E=70e9*(3 if heterogeneous and i >= n//2 else 1),
                    nu=.27, thickness=.1, source="Explicit synthetic elasticity and physical thickness."))
    byid = {v["id"]:i for i,v in enumerate(data["nodes"])}
    for e in data["elements"]:
        ix = [byid[k] for k in e["nodes"]]
        p = np.array([data["nodes"][i]["xy"] for i in ix])
        det = abs(np.linalg.det(np.column_stack((p[1]-p[0],p[2]-p[0]))))
        for N,w in Q:
            x,y = N@p
            _,_,body = manufactured(x,y)
            for k,i in enumerate(ix):
                data["nodes"][i]["force"] = (np.array(data["nodes"][i]["force"]) + e["thickness"]*det*w*N[k]*body).tolist()
    return data


def reference(data):
    nodes = data["nodes"]
    byid = {v["id"]:i for i,v in enumerate(nodes)}
    K = np.zeros((2*len(nodes),2*len(nodes)))
    fields = []
    for e in data["elements"]:
        ix = [byid[k] for k in e["nodes"]]
        p = np.array([nodes[i]["xy"] for i in ix])
        # Each column interpolates one nodal scalar basis: c0+c1*x+c2*y.
        coefficients = solve(np.column_stack((np.ones(3), p)), np.eye(3))
        gradients = coefficients[1:,:].T
        strain_basis = np.zeros((6,2,2))
        for j in range(6):
            gradient = np.zeros((2,2))
            gradient[j%2,:] = gradients[j//2,:]
            strain_basis[j] = (gradient+gradient.T)/2
        lam,mu = constitutive(e["E"],e["nu"])
        area = abs(np.linalg.det(np.column_stack((p[1]-p[0],p[2]-p[0]))))/2
        k = (2*mu*np.einsum("aij,bij->ab",strain_basis,strain_basis)
             + lam*np.outer(np.trace(strain_basis,axis1=1,axis2=2),np.trace(strain_basis,axis1=1,axis2=2))) * area*e["thickness"]
        dofs = np.array([2*i+j for i in ix for j in range(2)])
        K[np.ix_(dofs,dofs)] += k
        fields.append((e,ix,p,dofs,strain_basis,area))
    F = np.array([n["force"] for n in nodes]).ravel()
    fixed = np.array([n["fixed"] for n in nodes]).ravel()
    free = np.flatnonzero(~fixed)
    u = np.zeros_like(F)
    u[free] = solve(K[np.ix_(free,free)],F[free],assume_a="pos")
    reactions = K@u-F
    stresses = []
    for e,ix,p,dofs,basis,area in fields:
        eps = np.einsum("a,aij->ij",u[dofs],basis)
        lam,mu = constitutive(e["E"],e["nu"])
        sig = 2*mu*eps+lam*np.trace(eps)*np.eye(2)
        stresses.append([sig[0,0],sig[1,1],sig[0,1]])
    return u,reactions,np.array(stresses),float(u@K@u/2),fields


def continuum_errors(data, result, fields):
    actual = np.array([n["displacement"] for n in result["nodes"]])
    uerr=uref=serr=sref=0.
    for index,(e,ix,p,dofs,basis,area) in enumerate(fields):
        ss = result["elements"][index]["stress"]
        stress = np.array([[ss[0],ss[2]],[ss[2],ss[1]]])
        for N,w in Q:
            x,y = N@p
            exact,sigma,_ = manufactured(x,y)
            numerical = N@actual[ix]
            weight = 2*area*w*e["thickness"]
            uerr += weight*np.sum((numerical-exact)**2)
            uref += weight*np.sum(exact**2)
            serr += weight*np.sum((stress-sigma)**2)
            sref += weight*np.sum(sigma**2)
    return dict(displacementL2=math.sqrt(uerr/uref),stressL2=math.sqrt(serr/sref))


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--report",type=Path,default=ROOT/"docs/structural-plane-stress-independent-validation.json")
    args=ap.parse_args()
    before=fingerprints()
    inputs=[mesh(n) for n in [2,4,8]]+[mesh(4,True),mesh(4,True,True)]
    js="import fs from 'node:fs';import {solvePlaneStressCST} from './dist/core/structural-plane-stress.js';const a=JSON.parse(fs.readFileSync(0,'utf8'));console.log(JSON.stringify(a.map(solvePlaneStressCST)));"
    process=subprocess.run(["node","--input-type=module","-e",js],cwd=ROOT,input=json.dumps(inputs),text=True,capture_output=True,check=True)
    results=json.loads(process.stdout)
    records=[]
    for i,(data,result) in enumerate(zip(inputs,results)):
        u,r,s,energy,fields=reference(data)
        fixed=np.array([n["fixed"] for n in data["nodes"]]).ravel()
        ur=np.array([n["displacement"] for n in result["nodes"]]).ravel()
        rr=np.array([[0 if v is None else v for v in n["reaction"]] for n in result["nodes"]]).ravel()
        error=dict(displacement=relative(ur,u),reaction=relative(rr[fixed],r[fixed]),
                   stress=relative([e["stress"] for e in result["elements"]],s),
                   energy=abs(result["checks"]["strainEnergy"]/energy-1))
        passed=(result["checks"]["passed"] and error["displacement"]<=TOLERANCES["discreteRelative"] and
                error["stress"]<=TOLERANCES["discreteRelative"] and error["energy"]<=TOLERANCES["discreteRelative"] and
                error["reaction"]<=TOLERANCES["discreteReactionRelative"])
        row=dict(id=data["id"],kind="non-affine-continuum" if i<4 else "heterogeneous-independent-discretization",
                 nodes=len(data["nodes"]),elements=len(data["elements"]),relativeErrors=error,passed=bool(passed))
        if i<4: row["continuum"]=continuum_errors(data,result,fields)
        records.append(row)
    rates={}
    for key,minimum in [("displacementL2",TOLERANCES["minimumDisplacementOrder"]),("stressL2",TOLERANCES["minimumStressOrder"])]:
        rates[key]=[math.log(records[i]["continuum"][key]/records[i+1]["continuum"][key],2) for i in [0,1]]
    convergence={"id":"manufactured-refinement-2-4-8","rates":rates,"fineErrors":records[2]["continuum"],
                 "passed":all(v>=TOLERANCES["minimumDisplacementOrder"] for v in rates["displacementL2"]) and
                          all(v>=TOLERANCES["minimumStressOrder"] for v in rates["stressL2"]) and
                          records[2]["continuum"]["displacementL2"]<=TOLERANCES["fineDisplacementL2"] and
                          records[2]["continuum"]["stressL2"]<=TOLERANCES["fineStressL2"]}
    records.append(convergence)
    after=fingerprints()
    status="passed" if all(r["passed"] for r in records) and before==after else "failed"
    report=dict(format="tensorarchitect-plane-stress-independent-validation",schemaVersion=1,status=status,
                checkedAt=datetime.now(timezone.utc).isoformat(),runtime={"python":platform.python_version(),"numpy":np.__version__,"scipy":scipy.__version__},
                sourceHashes=before,sourceFilesUnchangedDuringValidation=before==after,tolerances=TOLERANCES,
                checks=records,summary={"checks":len(records),"passed":sum(r["passed"] for r in records),"failed":sum(not r["passed"] for r in records)},
                method="Independent tensor energy integral / SciPy; polynomial exact continuum solution; Duffy 6x6 quadrature.",
                limitations=["Synthetic small-strain membrane verification; not plate bending, shell or code approval.",
                             "Mesh convergence is demonstrated for the explicit manufactured continuum problem, not every user model."],
                engineeringApproved=False,regulatoryComplianceChecked=False,readyForConstruction=False)
    args.report.parent.mkdir(parents=True,exist_ok=True)
    args.report.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({"status":status,"summary":report["summary"],"checks":records},indent=2))
    raise SystemExit(0 if status=="passed" else 1)

if __name__=="__main__":
    main()
