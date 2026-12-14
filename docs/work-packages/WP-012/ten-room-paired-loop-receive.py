import json, math, hashlib, csv, pathlib, itertools, copy
import numpy as np
from scipy.optimize import root
import ezdxf
P=pathlib.Path('new'); data=json.loads((P/'receipt.json').read_text()); model=data['scenarios'][0]['thermalInput']['loopInput']['project']; dem=json.load(open('output/receipt.json')); digest=hashlib.sha256((P/'receipt.json').read_bytes()).hexdigest(); checks=[]
def ck(a,b,label,rtol=1e-8,atol=1e-8):
    if not math.isclose(a,b,rel_tol=rtol,abs_tol=atol): raise AssertionError((label,a,b))
    checks.append(label)
def csvout(name,rows):
    with (P/name).open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
    with (P/name).open(encoding='utf-8-sig') as f: assert len(list(csv.DictReader(f)))==len(rows)
route={x['id']:x for x in data['routes']}; elements={x['id']:x for x in model['bim']['elements']}; elevations={x['id']:x['elevation'] for x in model['levels']};
for x in route.values():
    g=elements[x['id']]['geometry'];z=elevations[x['level']];assert elements[x['id']]['levelId']==x['level'];
    for key,pt in [('start',x['a']),('end',x['b'])]:
        for j,a in enumerate(g[key]):ck(a+(z if j==2 else 0),pt[j],'BIM route geometry')
    for field,k in [('width','w'),('height','h'),('wallThickness','t')]:ck(g[field],x[k],'BIM route section')
    l=math.dist(x['a'],x['b']);A=(x['w']-2*x['t'])*(x['h']-2*x['t']);D=2*A/(x['w']+x['h']-4*x['t']);ck(l,x['l'],'length');ck(A,x['A'],'area');ck(D,x['D'],'Dh');ck(x['rho']/(2*A*A)*(.02*l/D+x['kLocal']),x['K'],'geometry K')
summary=[];roomtable=[];componenttable=[];equipmenttable=[]
def K(g):return sum(x['lossK']*x['specificVolumeM3PerKgDryAir']**2 for x in g)
def state(t,rh):
    p=rh*610.94*math.exp(17.625*t/(243.04+t));w=.621945*p/(101325-p);return w,1006*t+w*(2501000+1860*t)
