"""Selected two-room finish receipt. Read-only; no engineering approval.
Reject group ambiguity rather than guessing multiple segments of one host.
"""
import csv, math, json
from collections import defaultdict
import ezdxf
import numpy as np
from receive_authored_combined_finishes import area, coords, validate_room
from receive_shared_opening_finishes import digest, check

TOL = 1e-7
ROLES = ('floor','ceiling','wall','skirting','reveal')
FIELDS = ['spaceId','levelId','role','wallId','side','edge','unit','areaM2','amount','rateValue','rateSource','rateRegion','rateDate','measurementSource','currency','projectSHA256','optionsSHA256']
GEO_FIELDS = ['id','room','host','opening','edge','role','category','areaM2','projectSHA256','optionsSHA256']
APP = 'TA_JOINT_FINISH_RECEIPT'

def need(cond, msg):
    if not cond: raise ValueError(msg)
def num(x):
    y=float(x); need(math.isfinite(y),'nonfinite number'); return y
def near(a,b,msg):
    need(abs(num(a)-num(b))<TOL,msg)
def load(path,fields):
    with open(path,newline='',encoding='utf-8') as f:
        r=csv.DictReader(f); need(r.fieldnames==fields,'unexpected columns'); rows=list(r)
    need(all(None not in x and all(v is not None for v in x.values()) for x in rows),'malformed CSV row');return rows

def export_rows(case,path):
    r=case['result'];p=case['p'];o=case['options'];sha=digest(p);opt=digest(o)
    with open(path,'w',newline='',encoding='utf-8') as f:
        w=csv.DictWriter(f,FIELDS);w.writeheader()
        for l in r['lines']:
            rate=l['rate'] or {}; row={k:l.get(k,'') for k in FIELDS}
            row.update(rateValue=rate.get('value',''),rateSource=rate.get('source',''),rateRegion=rate.get('region',''),rateDate=rate.get('date',''),currency=r['currency'],projectSHA256=sha,optionsSHA256=opt)
            w.writerow(row)

