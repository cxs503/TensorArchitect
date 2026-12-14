"""Independent receiving of public synthetic joint combined room finishes.
Reuses per-room and shared-door geometry witnesses; emits one version-bound
CAD review with separate diagnostic layers, never adds diagnostic areas to budget.
"""
import csv,json,sys
from pathlib import Path
import ezdxf,numpy as np
from receive_authored_combined_finishes import run as room_run,area,coords,close,APP as ROOM_APP
from receive_shared_opening_finishes import check,digest
from joint_finish_budget_receipt import export_rows, receive as receive_budget
TOL=1e-7
APP='TA_JOINT_FINISH_RECEIPT'
ROLES=('floor','ceiling','wall','skirting','reveal')

def run(case,out):
    p,o,r=case['p'],case['options'],case['result'];out.mkdir(parents=True,exist_ok=True)
    sha=digest(p);opt=digest(o);assert r['projectSHA256']==sha and r['optionsSHA256']==opt
    rooms=[];rows=[];summaries=[]
    for sel,m in zip(o['rooms'],r['measurements']):
        sub=out/sel['spaceId'];sub.mkdir(exist_ok=True)
        s=room_run({'name':case['name'],'p':p,'options':sel,'result':m},sub);summaries.append(s)
        d=ezdxf.readfile(sub/(s['case']+'.dxf'));rooms.append(m['rooms'][0]['wall']);sel_sha=digest(sel)
        for e in d.modelspace().query('3DFACE'):
            tags=[x.value for x in e.get_xdata(ROOM_APP)];key,rid,host,opening,edge,source_sha,source_opt=tags
            assert source_sha==sha and source_opt==sel_sha
            rows.append(dict(id=key,room=rid,host=host,opening=opening,edge=edge,role=e.dxf.layer.lower(),category='measured',vertices=coords(e).tolist(),areaM2=area(coords(e))))
    ref=check(p,rooms,o['openingId']);j=r['sharedDoor'];assert ref['receivingComplete']==j['coverageComplete']==r['coverageComplete']
    assert len(ref['rows'])==len(j['rows'])
    coorderr=0.;areaerr=0.
    for a,b in zip(j['rows'],ref['rows']):
        assert all(a[k]==b[k] for k in ('id','wallId','openingId','edge','status'));assert set(a['roomIds'])==set(b['roomIds'].split('|'))-{''}
        delta=float(np.max(abs(np.array(a['vertices'])-np.array(b['vertices']))));assert delta<TOL;coorderr=max(coorderr,delta);close(a['areaM2'],b['areaM2']);areaerr=max(areaerr,abs(a['areaM2']-b['areaM2']))
        rows.append(dict(id=a['id'],room='|'.join(a['roomIds']),host=a['wallId'],opening=a['openingId'],edge=a['edge'],role=a['status'],category='coordination-only',vertices=a['vertices'],areaM2=a['areaM2']))
    for a,b in zip(j['stats'],ref['stats']):
        assert a['edge']==b['edge'];[close(a[k],b[k]) for k in ('totalM2','selectedM2','unassignedM2','overlapM2')]
    for q in r['quantities']:close(q['areaM2'],sum(x['areaM2'] for x in rows if x['category']=='measured' and x['role']==q['role']))
    independent_total=sum(s['subtotalCNY'] for s in summaries);close(r['knownSubtotal'],independent_total);close(sum(l['amount'] for l in r['lines'] if l['amount'] is not None),independent_total)
    unpriced=sum(s['unpricedLines'] for s in summaries);assert len(r['unpriced'])==unpriced and r['priceComplete']==(unpriced==0)
    eligible=ref['receivingComplete'] and unpriced==0 and all(s['heightStatus']=='above-target' for s in summaries);assert eligible==(r['coordinatedSelectedScopeTotal'] is not None)
    if eligible:close(r['coordinatedSelectedScopeTotal'],independent_total)
    doc=ezdxf.new('R2013');doc.units=6;doc.appids.new(APP);msp=doc.modelspace();layers={x['role'].upper() if x['category']=='measured' else 'CHECK_'+x['role'].upper() for x in rows}
    for layer in layers:doc.layers.new(layer)
    keys=['id','room','host','opening','edge','role','category'];byid={x['id']:x for x in rows};assert len(byid)==len(rows)
    for x in rows:
        layer=x['role'].upper() if x['category']=='measured' else 'CHECK_'+x['role'].upper();e=msp.add_3dface(x['vertices'],dxfattribs={'layer':layer});e.set_xdata(APP,[(1000,x[k]) for k in keys]+[(1000,sha),(1000,opt)])
    with (out/'geometry.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,keys+['areaM2','projectSHA256','optionsSHA256']);w.writeheader();w.writerows({**{k:x[k] for k in keys+['areaM2']},'projectSHA256':sha,'optionsSHA256':opt} for x in rows)
    export_rows(case,out/'budget.csv')
    table={x['id']:x for x in csv.DictReader((out/'geometry.csv').open())}
    def receive(path):
        nonlocal coorderr,areaerr
        d=ezdxf.readfile(path);audit=d.audit();assert not audit.errors and not audit.fixes and d.units==6;seen=set()
        for e in d.modelspace().query('3DFACE'):
            tags=[x.value for x in e.get_xdata(APP)];key=tags[0];assert key not in seen;seen.add(key);t=table[key];x=byid[key];assert tags==[t[k] for k in keys]+[sha,opt];assert e.dxf.layer==(t['role'].upper() if t['category']=='measured' else 'CHECK_'+t['role'].upper());delta=float(np.max(abs(coords(e)-np.array(x['vertices']))));assert delta<TOL;coorderr=max(coorderr,delta);delta=abs(area(coords(e))-float(t['areaM2']));assert delta<TOL;areaerr=max(areaerr,delta)
        assert seen==set(byid);return d
    path=out/'joint.dxf';doc.saveas(path);d=receive(path);d.modelspace().add_text('PUBLIC SYNTHETIC REVIEW ONLY - CHECK layers not priced',dxfattribs={'height':.1});review=out/'joint-review.dxf';d.saveas(review);d=receive(review)
    first=next(iter(d.modelspace().query('3DFACE')));first.dxf.vtx0=first.dxf.vtx0+(0,0,.01);bad=out/'joint-tampered.dxf';d.saveas(bad)
    try:receive(bad)
    except AssertionError:pass
    else:raise AssertionError('tampered joint drawing accepted')
    budget_receipt=receive_budget(case,path,out/'geometry.csv',out/'budget.csv')
    return {'budgetReceipt':budget_receipt,'case':out.name,'measuredFaces':sum(x['category']=='measured' for x in rows),'diagnosticFaces':len(ref['rows']),'budgetLines':len(r['lines']),'knownSubtotal':r['knownSubtotal'],'coordinatedTotal':r['coordinatedSelectedScopeTotal'],'gapM2':sum(s['unassignedM2'] for s in ref['stats']),'overlapM2':sum(s['overlapM2'] for s in ref['stats']),'maxAreaErrorM2':max(areaerr,*[s['maxAreaErrorM2'] for s in summaries]),'maxCoordinateErrorM':max(coorderr,*[s['maxCoordErrorM'] for s in summaries]),'normalDXFPassed':6,'tamperedRejected':3}
if __name__=='__main__':
    out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True);result=[]
    for i,case in enumerate(json.loads(Path(sys.argv[1]).read_text())):result.append(run(case,out/f'{i:02d}-{case["name"]}-rev{case["p"]["revision"]}'))
    summary={'cases':result,**{k:sum(x[k] for x in result) for k in ('measuredFaces','diagnosticFaces','budgetLines','normalDXFPassed','tamperedRejected')},**{k:max(x[k] for x in result) for k in ('maxAreaErrorM2','maxCoordinateErrorM')}};(out/'summary.json').write_text(json.dumps(summary,indent=2));print(json.dumps(summary,indent=2))