for case in data['scenarios']:
    sid=case['id'];raw=case['thermalInput']['loopInput'];r=case['solved']['results'];v=raw['fan']['specificVolumeM3PerKgDryAir']; curve=raw['fan']['curve'];
    for a,b in zip(curve,data['referenceCurve']):
        ck(a['flowM3S'],b['flowM3S']*case['speedRatio'],'affinity flow');ck(a['totalPressurePa'],b['totalPressurePa']*case['speedRatio']**2,'affinity pressure');ck(a['totalEfficiency'],b['totalEfficiency'],'affinity efficiency')
    ks=np.array([K(x['supply'])+K(x['return']) for x in raw['rooms']]);ke=K(raw['outdoor'])+K(raw['exhaust']);kr=K(raw['recirculation']);kc=sum(K(raw[g]) for g in ['commonSupply','commonReturn','internal']);
    def eq(x):
        m=x[:10];mo,mr,dp=x[10:];mt=sum(m);pf=np.interp(mt*v,[c['flowM3S'] for c in curve],[c['totalPressurePa'] for c in curve]);return np.r_[ks*m*abs(m)-dp,mt-mo-mr,ke*mo*abs(mo)-kr*mr*abs(mr),pf-kc*mt*abs(mt)-dp-ke*mo*abs(mo)]
    sol=root(eq,np.r_[[.12]*10,.7,.5,10],tol=1e-11);assert sol.success and max(abs(eq(sol.x)))<1e-7,sol.message
    m=sol.x[:10];mo,mr,dp=sol.x[10:];mt=sum(m);ck(mt,r['totalDryAirKgS'],'total mass');ck(mo,r['outdoorDryAirKgS'],'OA');ck(mr,r['recirculatedDryAirKgS'],'recirc');ck(dp,case['branchP'],'branch pressure');ck(mt*v,r['fan']['operatingPoint']['flowM3S'],'fan flow');
    drows={z['spaceId']:z for z in dem['results'][0 if 'BASE' in sid else 1]['rows']}; comps={z['objectId']:z for z in r['components']}
    for j,b in enumerate(raw['rooms']):
        z=r['roomRows'][j];rr=drows[z['spaceId']];ck(m[j],z['dryAirKgS'],'room mass');ck(m[j]*v,z['supplyFlowM3S'],'room supply');ck(m[j]*mo/mt,z['outdoorDryAirKgS'],'room outdoor');assert z['servicePassed'] and m[j]*v>=rr['minimumSupplyLPS']/1000 and m[j]*mo/mt>=rr['outdoorDryAirKgS'];
        roomtable.append(dict(scenario=sid,room=z['spaceId'],required_L_s=rr['minimumSupplyLPS'],solved_L_s=z['supplyFlowM3S']*1000,return_L_s=z['returnFlowM3S']*1000,outdoor_kg_s=z['outdoorDryAirKgS'],sensible_capacity_W=m[j]*dem['sensiblePerKg'],moisture_capacity_kg_s=m[j]*dem['moisturePerKg'],service_screen=True,installation_approved=False))
        for g in [b['supply'],b['return']]:
            for a in g:ck(m[j]*a['specificVolumeM3PerKgDryAir'],comps[a['objectId']]['flowM3S'],'component flow')
    for rr in drows.values():
        if rr['role']!='conditioned':roomtable.append(dict(scenario=sid,room=rr['spaceId'],required_L_s=None,solved_L_s=None,return_L_s=None,outdoor_kg_s=None,sensible_capacity_W=None,moisture_capacity_kg_s=None,service_screen=None,installation_approved=False))
    for z in r['components']:
        ck(z['lossK']*z['flowM3S']**2,z['lossPa'],'component loss');ck(z['inletPressurePa']-z['outletPressurePa'],z['lossPa'],'pressure walk');a=route.get(z['objectId']);componenttable.append(dict(scenario=sid,id=z['objectId'],path=z['path'],flow_L_s=z['flowM3S']*1000,pressure_loss_Pa=z['lossPa'],inlet_Pa=z['inletPressurePa'],outlet_Pa=z['outletPressurePa'],velocity_m_s=z['flowM3S']/a['A'] if a else None,loss_source=z['source']))
    ws,hs=state(14,.65);wr,hr=state(26,.55);wo,ho=state(32,.65);wm=(mo*wo+mr*wr)/mt;hm=(mo*ho+mr*hr)/mt;pv=101325*ws/(.621945+ws);l=math.log(pv/610.94);tc=243.04*l/(17.625-l);hc=1006*tc+ws*(2501000+1860*tc);cond=mt*(wm-ws);cool=mt*(hm-hc)-cond*4180*tc;heat=mt*(hs-hc);t=r['thermalDuty']['thermal'];ck(cool,t['coolingW'],'cooling',atol=1e-4);ck(heat,t['reheatW'],'reheat',atol=1e-4);ck(cond,t['condensateKgS'],'condensate');assert case['negative']['coilPassed']==False and case['negative']['staleRejected'] and case['negative']['fanUnder']=='requires-correction'
    op=r['fan']['operatingPoint'];summary.append(dict(scenario=sid,flow_L_s=op['flowM3S']*1000,pressure_Pa=op['fanTotalPressurePa'],speed_ratio=case['speedRatio'],shaft_W=op['shaftPowerW'],OA_fraction=mo/mt,cooling_W=t['coolingW'],reheat_W=t['reheatW'],condensate_kg_h=t['condensateKgS']*3600,independent_residual=float(max(abs(eq(sol.x)))),room_service_screens=10,unknown_rooms=12));
    for z in r['components']:
        if z['objectId'] not in route: equipmenttable.append(dict(scenario=sid,id=z['objectId'],path=z['path'],flow_L_s=z['flowM3S']*1000,loss_Pa=z['lossPa'],manufacturer=None,approval=False))
    equipmenttable.append(dict(scenario=sid,id=raw['fan']['objectId'],path='fan',flow_L_s=op['flowM3S']*1000,loss_Pa=-op['fanTotalPressurePa'],manufacturer=None,approval=False))
