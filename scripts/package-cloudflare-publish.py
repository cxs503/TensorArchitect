#!/usr/bin/env python3
"""Package exactly the verified public Cloudflare allowlist, with ranged ZIP index."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import zipfile

ROOT=Path(__file__).resolve().parent.parent
HEX=re.compile(r"^[0-9a-f]{64}$")
def sha(data): return hashlib.sha256(data).hexdigest()
def write_json(path,value): path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    output=args.output.resolve()
    if output.exists(): raise ValueError("Output must not already exist")
    cloud=ROOT/"build/cloudflare"
    manifest=json.loads((cloud/"deployment-manifest.json").read_text())
    registered=json.loads((cloud/"asset-manifest.json").read_text())["manifest"]
    receipt=json.loads((ROOT/"build/release-receipt.json").read_text())
    if receipt["status"]!="completed" or manifest["deploymentProfile"]!="public": raise ValueError("Public verified release required")
    if manifest["release"]["receiptSHA256"]!=sha((ROOT/"build/release-receipt.json").read_bytes()): raise ValueError("Receipt mismatch")
    if os.environ.get("GITHUB_SHA") and manifest["release"]["sourceRevision"]!=os.environ["GITHUB_SHA"]: raise ValueError("Different source revision")
    files=[]
    routes=set()
    for item in manifest["assets"]:
        route=item["route"]
        if not route.startswith("/") or "\\" in route or ".." in Path(route).parts or any(p.startswith(".") for p in Path(route).parts if p!="/"): raise ValueError("Unsafe asset route")
        if route.startswith(("/server/","/upload/","/uploads/","/private/","/secrets/")): raise ValueError("Private content forbidden")
        if Path(route).suffix.lower() in (".skp",".dwg",".rar",".env",".pem",".key"): raise ValueError("Private/source CAD or credential format forbidden in this package")
        relative="assets"+route
        if item["path"]!=relative: raise ValueError("Asset path differs from declared route")
        file=cloud/relative
        if file.is_symlink() or not file.resolve().is_relative_to(cloud.resolve()): raise ValueError("Asset escapes static root")
        data=file.read_bytes()
        if len(data)!=item["bytes"] or sha(data)!=item["sha256"] or not HEX.fullmatch(item["sha256"]): raise ValueError("Asset changed: "+route)
        if registered.get(route)!={"hash":item["hash"],"size":item["bytes"]} or route in routes: raise ValueError("Registered asset mismatch")
        routes.add(route)
        files.append((item,file))
    if routes!=set(registered): raise ValueError("Incomplete static allowlist")
    worker=(cloud/"index.js").read_bytes()
    mission=json.loads((ROOT/"build/mission/manifest.json").read_text())
    mission_worker=(ROOT/"build/mission/index.js").read_bytes()
    if sha(worker)!=manifest["worker"]["sha256"] or sha(mission_worker)!=mission["worker"]["sha256"]: raise ValueError("Worker mismatch")
    if mission!=receipt["gates"].get("agentWorkerBuild"): raise ValueError("Mission bundle differs from the completed release receipt")
    frontend_startup=json.loads((cloud/"startup-validation.json").read_text())
    for label,startup,code,date in [("mission",mission.get("startup",{}),mission_worker,mission["compatibilityDate"]),
                                    ("frontend",frontend_startup,worker,manifest["requiredMetadata"]["compatibility_date"])]:
        if (startup.get("format")!="tensorarchitect-actual-workerd-startup" or startup.get("status")!="passed"
            or startup.get("workerSHA256")!=sha(code) or startup.get("workerBytes")!=len(code)
            or startup.get("compatibilityDate")!=date or startup.get("cloudflareBaseClasses")!="native-unmodified"
            or startup.get("inheritedEnvironment") is not False or startup.get("outboundNetwork")!="denied"):
            raise ValueError(label+" is missing actual source-bound workerd startup evidence")
    if frontend_startup.get("deploymentProfile")!="public": raise ValueError("Public frontend startup evidence required")
    output.mkdir(parents=True)
    archive=output/"cloudflare-assets.zip"
    index=[]
    with zipfile.ZipFile(archive,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for item,file in files:
            info=zipfile.ZipInfo(item["route"][1:],(2026,12,8,0,0,0))
            info.compress_type=zipfile.ZIP_DEFLATED
            info.external_attr=0o100644 << 16
            z.writestr(info,file.read_bytes())
    with archive.open("rb") as stream, zipfile.ZipFile(archive) as z:
        if z.testzip() is not None: raise ValueError("ZIP CRC failure")
        for (item,file),info in zip(files,z.infolist(),strict=True):
            if info.filename!=item["route"][1:]: raise ValueError("ZIP order changed")
            stream.seek(info.header_offset)
            header=stream.read(30)
            if header[:4]!=b"PK\x03\x04": raise ValueError("Bad ZIP local header")
            name_len,extra_len=struct.unpack_from("<HH",header,26)
            payload=z.read(info)
            if len(payload)!=item["bytes"] or sha(payload)!=item["sha256"]: raise ValueError("ZIP member differs from verified asset")
            index.append({**item,"zipEntry":info.filename,"compression":info.compress_type,
                          "crc32":f"{info.CRC:08x}","dataOffset":info.header_offset+30+name_len+extra_len,
                          "compressedBytes":info.compress_size})
    for original,name in [(cloud/"deployment-manifest.json","deployment-manifest.json"),(cloud/"asset-manifest.json","asset-manifest.json"),(ROOT/"build/release-receipt.json","release-receipt.json"),(ROOT/"build/mission/manifest.json","mission-manifest.json")]:
        shutil.copyfile(original,output/name)
    write_json(output/"relay-manifest.json",{"deploymentManifest":manifest,"assetManifest":{"manifest":registered},"missionManifest":mission,"assetManifestSHA256":sha((cloud/"asset-manifest.json").read_bytes())})
    (output/"cloudflare-worker.js").write_bytes(worker)
    (output/"mission-worker.js").write_bytes(mission_worker)
    write_json(output/"frontend-startup-validation.json",frontend_startup)
    record={"format":"tensorarchitect-cloudflare-publish-index","schemaVersion":1,
            "sourceRevision":manifest["release"]["sourceRevision"],"releaseId":manifest["release"]["releaseId"],
            "applicationVersion":manifest["release"]["applicationVersion"],
            "archive":{"file":archive.name,"bytes":archive.stat().st_size,"sha256":sha(archive.read_bytes())},
            "files":index,"publicSourcesOnly":True,"customerSourceFilesIncluded":False,
            "workerDeployed":False}
    write_json(output/"publish-index.json",record)
    checks={}
    for file in output.iterdir():
        if file.is_file(): checks[file.name]={"bytes":file.stat().st_size,"sha256":sha(file.read_bytes())}
    write_json(output/"publish-checksums.json",checks)
    print(json.dumps({"status":"verified-deployment-package","assets":len(files),"bytes":sum(i["bytes"] for i,_ in files),
                      "sourceRevision":record["sourceRevision"],"releaseId":record["releaseId"],
                      "applicationVersion":record["applicationVersion"],"archive":record["archive"]}))
if __name__=="__main__": main()
