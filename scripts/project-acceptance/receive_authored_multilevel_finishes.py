"""Selected multilevel candidate receiver. Reuse independently checked per-level outputs; no whole-building approval."""
import csv,json,sys,hashlib
from pathlib import Path
import numpy as np,ezdxf
from receive_authored_joint_combined_finishes import run as receive_pair,APP as PAIR_APP
from receive_authored_combined_finishes import coords
from receive_shared_opening_finishes import digest
from joint_finish_budget_receipt import FIELDS
APP='TA_MULTILEVEL_FINISH'; TOL=1e-7

def need(ok,msg):
    if not ok:raise ValueError(msg)
def audit_book(out,p):
    index=out/'BIM-drawings-index.json'
    if not index.exists():return []
    book=json.loads(index.read_text());need(book['projectId']==p['id'] and book['projectRevision']==p['revision'],'book version mismatch')
    allowed={p['id'],*[l['id'] for l in p['levels']]};result=[]
    for sheet in book['sheets']:
        source=out/sheet['dxf'];d=ezdxf.readfile(source)
        def witness(doc):
            audit=doc.audit();need(doc.units==4 and not audit.errors and not audit.fixes,'book DXF audit')
            seen=set();records=[]
            for e in doc.modelspace():
                if e.has_xdata('TA_BIM'):
                    values=[t.value for t in e.get_xdata('TA_BIM') if t.code==1000];tags=dict(v.split('=',1) for v in values if '=' in v)
                    need(tags.get('projectId')==p['id'] and tags.get('viewId')==sheet['id'],'book entity binding')
                    if tags.get('objectId'):seen.add(tags['objectId'])
                    records.append((e.dxftype(),e.dxf.layer,values,str(e.dxf.get('start',None)) if e.dxftype()=='LINE' else '',str(e.dxf.get('end',None)) if e.dxftype()=='LINE' else ''))
            need(set(sheet['objectIds']).issubset(seen) and seen-set(sheet['objectIds'])<=allowed,'book object coverage')
            return records
        before=witness(d);d.modelspace().add_text('SYNTHETIC REVIEW',dxfattribs={'height':100});target=source.with_name(source.stem+'-review.dxf');d.saveas(target);need(witness(ezdxf.readfile(target))==before,'book identity or line geometry changed');result.append({'sheet':sheet['id'],'declaredObjects':len(sheet['objectIds']),'taggedEntities':len(before)})
    return result