# Conservative axis-aligned candidate gross envelopes: not a coordinated design. Ignore direct endpoint contact only; report positive volume even if connected.
def envelope(a):
    p=np.array(a['a']);q=np.array(a['b']);i=int(np.argmax(abs(q-p)));assert sum(abs(q-p)>1e-9)==1
    half=np.array([a['w']/2,a['w']/2,a['h']/2]);half[i]=0
    if i==2: half[0]=a['w']/2;half[1]=a['h']/2
    return np.minimum(p,q)-half,np.maximum(p,q)+half
conflicts=[]
for a,b in itertools.combinations(data['routes'],2):
    lo,hi=envelope(a);ll,hh=envelope(b);delta=np.minimum(hi,hh)-np.maximum(lo,ll)
    if np.min(delta)>1e-8:conflicts.append(dict(a=a['id'],b=b['id'],system_a=a['system'],system_b=b['system'],overlap_m3=float(np.prod(delta)),cross_system=a['system']!=b['system']))
# Explicitly block geometry; no wall, support or firestop acceptance implied.
assert conflicts and not data['geometryAccepted']
quant=[dict(id=a['id'],system=a['system'],level=a['level'],length_m=a['l'],width_m=a['w'],height_m=a['h'],bare_wall_volume_m3=(a['w']*a['h']-a['A'])*a['l'],unit_price=None,approval=False) for a in route.values()]
for name,rows in [('system-duty.csv',summary),('room-service.csv',roomtable),('component-pressure.csv',componenttable),('equipment-duty.csv',equipmenttable),('candidate-quantity.csv',quant),('gross-overlap.csv',conflicts)]:csvout(name,rows)
# Native DXF route entities and model/receipt binding, editable, no raster. Coordinates in meters local to synthetic B01.
def newdoc():
    doc=ezdxf.new('R2013');doc.units=6;doc.appids.new('TA');
    for s,col in [('SYS-AIR',5),('SYS-RETURN',3),('SYS-OA',4),('SYS-EA',1),('ROOM',8),('META',7),('VERTICAL',2)]:doc.layers.new(s,dxfattribs={'color':col})
    return doc
expected={}
for level in ['L01','L02','3D']:
    doc=newdoc();msp=doc.modelspace();msp.add_text('CANDIDATE ONLY / GEOMETRY BLOCKED',dxfattribs={'height':.22,'insert':(0,-1,0),'layer':'META'});msp.add_text(digest,dxfattribs={'height':.15,'insert':(0,-1.5,0),'layer':'META'});rows=[]
    for a in data['routes']:
        if level!='3D' and a['level']!=level:continue
        p,q=a['a'],a['b'];vertical=abs(p[2]-q[2])>1e-8
        if level!='3D' and vertical:
            ent=msp.add_circle((p[0],p[1]),max(a['w'],a['h'])/2,dxfattribs={'layer':'VERTICAL'});rows.append((a['id'],'CIRCLE',p,q))
        else:
            pp,qq=(p,q) if level=='3D' else ([p[0],p[1],0],[q[0],q[1],0]);ent=msp.add_line(pp,qq,dxfattribs={'layer':a['system']});rows.append((a['id'],'LINE',pp,qq))
        ent.set_xdata('TA',[(1000,a['id']),(1000,digest)]);
    if level!='3D':
        for s in model['spaces']:
            if s['levelId']!=level:continue
            x,y,w,h=(s[k] for k in ['x','y','width','depth']);msp.add_lwpolyline([(x,y),(x+w,y),(x+w,y+h),(x,y+h)],close=True,dxfattribs={'layer':'ROOM'});msp.add_text(s['id'],dxfattribs={'height':.14,'insert':(x+.1,y+.1),'layer':'ROOM'})
    path=P/f'{level}-route-candidate.dxf';doc.saveas(path);expected[path]=rows
