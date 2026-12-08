#!/usr/bin/env python3
"""Stage an already verified public release through a fixed GitHub OIDC relay."""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile

ROOT=Path(sys.argv[1])
ORIGIN="https://tensorarchitect-release-relay.cxs503.workers.dev"
SOURCE=os.environ["GITHUB_SHA"]
AUDIENCE="tensorarchitect-cloudflare-release"
USER_AGENT="TensorArchitect-Release-Stager/1.0 (+https://github.com/cxs503/TensorArchitect)"
TOKEN=None
TOKEN_AT=0
def identity():
    global TOKEN,TOKEN_AT
    if TOKEN and time.time()-TOKEN_AT<120:return TOKEN
    url=os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]+"&audience="+urllib.parse.quote(AUDIENCE,safe="")
    request=urllib.request.Request(url,headers={"Authorization":"Bearer "+os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"],"User-Agent":USER_AGENT})
    with urllib.request.urlopen(request,timeout=20) as response:TOKEN=json.load(response)["value"]
    TOKEN_AT=time.time()
    return TOKEN
def relay(name,value=None,retries=24):
    data=None if value is None else value if isinstance(value,bytes) else json.dumps(value,separators=(",",":")).encode()
    request=urllib.request.Request(ORIGIN+"/ci/"+SOURCE+"/"+name,data=data,method="GET" if value is None else "POST",
        headers={"Authorization":"Bearer "+identity(),"Content-Type":"application/octet-stream","User-Agent":USER_AGENT})
    for attempt in range(retries):
        request.headers["Authorization"]="Bearer "+identity()
        try:
            with urllib.request.urlopen(request,timeout=30) as response:return response.status,json.load(response)
        except urllib.error.HTTPError as error:
            if error.code in (409,503) and attempt+1<retries:
                try: detail=json.loads(error.read(4096)).get("error")
                except Exception: detail=None
                if detail in ("manifest_required","release_not_authorized"):
                    time.sleep(5)
                    continue
            raise RuntimeError("Release relay HTTP "+str(error.code)+" at "+name) from None
manifest=json.loads((ROOT/"deployment-manifest.json").read_text())
assets=json.loads((ROOT/"asset-manifest.json").read_text())
mission=json.loads((ROOT/"mission-manifest.json").read_text())
if manifest["release"]["sourceRevision"]!=SOURCE:raise RuntimeError("Source revision mismatch")
asset_digest=hashlib.sha256((ROOT/"asset-manifest.json").read_bytes()).hexdigest()
relay("manifest",(ROOT/"relay-manifest.json").read_bytes(),retries=180)
for name,record in [("cloudflare-worker.js",manifest["worker"]),("mission-worker.js",mission["worker"])]:
    data=(ROOT/name).read_bytes()
    if len(data)!=record["bytes"] or hashlib.sha256(data).hexdigest()!=record["sha256"]:raise RuntimeError("Compiled Worker mismatch")
    relay(name,data)
print(json.dumps({"status":"awaiting_operator_asset_session","sourceRevision":SOURCE,"releaseId":manifest["release"]["releaseId"]}),flush=True)
session=None
for attempt in range(180):
    status,value=relay("session")
    if status==200:session=value;break
    time.sleep(5)
if session is None:raise RuntimeError("Asset session was not authorized within 15 minutes")
if session.get("sourceRevision")!=SOURCE or session.get("releaseId")!=manifest["release"]["releaseId"] or session.get("assetManifestSHA256")!=asset_digest:raise RuntimeError("Asset session release identity mismatch")
account=session["accountId"]
if account!="d427178f587644e1d8c9632eee249803":raise RuntimeError("Unexpected deployment account")
value=session["result"]; token=value["jwt"]; buckets=value.get("buckets",[])
mapping={}
for entry in manifest["assets"]:mapping.setdefault(entry["hash"],entry)
wanted=[h for bucket in buckets for h in bucket]
if len(wanted)!=len(set(wanted)) or any(h not in mapping for h in wanted):raise RuntimeError("Session does not match verified manifest")
completion=token if not buckets else None
with zipfile.ZipFile(ROOT/"cloudflare-assets.zip") as archive:
    for bucket in buckets:
        boundary="ta-release-"+uuid.uuid4().hex; parts=[]
        for h in bucket:
            entry=mapping[h];data=archive.read(entry["route"][1:])
            if len(data)!=entry["bytes"] or hashlib.sha256(data).hexdigest()!=entry["sha256"]:raise RuntimeError("Archive content does not match manifest")
            parts.append(("--"+boundary+'\r\nContent-Disposition: form-data; name="'+h+'"; filename="'+h+'"\r\nContent-Type: '+entry["mime"]+'\r\n\r\n').encode())
            parts.append(base64.b64encode(data));parts.append(b"\r\n")
        parts.append(("--"+boundary+"--\r\n").encode())
        request=urllib.request.Request("https://api.cloudflare.com/client/v4/accounts/"+account+"/workers/assets/upload?base64=true",data=b"".join(parts),method="POST",
            headers={"Authorization":"Bearer "+token,"Content-Type":"multipart/form-data; boundary="+boundary,"User-Agent":USER_AGENT})
        try:
            with urllib.request.urlopen(request,timeout=90) as response:result=json.load(response)
        except urllib.error.HTTPError as error:raise RuntimeError("Asset upload HTTP "+str(error.code)) from None
        if result.get("success") is not True:raise RuntimeError("Asset API rejected a bucket")
        if result.get("result",{}).get("jwt"):completion=result["result"]["jwt"]
        print(json.dumps({"uploadedAssets":len(bucket)}),flush=True)
        del parts,request
if not completion:raise RuntimeError("No asset completion token")
relay("completion",{"jwt":completion,"sourceRevision":SOURCE,"releaseId":manifest["release"]["releaseId"],
                    "assetManifestSHA256":asset_digest,"uploadedAssets":len(wanted),"registeredAssets":len(manifest["assets"])})
print(json.dumps({"status":"assets-staged-awaiting-operator-worker-publication","sourceRevision":SOURCE,"releaseId":manifest["release"]["releaseId"],"assetsUploaded":len(wanted)}),flush=True)