def receive(case,cad,geometry,budget):
    p,o,r=case['p'],case['options'],case['result']; sha=digest(p);opt=digest(o)
    need(r['projectSHA256']==sha and r['optionsSHA256']==opt and r['projectRevision']==p['revision'],'stale result')
    need(len(o['rooms'])==2 and len(r['measurements'])==2,'two rooms required')
    selected={s['spaceId']:s for s in o['rooms']};need(len(selected)==2,'duplicate room')
    # Reuse the independent room receiver on every standalone readback. Do not
    # trust the delivered geometry table as the reference for identity or shape.
    if not __debug__:
        raise RuntimeError('independent room assertions must be enabled')
    measured_reference={}; received_rooms=set()
    for m in r['measurements']:
        need(len(m['rooms'])==1,'ambiguous room measurement')
        rid=m['rooms'][0]['spaceId'];need(rid in selected and rid not in received_rooms,'duplicate/unselected room measurement');received_rooms.add(rid)
        sel=selected[rid]
        need(m['projectSHA256']==sha and m['optionsSHA256']==digest(sel),'stale room measurement')
        try:
            reference,_,_=validate_room({'p':p,'options':sel,'result':m})
        except AssertionError as exc:
            raise ValueError('independent room geometry/quantity validation failed') from exc
        for row in reference:
            need(row['id'] not in measured_reference,'duplicate measured reference ID')
            measured_reference[row['id']]=row
    need(received_rooms==set(selected),'missing room measurement')
    table={}; gs=load(geometry,GEO_FIELDS)
    for g in gs:
        need(g['id'] not in table,'duplicate geometry ID');table[g['id']]=g
    doc=ezdxf.readfile(cad);audit=doc.audit();need(not audit.errors and not audit.fixes and doc.units==6,'CAD audit/units')
    seen=set(); measured_seen=set(); quantities=defaultdict(float); elevations=defaultdict(list); diagnostic={}
    for e in doc.modelspace().query('3DFACE'):
        tags=[x.value for x in e.get_xdata(APP)];need(len(tags)==9,'invalid CAD tags');key=tags[0]
        need(key in table and key not in seen,'missing/duplicate geometry');seen.add(key);g=table[key]
        need(tags==[g[k] for k in GEO_FIELDS[:7]]+[sha,opt] and g['projectSHA256']==sha and g['optionsSHA256']==opt,'geometry binding')
        xyz=coords(e); a=area(xyz);near(a,g['areaM2'],'geometry area mismatch')
        if g['category']=='measured':
            need(g['room'] in selected and g['role'] in ROLES and e.dxf.layer==g['role'].upper(),'invalid measured layer')
            need(key in measured_reference,'unknown measured face');ref_row=measured_reference[key];measured_seen.add(key)
            need(all(g[k]==ref_row[k] for k in ('room','host','opening','edge','role')),'measured geometry provenance mismatch')
            need(float(np.max(abs(xyz-np.asarray(ref_row['vertices']))))<TOL,'measured geometry coordinates mismatch')
            near(a,ref_row['areaM2'],'measured reference area mismatch')
            quantities[(g['room'],g['host'],g['role'])]+=a
            if g['role'] in ('floor','ceiling'):
                elevations[(g['room'],g['role'])].extend(float(v[2]) for v in xyz)
        else:
            need(g['category']=='coordination-only' and e.dxf.layer=='CHECK_'+g['role'].upper(),'invalid diagnostic layer')
            diagnostic[key]=(g,xyz,a)
    need(seen==set(table),'missing CAD geometry')
    need(measured_seen==set(measured_reference),'missing measured reference geometry')
    expected={}; roomlevel={x['id']:x['levelId'] for x in p['bim']['authoring']['rooms']}
    for m in r['measurements']:
        need(len(m['rooms'])==1,'ambiguous room measurement'); q=m['rooms'][0];rid=q['spaceId'];s=selected[rid];lv=roomlevel[rid]
        need(m['projectSHA256']==sha and m['optionsSHA256']==digest(s),'stale room measurement')
        for role in ('floor','ceiling'):
            f=s[role]; expected[(rid,'',role)]=(lv,'','',f['rate'],f['measurementSource'])
        sels={(v['wallId'],v['side']):v for v in s['selections']};need(len(sels)==len(s['selections']),'ambiguous wall selection')
        for d in q['wall']['details']:
            host=d['wallId'];side=d['side'];sel=sels[(host,side)]
            for role in ('wall','skirting','reveal'):
                k=(rid,host,role);need(k not in expected,'ambiguous repeated host segment');expected[k]=(lv,side,d['edge'],sel['rates'][role],sel['measurementSource'])
    rows=load(budget,FIELDS); seen=set();subtotal=0.;max_area=max_money=0.;unpriced=0
    for row in rows:
        rid,host,role=row['spaceId'],row['wallId'],row['role'];k=(rid,host,role)
        need(k in expected and k not in seen,'unexpected/duplicate budget identity');seen.add(k)
        lv,side,edge,rate,source=expected[k]
        need((row['levelId'],row['side'],row['edge'],row['unit'],row['measurementSource'],row['currency'],row['projectSHA256'],row['optionsSHA256'])==(lv,side,edge,'m2',source,selected[rid]['currency'],sha,opt),'budget provenance mismatch')
        a=quantities.get((rid,host or rid,role),0.);near(a,row['areaM2'],'per-object quantity mismatch');max_area=max(max_area,abs(a-num(row['areaM2'])))
        if rate is None:
            need(all(row[x]=='' for x in ('rateValue','rateSource','rateRegion','rateDate')),'missing price disguised')
            if host and a==0:
                need(row['amount']!='' and num(row['amount'])==0,'zero-quantity unquoted wall role must have zero amount')
            else:
                need(row['amount']=='','positive or horizontal missing price disguised');unpriced+=1
        else:
            near(row['rateValue'],rate['value'],'rate mismatch');need((row['rateSource'],row['rateRegion'],row['rateDate'])==(rate['source'],rate['region'],rate['date']),'rate provenance mismatch')
            amount=a*num(rate['value']);near(row['amount'],amount,'line amount mismatch');max_money=max(max_money,abs(amount-num(row['amount'])));subtotal+=amount
    need(seen==set(expected),'missing budget row')
    need(set(quantities)<= {(rid,host or rid,role) for rid,host,role in expected},'unpriced geometry group missing')
    near(subtotal,r['knownSubtotal'],'subtotal mismatch')
    # Independently recover gate conditions, not merely the reported subtotal.
    levels={x['id']:x for x in p['levels']}; heights={}
    for rid,s in selected.items():
        base=num(levels[roomlevel[rid]]['elevation']); z={}
        for role in ('floor','ceiling'):
            points=elevations[(rid,role)]; need(bool(points),'missing horizontal CAD faces')
            z[role]=points[0]
            for point in points: near(point,base+num(s[role]['offsetM']),'horizontal CAD elevation mismatch')
        heights[rid]=z['ceiling']-z['floor']
        # Use the declared kernel's strict 1e-9 boundary band on the exact
        # design offsets (avoid cancellation at large world elevations).
        near(heights[rid],num(s['ceiling']['offsetM'])-num(s['floor']['offsetM']),'CAD clear-height mismatch')
    height_complete=all(num(s['ceiling']['offsetM'])-num(s['floor']['offsetM'])-num(s['requiredClearHeightM'])>1e-9 for s in selected.values())
    ref=check(p,[m['rooms'][0]['wall'] for m in r['measurements']],o['openingId'])
    need(set(diagnostic)=={q['id'] for q in ref['rows']},'diagnostic coverage identity mismatch')
    for q in ref['rows']:
        g,xyz,a=diagnostic[q['id']]
        need((g['host'],g['opening'],g['edge'],g['role'])==(q['wallId'],q['openingId'],q['edge'],q['status']),'diagnostic coverage provenance mismatch')
        need(set(g['room'].split('|'))==set(q['roomIds'].split('|')),'diagnostic coverage owner mismatch')
        need(float(np.max(abs(xyz-np.asarray(q['vertices']))))<TOL,'diagnostic coverage coordinates mismatch')
        near(a,q['areaM2'],'diagnostic coverage area mismatch')
    coverage_complete=ref['receivingComplete']; price_complete=unpriced==0
    for field,expected_flag in [('heightComplete',height_complete),('coverageComplete',coverage_complete),('priceComplete',price_complete)]:
        need(r.get(field) is expected_flag,'inconsistent '+field)
    eligible=height_complete and coverage_complete and price_complete
    need('coordinatedSelectedScopeTotal' in r,'missing coordinated total field')
    if eligible:
        need(r['coordinatedSelectedScopeTotal'] is not None,'missing eligible total');near(r['coordinatedSelectedScopeTotal'],subtotal,'coordinated total mismatch')
    else:need(r['coordinatedSelectedScopeTotal'] is None,'ineligible coordinated total')
    # This is a selected-scope receipt, not a full budget or independent engineering approval.
    need(r['wholeProjectBudget'] is None and r['engineeringApproved'] is False and r.get('readyForConstruction') is False,'invalid approval status')
    return dict(lines=len(rows),measuredGroups=len(quantities),unpricedLines=unpriced,knownSubtotal=subtotal,maxAreaErrorM2=max_area,maxAmountError=max_money,clearHeightByRoomM=heights,heightComplete=height_complete,coverageComplete=coverage_complete,priceComplete=price_complete,coordinatedSelectedScopeTotal=subtotal if eligible else None)
