"""Read the actual beam, section sheet and fee worksheet from the received CTR archive."""
import argparse
import ast
from hashlib import sha256
import importlib.util
from io import BytesIO
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET
from zipfile import ZipFile

import ezdxf

root = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location("project_reader", root/"scripts/project-acceptance/cobie-component-readback.py")
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)
OBJECT = "CTR-SOUTH-LINTEL"
NS = {"table":"urn:oasis:names:tc:opendocument:xmlns:table:1.0",
      "office":"urn:oasis:names:tc:opendocument:xmlns:office:1.0",
      "text":"urn:oasis:names:tc:opendocument:xmlns:text:1.0"}

def close(value, target):
    if not math.isclose(value,target,rel_tol=1e-9,abs_tol=1e-9):
        raise ValueError(f"Expected {target}, found {value}")

def rectangle(drawing, layer):
    poly, = drawing.modelspace().query(f'LWPOLYLINE[layer=="{layer}"]')
    assert poly.closed and poly.dxf.elevation==0 and poly.dxf.extrusion.isclose((0,0,1))
    points=list(poly.get_points("xyb"))
    assert len(points)==4 and not any(b for x,y,b in points)
    xs,ys=sorted({x for x,y,b in points}),sorted({y for x,y,b in points})
    assert len(xs)==len(ys)==2 and len({(x,y) for x,y,b in points})==4
    for (x1,y1,_),(x2,y2,_) in zip(points,points[1:]+points[:1]):
        assert (x1==x2)!=(y1==y2)
    return xs[1]-xs[0],ys[1]-ys[0]

def read_stage(archive, files, dossier, stage):
    names=[stage+"-data.py",stage+"-gravity-model.json",stage+"-lintel-section.dxf",stage+"-gravity-results.json"]
    docs=[reader.choose(files,name,Path(name).suffix) for name in names]
    code,model_raw,dxf,results=[reader.verified_bytes(archive,d) for d in docs]
    refs={d["documentId"] for d in docs}
    review,=[r for r in dossier["reviews"] if r["taskId"]=="structure.members" and refs<=set(r["documentIds"])]
    model=json.loads(model_raw)
    assert model["basis"]["sourceDocumentHash"]==sha256(code).hexdigest() and model["units"]["length"]=="m"
    with TemporaryDirectory() as tmp:
        path=Path(tmp)/"section.dxf";path.write_bytes(dxf);drawing=ezdxf.readfile(path)
        audit=drawing.audit();assert not audit.errors and not audit.fixes and drawing.units==6
        length,height=rectangle(drawing,"BEAM");width,depth=rectangle(drawing,"CROSS_SECTION");close(depth,height)
        supports=drawing.modelspace().query('LINE[layer=="SUPPORT_CENTRES"]');assert len(supports)==2
        close(abs(supports[0].dxf.start.x-supports[1].dxf.start.x),length)
    nodes={node["id"]:node["position"] for node in model["nodes"]}
    sections={s["id"]:s for s in model["sections"]}
    intervals=[];member_volume=0
    for m in model["members"]:
        assert m["objectId"]==OBJECT
        a,b=nodes[m["from"]],nodes[m["to"]];assert a[1:]==b[1:]
        intervals.append(sorted([a[0],b[0]]))
        area=sections[m["sectionId"]]["A"];close(area,width*depth)
        member_volume+=math.dist(a,b)*area
    intervals.sort()
    for left,right in zip(intervals,intervals[1:]):close(left[1],right[0])
    close(intervals[-1][1]-intervals[0][0],length);close(member_volume,length*width*depth)
    assignments={x.targets[0].id:x.value for x in ast.parse(code).body if isinstance(x,ast.Assign) and isinstance(x.targets[0],ast.Name)}
    close(ast.literal_eval(assignments["hBeam"]),depth)
    assert ast.unparse(assignments["wallHeight"])=="6 * ft2m"
    wall_height=6*ast.literal_eval(assignments["ft2m"])
    gen=reader.choose(files,'lintel-model_gen.py','.py')
    formula=reader.verified_bytes(archive,gen).decode()
    assert 'selfW_wall=(wallHeight-hBeam)*concrete.density()*grav*wallTh' in formula
    return {"stage":stage,"historicalSourceRevision":review["sourceRevision"],"reviewId":review["id"],
            "originals":[{k:d[k] for k in ("documentId","originalName","sha256")} for d in docs],
            "members":len(intervals),"objectId":OBJECT,"lengthM":length,"widthM":width,"depthM":depth,
            "beamGrossM3":member_volume,"wallHeightBasisM":wall_height,"overwallLoadEquivalentM3":length*width*(wall_height-depth)}

def fee(archive,files):
    doc=reader.choose(files,"hours.ods",".ods")
    with ZipFile(BytesIO(reader.verified_bytes(archive,doc))) as book:
        xml=ET.fromstring(book.read('content.xml'))
    table=xml.find('.//table:table',NS)
    rows=table.findall('table:table-row',NS)
    row,=[row for row in rows if 'Lintels on basement walls' in ''.join(row.itertext())]
    rate_row,=[row for row in rows if 'Average Structural Billing Rate' in ''.join(row.itertext())]
    rate,=[float(c.get('{'+NS['office']+'}value')) for c in rate_row.findall('table:table-cell',NS) if c.get('{'+NS['office']+'}value')]
    assert rows.index(row)+1==4 and rows.index(rate_row)+1==18

    cells=row.findall('table:table-cell',NS);values=[c.get('{'+NS['office']+'}value') for c in cells]
    hours,amount=map(float,[v for v in values if v][-2:]);close(hours*rate,amount)
    return {"hours":hours,"rateUSDPerHour":rate,"historicalFeeUSD":amount,"source":doc["sha256"],"sheet":table.get('{'+NS['table']+'}name'),"rowDescription":"Lintels on basement walls",
            "cells":[{"text":"".join(c.itertext()),"value":v,"formula":c.get('{'+NS['table']+'}formula')} for c,v in zip(cells,values) if v or ''.join(c.itertext())],
            "assignedToSingleLintel":False}

def run(path):
    with reader.project_snapshot(path) as (archive,digest):
        dossier,docs=reader.read_documents(archive)
        stages=[read_stage(archive,docs,dossier,name) for name in ("initial","revised")]
        cost=fee(archive,docs)
    assert stages[0]["historicalSourceRevision"]<stages[1]["historicalSourceRevision"]<=dossier["sourceRevision"]
    close(sum(stages[0][k] for k in ('beamGrossM3','overwallLoadEquivalentM3')),sum(stages[1][k] for k in ('beamGrossM3','overwallLoadEquivalentM3')))
    return {"projectId":dossier["id"],"archiveSHA256":digest,"archiveSourceRevision":dossier["sourceRevision"],
            "stages":stages,"serviceEstimate":cost,"constructionUnitRate":None,"constructionCostDelta":None}

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("archive",type=Path)
    print(json.dumps(run(parser.parse_args().archive),ensure_ascii=False,indent=2))