def receive(case,out):
    p,o,r=case['p'],case['options'],case['result'];sha=digest(p);opt=digest(o)
    need(r['projectSHA256']==sha==o['expectedProjectSHA256'] and r['optionsSHA256']==opt and r['projectRevision']==p['revision']==o['expectedRevision'],'stale model/result');need(r['wholeProjectBudget'] is None and r['engineeringApproved'] is False and r['readyForConstruction'] is False,'invalid approval')
    need(len(o['pairs'])==len(r['results'])>0,'pair coverage mismatch');out.mkdir(parents=True,exist_ok=True)
    doc=ezdxf.new('R2013');doc.units=6;doc.appids.new(APP);expected={};levels=[];rooms=set();rows=[];receipts=[]
    for pair,result in zip(o['pairs'],r['results']):
        ids=[x['spaceId'] for x in pair['rooms']];need(len(ids)==2 and len(set(ids))==2 and not rooms.intersection(ids),'repeated room');rooms.update(ids)
        lv=result['levelId'];need(lv not in levels and all(any(x['id']==rid and x['levelId']==lv for x in p['bim']['authoring']['rooms']) for rid in ids),'level mapping mismatch');levels.append(lv)
        sub=out/lv;s=receive_pair({'name':case['name'],'p':p,'options':pair,'result':result},sub);receipts.append(s)
        with (sub/'budget.csv').open(newline='') as f:
            for row in csv.DictReader(f):need(row['levelId']==lv and row['spaceId'] in ids,'budget identity mismatch');rows.append({**row,'multilevelOptionsSHA256':opt})
        for e in ezdxf.readfile(sub/'joint.dxf').modelspace().query('3DFACE'):
            tags=[x.value for x in e.get_xdata(PAIR_APP)];key=tags[0];need(key not in expected,'duplicate CAD face');layer=e.dxf.layer
            if layer not in doc.layers:doc.layers.new(layer)
            xyz=coords(e);values=tags+[lv,opt,str(p['revision'])];expected[key]=(xyz,values,layer);new=doc.modelspace().add_3dface(xyz.tolist(),dxfattribs={'layer':layer});new.set_xdata(APP,[(1000,v) for v in values])
    need(levels==r['selectedLevels'] and rooms==set(r['selectedRooms']),'selected coverage mismatch');need(len(rows)==len(r['lines']),'aggregate row mismatch')
    total=sum(float(x['amount']) for x in rows if x['amount']!='');need(abs(total-r['knownSubtotal'])<TOL,'aggregate subtotal mismatch');eligible=all(x['coordinatedTotal'] is not None for x in receipts);need((r['selectedScopeTotal'] is not None)==eligible,'aggregate gate mismatch');need(not eligible or abs(r['selectedScopeTotal']-total)<TOL,'aggregate total mismatch')
    with (out/'multilevel-budget.csv').open('w',newline='') as f:w=csv.DictWriter(f,FIELDS+['multilevelOptionsSHA256']);w.writeheader();w.writerows(rows)
    def reopen(path):
        d=ezdxf.readfile(path);audit=d.audit();need(d.units==6 and not audit.errors and not audit.fixes,'DXF audit or units');seen=set()
        for e in d.modelspace().query('3DFACE'):
            tags=[x.value for x in e.get_xdata(APP)];key=tags[0];need(key in expected and key not in seen,'missing or duplicated face');seen.add(key);xyz,v,layer=expected[key];need(tags==v and e.dxf.layer==layer and float(np.max(abs(coords(e)-xyz)))<TOL,'coordinate or identity changed')
        need(seen==set(expected),'missing face');return d
    path=out/'multilevel.dxf';doc.saveas(path);d=reopen(path);d.modelspace().add_text('SYNTHETIC SELECTED FINISH REVIEW',dxfattribs={'height':.1});review=out/'multilevel-review.dxf';d.saveas(review);d=reopen(review)
    e=next(x for x in d.modelspace().query('3DFACE') if [v.value for v in x.get_xdata(APP)][9]==levels[-1]);e.translate(0,0,.01);bad=out/'multilevel-shifted.dxf';d.saveas(bad)
    try:reopen(bad)
    except ValueError:pass
    else:raise ValueError('shifted floor falsely accepted')
    book=audit_book(out,p)
    files=[{'name':str(f.relative_to(out)),'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in sorted(out.glob('*')) if f.is_file() and f.name not in ('multilevel-shifted.dxf','multilevel-receipt.json')]
    report={'projectSHA256':sha,'optionsSHA256':opt,'projectRevision':p['revision'],'levels':levels,'roomCount':len(rooms),'faces':len(expected),'budgetRows':len(rows),'knownSubtotal':total,'selectedScopeTotal':r['selectedScopeTotal'],'wholeProjectBudget':None,'engineeringApproved':False,'normalCombinedDXF':2,'shiftedRejected':1,'pairReceipts':receipts,'bookReceipt':book,'files':files};(out/'multilevel-receipt.json').write_text(json.dumps(report,indent=2));return report
if __name__=='__main__':
    cases=json.loads(Path(sys.argv[1]).read_text());out=Path(sys.argv[2]);reports=[receive(c,out/c['name']) for c in cases];(out/'multilevel-summary.json').write_text(json.dumps(reports,indent=2));print([(r['projectRevision'],r['faces'],r['budgetRows'],r['knownSubtotal'],r['selectedScopeTotal']) for r in reports])