# Editable two system diagrams with ID-bound branch lines and visible flow table.
for case in data['scenarios']:
    sid=case['id'];doc=newdoc();m=doc.modelspace();m.add_text('PAIRED HOME-RUN LOGICAL SYSTEM / NOT INSTALLATION',dxfattribs={'height':.25,'insert':(0,12)});m.add_text(digest,dxfattribs={'height':.17,'insert':(0,11.6)});rr=case['solved']['results']['roomRows'];m.add_line((1,0),(1,10),dxfattribs={'layer':'SYS-AIR'});m.add_line((10,0),(10,10),dxfattribs={'layer':'SYS-RETURN'});rows=[]
    for j,z in enumerate(rr):
        y=9.5-j;id=z['spaceId'];m.add_text(f'{id} {z["supplyFlowM3S"]*1000:.3f} L/s',dxfattribs={'height':.18,'insert':(3,y+.1)});
        for typ,p,q,lay in [('SUP',(1,y,0),(3,y,0),'SYS-AIR'),('RET',(8,y,0),(10,y,0),'SYS-RETURN')]:
            e=m.add_line(p,q,dxfattribs={'layer':lay});e.set_xdata('TA',[(1000,typ+'-'+id),(1000,digest)]);rows.append((typ+'-'+id,'LINE',p,q))
    path=P/f'{sid}-system.dxf';doc.saveas(path);expected[path]=rows

def audit_dxf(path,rows):
    doc=ezdxf.readfile(path);assert not doc.audit().errors;actual={}
    for e in doc.modelspace():
        if not e.has_xdata('TA'):continue
        tags=e.get_xdata('TA');id=tags[0].value;assert id not in actual and tags[1].value==digest;actual[id]=e
    assert set(actual)=={r[0] for r in rows}
    for id,typ,p,q in rows:
        e=actual[id];assert e.dxftype()==typ
        if typ=='LINE':assert math.dist(e.dxf.start,p)<1e-9 and math.dist(e.dxf.end,q)<1e-9
        else: assert math.dist(e.dxf.center,[p[0],p[1],0])<1e-9 and abs(e.dxf.radius-max(route[id]['w'],route[id]['h'])/2)<1e-9
    return len(rows)
entities=sum(audit_dxf(p,r) for p,r in expected.items());bad=0
for p,r in expected.items():
    doc=ezdxf.readfile(p);e=next(e for e in doc.modelspace() if e.has_xdata('TA'));e.set_xdata('TA',[(1000,e.get_xdata('TA')[0].value),(1000,'0'*64)]);temp=P/'negative-temp.dxf';doc.saveas(temp)
    try:audit_dxf(temp,r)
    except AssertionError:bad+=1
    else:raise AssertionError('bad edit accepted')
    temp.unlink()
res={'numericChecks':len(checks),'scenarios':summary,'editableCADFiles':len(expected),'nativeIdentityEntities':entities,'CADStaleNegativesRejected':bad,'routeCount':len(route),'verticalRoutes':sum(abs(a['a'][2]-a['b'][2])>1e-8 for a in route.values()),'grossDuctOverlapPairs':len(conflicts),'crossSystemGrossOverlapPairs':sum(x['cross_system'] for x in conflicts),'geometryAccepted':False,'sourceReceiptFileSHA256':digest,'realCoverageDenominator':None};(P/'audit.json').write_text(json.dumps(res,indent=2)+'\n');print(json.dumps(res,indent=2))
