#!/usr/bin/env python3
"""Execute a fresh two-task membrane delivery and independently read CAD/IFC/ZIP."""
import argparse
import csv
import hashlib
import importlib.util
import json
import math
import platform
import re
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import ifcopenshell.util.unit
import ifcopenshell.validate
import numpy as np

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("production_file_validator",ROOT/"scripts/validate-production-delivery.py")
FILES=importlib.util.module_from_spec(spec)
spec.loader.exec_module(FILES)
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()


def source_hashes():
    seen=set()
    todo=[ROOT/"dist/core/design-production.js",ROOT/"scripts/export-production-delivery.mjs"]
    while todo:
        p=todo.pop().resolve()
        if p in seen: continue
        seen.add(p)
        for dep in re.findall(r"(?:from\s*|import\s*\(\s*|import\s*)['\"]([^'\"]+)['\"]",p.read_text()):
            if dep.startswith("."):
                q=(p.parent/dep).resolve()
                if q.is_file() and q.suffix in (".js",".mjs"): todo.append(q)
    seen.update([Path(__file__).resolve(),ROOT/"scripts/validate-production-delivery.py",ROOT/"scripts/validate-engineering-delivery.py"])
    return {str(p.relative_to(ROOT)):sha(p) for p in sorted(seen)}


def run(directory):
    directory.mkdir()
    workspace=directory/"workspace.json"
    js=r"""
import {listPlaneStressTools} from './dist/core/structural-plane-stress-tools.js';
import {createDesignProduction,createProductionTask} from './dist/core/design-production.js';
const input=listPlaneStressTools().find(t=>t.id==='structure.plane-stress.wall').inputExample;
const w=createDesignProduction({project:input.project,name:'CST膜分析与BIM无洞直墙独立交付验证（合成）'});
w.requiredDisciplines=['structure'];
w.tasks=[createProductionTask('structure.plane-stress.cst',{taskId:'cst',example:true}),
createProductionTask('structure.plane-stress.wall',{taskId:'wall',project:input.project,example:true})];
console.log(JSON.stringify(w,null,2));
"""
    workspace.write_text(subprocess.run(["node","--input-type=module","-e",js],cwd=ROOT,text=True,capture_output=True,check=True).stdout)
    out=directory/"delivery"
    subprocess.run(["node","scripts/export-production-delivery.mjs","--workspace",str(workspace),
                    "--output",str(out),"--created-at","2026-12-09T00:00:00Z"],cwd=ROOT,text=True,capture_output=True,check=True)
    checks=[]
    def require(name,condition,details=None):
        checks.append({"id":name,"passed":bool(condition),"details":details})
        if not condition: raise AssertionError(name+": "+str(details))
    def near(name,actual,expected,tolerance=1e-8):
        require(name,math.isfinite(actual) and abs(actual-expected)<=tolerance,
                {"actual":actual,"expected":expected,"absoluteTolerance":tolerance})
    read=lambda name:json.loads((out/name).read_text())
    report,manifest,index=read("production-report.json"),read("manifest.json"),read("drawing-index.json")
    require("actual-two-task-execution",report["summary"]["calculatedCount"]==2 and report["summary"]["taskCount"]==2)
    require("no-construction-approval",all(report[k] is False for k in ["engineeringApproved","regulatoryComplianceChecked","readyForConstruction"]))
    with zipfile.ZipFile(out/"production-delivery.zip") as z:
        require("zip-crc",z.testzip() is None)
        require("zip-member-set",set(z.namelist())==set(f["name"] for f in manifest["files"])|{"manifest.json"})
        for f in manifest["files"]:
            path=out/f["name"]
            require("member-"+f["name"],path.stat().st_size==f["bytes"] and sha(path)==f["sha256"] and z.read(f["name"])==path.read_bytes())
    tasks={t["id"]:t for t in report["tasks"]}
    for task in tasks.values():
        root=out/"tasks"/task["id"]
        tables=json.loads((root/"tables-index.json").read_text())
        for t in tables:
            with (root/t["file"]).open(newline="") as f: rows=list(csv.reader(f))
            require(task["id"]+"-csv-"+t["id"],len(rows)-1==t["rowCount"])
        require(task["id"]+"-calculation-book",(root/"calculation-book.html").stat().st_size>1000)
    pairs=[]
    for sheet in index:
        pairs.append(FILES.inspect_sheet_pair(out,sheet))
        doc=ezdxf.readfile(out/sheet["dxf"])
        audit=doc.audit()
        require("dxf-audit-"+sheet["id"],not audit.errors and not audit.fixes)
        near("dxf-mm-"+sheet["id"],doc.header["$INSUNITS"],4,0)
        refs=[r for r in sheet["sourceReferences"] if r.get("diagramId")=="cst-mesh"]
        if refs:
            ref=refs[0]
            model=tasks[sheet["taskId"]]["result"]["results"]["model"]
            nodes={n["id"]:np.array(n["xy"]) for n in model["nodes"]}
            expected={}
            for el in model["elements"]:
                for i in range(3):
                    a,b=el["nodes"][i],el["nodes"][(i+1)%3]
                    expected[tuple(sorted((a,b)))]=np.linalg.norm(nodes[a]-nodes[b])*1000/ref["scale"]
            actual=sorted((e.dxf.end-e.dxf.start).magnitude for e in doc.modelspace().query('LINE[layer=="TA_GEOMETRY"]'))
            exp=sorted(expected.values())
            require("physical-mesh-lines-"+sheet["id"],len(actual)==len(exp) and max(abs(a-b) for a,b in zip(actual,exp))<1e-7)
    # Independent affine traction oracle from the explicitly synthetic 2 x 1 m example.
    result=tasks["cst"]["result"]["results"]["analysis"]
    for n in result["nodes"]:
        near("patch-u-"+n["id"],n["displacement"][0],n["xy"][0]*1e6/200e9,1e-12)
        near("patch-v-"+n["id"],n["displacement"][1],-n["xy"][1]*.25*1e6/200e9,1e-12)
    for e in result["elements"]:
        near("patch-stress-"+e["id"],e["stress"][0],1e6,1e-5)
    near("patch-energy",result["checks"]["strainEnergy"],.5,1e-10)
    # Inspect the actual IFC wall independently of the mapping/exporter's metadata.
    ifcs=sorted(out.rglob("*.ifc"))
    require("actual-ifc",len(ifcs)==1)
    f=ifcopenshell.open(str(ifcs[0]))
    logger=ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(f,logger,express_rules=True)
    require("ifc-schema",not logger.statements,logger.statements)
    near("ifc-metres",ifcopenshell.util.unit.calculate_unit_scale(f),1,0)
    data=json.loads(workspace.read_text());wi=tasks["wall"]["input"]
    wall=next(w for w in data["project"]["walls"] if w["id"]==wi["wallId"])
    level=next(l for l in data["project"]["levels"] if l["id"]==wall["levelId"])
    building=next(b for b in data["project"]["buildings"] if b["id"]==level["buildingId"])
    origin=np.array([building["x"]+wall["x1"],building["y"]+wall["y1"],level["elevation"]])
    length=math.hypot(wall["x2"]-wall["x1"],wall["y2"]-wall["y1"])
    u=np.array([(wall["x2"]-wall["x1"])/length,(wall["y2"]-wall["y1"])/length,0])
    v=np.array([0,0,1]);normal=np.cross(u,v)
    entity=next(e for e in f.by_type("IfcWall") if e.Tag==wall["id"])
    settings=ifcopenshell.geom.settings();settings.set("use-world-coords",True)
    shape=ifcopenshell.geom.create_shape(settings,entity)
    vertices=np.array(shape.geometry.verts).reshape(-1,3)
    local=(vertices-origin)@np.array([u,v,normal]).T
    for j,(lo,hi) in enumerate([(0,length),(0,wall["height"]),(-wall["thickness"]/2,wall["thickness"]/2)]):
        near("ifc-wall-min-"+str(j),float(local[:,j].min()),lo)
        near("ifc-wall-max-"+str(j),float(local[:,j].max()),hi)
    near("ifc-wall-volume",ifcopenshell.util.shape.get_volume(shape.geometry),length*wall["height"]*wall["thickness"])
    a=tasks["wall"]["result"]["results"]["association"]
    require("wall-is-real-ifc-host",a["wallId"]==entity.Tag)
    for node in a["nodes"]:
        p=(np.array(node["position"])-origin)@np.array([u,v,normal]).T
        near("bim-midsurface-"+node["id"],p[2],0)
        require("bim-node-within-host-"+node["id"],-1e-9<=p[0]<=length+1e-9 and -1e-9<=p[1]<=wall["height"]+1e-9)
    return {"checks":checks,"summary":{"checks":len(checks),"passed":sum(x["passed"] for x in checks),
            "failed":sum(not x["passed"] for x in checks),"taskCount":2,"productionSheets":len(index),
            "dxfCount":len(list(out.rglob("*.dxf"))),"ifcCount":len(ifcs),"zipFileCount":len(manifest["files"])+1},
            "sheets":pairs,"zip":{"bytes":(out/"production-delivery.zip").stat().st_size,"sha256":sha(out/"production-delivery.zip")},
            "fixtureSHA256":sha(workspace)}


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--report",type=Path,default=ROOT/"docs/structural-plane-stress-delivery-validation.json")
    ap.add_argument("--output",type=Path,help="Optional new directory retaining the actual synthetic files; must not exist.")
    args=ap.parse_args();before=source_hashes()
    if args.output:
        if args.output.exists(): raise FileExistsError(args.output)
        data=run(args.output.resolve())
    else:
        with tempfile.TemporaryDirectory(prefix="tensorarchitect-cst-") as td: data=run(Path(td)/"run")
    after=source_hashes()
    result={"format":"tensorarchitect-plane-stress-delivery-validation","schemaVersion":1,
            "status":"passed" if before==after and not data["summary"]["failed"] else "failed",
            "checkedAt":datetime.now(timezone.utc).isoformat(),"runtime":{"python":platform.python_version(),"ezdxf":ezdxf.__version__,"ifcopenshell":ifcopenshell.version},
            "sourceHashes":before,"sourceFilesUnchangedDuringValidation":before==after,**data,
            "engineeringApproved":False,"regulatoryComplianceChecked":False,"readyForConstruction":False,
            "limitations":["Synthetic membrane workflow and one opening-free native wall; not complete wall or building design.",
                           "Independent IFC geometry and DXF/SVG readback; target commercial CAD fonts/printing are not verified."]}
    args.report.parent.mkdir(parents=True,exist_ok=True);args.report.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({"status":result["status"],"summary":result["summary"],"zip":result["zip"]},indent=2))
    raise SystemExit(0 if result["status"]=="passed" else 1)


if __name__=="__main__": main()
