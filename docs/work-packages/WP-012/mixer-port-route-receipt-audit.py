"""Independent fixture reference: input geometry, analytic pressure network and moist air.
Native DXF readback uses ezdxf, not the SVG or writer primitives."""
import sys, math, json, csv, re, collections, hashlib
from pathlib import Path
import ezdxf
root=Path(sys.argv[1]); raw=json.loads((root/'input.json').read_text()); out=json.loads((root/'calculation.json').read_text()); r=out['results']; inp=raw['thermalInput']['connectorPressureInput']; c=inp['interfaceInput']['combinedInput']; ri=c['returnPressureInput']; si=ri['returnInput']['roomServiceInput']; f=si['fanInput']; p=f['project']; by={e['id']:e for e in p['bim']['elements']}; checks=0; maxerr=0

def near(a,b,tol=1e-8):
 global checks,maxerr
 e=abs(a-b)/max(1,abs(b));maxerr=max(maxerr,e);assert e<=tol,(a,b);checks+=1

def air(t,rh):
 pv=rh*610.94*math.exp(17.625*t/(243.04+t));w=.621945*pv/(101325-pv);v=287.055*(t+273.15)/(101325-pv);return (t,w,v,(1+w)/v)
def h(t,w):return 1006*t+w*(2501000+1860*t)
s=air(14,.65);ret=air(26,.55);oa=air(32,.65); coeff={};vol={}
def add(id,k,state):assert id not in coeff;coeff[id]=k;vol[id]=state[2]
def duct(id,f,k,state):
 g=by[id]['geometry'];w=g['wallThickness'];L=math.dist(g['start'],g['end']);
 if g['section']=='circle':D=g['diameter']-2*w;A=math.pi*D**2/4
 else:a=g['width']-2*w;b=g['height']-2*w;A=a*b;D=2*A/(a+b)
 add(id,(f*L/D+k)*state[3]/(2*A*A),state)
for q in f['ducts']+f['terminals']:add(q['id'],q['lossK'],s)
for q in ri['ductConditions']:duct(q['id'],q['darcyFactor'],q['localK'],ret)
for q in ri['terminalConditions']:add(q['id'],q['resistancePaPerM6S2'],ret)
for q in c['externalPressureInput']['pathConditions']:
 a=oa if q['kind']=='outdoor' else ret
 add(q['deviceObjectId'],q['componentResistance']['lossK'],a)
 for d in q['ductConditions']:duct(d['id'],d['darcyFactor'],d['localK'],a)
add('recirc',c['loopInput']['recirculation'][0]['lossK'],ret)
cond={q['objectId']:q for q in inp['ductConditions']}; chains={q['id']:[d['objectId'] for d in q['ducts']] for q in inp['interfaceInput']['connections']}
for key,state in [('collector-exhaust',ret),('collector-recirc',ret),('recirc-mixer',ret),('outdoor-mixer',oa)]:
 for id in chains[key]:
  q=cond[id];duct(id,q['darcyFactor'],q['localK'],state)
K=lambda ids:sum(coeff[i]*vol[i]**2 for i in ids)
par=lambda ks:1/sum(1/math.sqrt(k) for k in ks)**2
ext=['EA-device','EA-1','EA-2','OA-device','OA-1','OA-2']+chains['collector-exhaust']+chains['outdoor-mixer'];rec=['recirc']+chains['collector-recirc']+chains['recirc-mixer'];ke,kr=K(ext),K(rec);frac=math.sqrt(kr)/(math.sqrt(kr)+math.sqrt(ke));wm=frac*oa[1]+(1-frac)*ret[1];hm=frac*h(*oa[:2])+(1-frac)*h(*ret[:2]);tm=(hm-2501000*wm)/(1006+1860*wm);vm=287.055*(tm+273.15)*(1+wm/.621945)/101325;mix=(tm,wm,vm,(1+wm)/vm)
add('coil',c['loopInput']['internal'][0]['lossK'],mix)
for key,state in [('mixer-coil',mix),('coil-fan',s)]:
 for id in chains[key]:
  q=cond[id];duct(id,q['darcyFactor'],q['localK'],state)
branches=[K(['d'+str(j),'t'+str(j),'r-d'+str(j),'r-t'+str(j)]) for j in range(2)];kp=par(branches);total=K(['trunk','r-trunk','coil']+chains['mixer-coil']+chains['coil-fan'])+kp+par([ke,kr]);pressure=f['fan']['curve'][0]['totalPressurePa'];assert all(x['totalPressurePa']==pressure for x in f['fan']['curve']);mass=math.sqrt(pressure/total);near(r['fan']['operatingPoint']['shaftPowerW'],pressure*mass*s[2]/f['fan']['curve'][0]['totalEfficiency']);near(r['totalDryAirKgS'],mass);near(r['outdoorFraction'],frac);near(r['fan']['operatingPoint']['flowM3S'],mass*s[2]);near(r['massResidualKgS'],0);near(r['maxPressureResidualPa'],0);assert len(r['components'])==len(coeff)
ms={x['spaceId']:mass*math.sqrt(kp/branches[j]) for j,x in enumerate(si['rooms'])};seen=set()
for q in r['components']:
 id=q['objectId'];assert id not in seen;seen.add(id);m=mass*frac if id in ext else mass*(1-frac) if id in rec else ms[q['path'].split(':',1)[1]] if ':' in q['path'] else mass
 near(q['lossK'],coeff[id]);near(q['specificVolumeM3PerKgDryAir'],vol[id]);near(q['dryAirKgS'],m);near(q['flowM3S'],m*vol[id]);near(q['lossPa'],coeff[id]*(m*vol[id])**2);near(q['inletPressurePa']-q['outletPressurePa'],q['lossPa'])
assert seen==set(coeff)
pv=101325*s[1]/(.621945+s[1]);lg=math.log(pv/610.94);tc=243.04*lg/(17.625-lg);cool=mass*(hm-h(tc,s[1])-(wm-s[1])*4180*tc);heat=mass*(1006+1860*s[1])*(14-tc);water=mass*(wm-s[1]);d=r['thermalDuty'];th=d['thermal'];near(d['totalDryAirKgS'],mass);near(d['mixed']['outlet']['humidityRatio'],wm);near(th['coilTemperatureC'],tc);near(th['coolingW'],cool);near(th['reheatW'],heat);near(th['condensateKgS'],water);near(th['energyResidualW'],0);near(th['waterResidualKgS'],0)
coil=raw['thermalInput']['coil'];cap=cool<=coil['maximumCoolingW'] and heat<=coil['maximumReheatW'] and water<=coil['maximumCondensateKgS'];assert d['capacityPassed']==cap
for q,room in zip(r['receipt']['rows'],si['rooms']):
 assert q['spaceId']==room['spaceId'];m=ms[q['spaceId']];sens=m*(1006+1860*s[1])*(ret[0]-s[0]);wet=m*(ret[1]-s[1]);near(q['potentialSensibleW'],sens);near(q['potentialMoistureKgS'],wet);near(q['requiredSensibleW'],room['sensibleW']);near(q['requiredMoistureKgS'],room['moistureKgS']);near(q['dryAirKgS'],m);near(q['supplyM3S'],m*s[2]);passed=sens>=room['sensibleW'] and wet>=room['moistureKgS'] and m*s[2]>=room['minimumSupplyM3S'] and m*frac>=.005;assert q['localServicePassed']==passed;assert q['receiptStatus']==('blocked-coil' if not cap else 'candidate' if passed else 'failed-room');
 if cap:near(q['screenedSensibleW'],sens);near(q['screenedMoistureKgS'],wet)
 else:assert q['screenedSensibleW'] is None and q['screenedMoistureKgS'] is None
assert r['receipt']['status']==('CANDIDATE' if all(q['receiptStatus']=='candidate' for q in r['receipt']['rows']) else 'FAILED');assert out['engineeringApproved'] is False and out['readyForConstruction'] is False
# Geometry from the actual normalized model, independent of the CAD writer.
route_by={q['objectId']:q for q in r['receipt']['routes']};assert set(route_by)=={e['id'] for e in by.values() if e['category']=='duct'}
worlds={};lengths={}
for k,q in route_by.items():
 e=by[k];g=e['geometry'];l=next(x for x in p['levels'] if x['id']==e['levelId']);b=next(x for x in p['buildings'] if x['id']==l['buildingId']);origin=[b['x'],b['y'],l['elevation']];a=[v+w for v,w in zip(g['start'],origin)];z=[v+w for v,w in zip(g['end'],origin)];worlds[k]=(a,z);lengths[k]=math.dist(a,z)
 for u,v in zip(q['fromM']+q['toM'],a+z):near(u,v)
 near(q['lengthM'],lengths[k]);near(q['flowM3S'],next(x['flowM3S'] for x in r['components'] if x['objectId']==k));assert q['levelId']==l['id'] and q['section']==g['section']
 for n in ['width','height','diameter']:
  if n in g:near(q[n+'M'],g[n])
  else:assert q[n+'M'] is None
quantity=list(csv.DictReader((root/'whole-loop-duct-quantity.csv').open(encoding='utf-8-sig')));assert len(quantity)==len(route_by)
for row in quantity:
 q=route_by[row['objectId']];near(float(row['lengthM']),lengths[row['objectId']]);near(float(row['flowM3S']),q['flowM3S']);assert row['section']==q['section'] and row['path']==q['path']
# CSV comparison from independently checked result values (exact native string columns).
table=next(t for t in out['tables'] if t['id']=='same-point-room-duty');cols=[q['key'] for q in table['columns']]; cr=list(csv.DictReader((root/'same-point-room-duty.csv').open(encoding='utf-8-sig')));assert len(cr)==2
for q,row in zip(r['receipt']['rows'],cr):
 for k in cols:
  x=q[k];y=row[k]
  if isinstance(x,bool):assert y==str(x).lower()
  elif isinstance(x,(float,int)):near(float(y),x)
  else:assert y==('' if x is None else x)
# Decode native grid cells for the new receipt only; group schema from table headers/index,
# native text + row markers from DXF. No writer primitives or SVG used.
idx=json.loads((root/'sheet-index.json').read_text()); expected=r['receipt']['inputSHA256']; seenrows=set();cells=0;views=0;maxgeom=0

def read_sheet(path,meta,record=False):
 global cells,views,maxgeom
 doc=ezdxf.readfile(path); m=doc.modelspace();notes=[e for e in m.query('TEXT') if e.dxf.layer=='TA_NOTE'];txt=[e for e in m.query('TEXT') if e.dxf.layer=='TA_TEXT'];assert not doc.audit().errors;assert any(e.dxf.text=='INPUT SHA256 '+expected for e in notes);assert any(json.loads((root/'route-receipt.json').read_text())['status']+' '+root.name in e.dxf.text for e in txt)
 refs=meta['sourceReferences']; rr=[v for v in refs if v.get('tableId')=='same-point-room-duty'];
 if not rr:
  v=next((x for x in refs if x.get('diagramId','').startswith('whole-loop-')),None)
  if v:
   vid=v['diagramId'];i,j={'xy':(0,1),'xz':(0,2),'yz':(1,2)}[vid[-2:]];lines=[([a[i],a[j]],[z[i],z[j]]) for a,z in worlds.values() if a[i]!=z[i] or a[j]!=z[j]];pts=[p for pair in lines for p in pair];lo=[min(p[k] for p in pts) for k in range(2)];hi=[max(p[k] for p in pts) for k in range(2)];sc=next(s for s in [1,2,5,10,20,25,50,75,100,150,200,250,500,1000,2000,5000] if s>=max((hi[0]-lo[0])*1000/360,(hi[1]-lo[1])*1000/165,1));factor=1000/sc;off=[30+(360-(hi[0]-lo[0])*factor)/2,75+(165-(hi[1]-lo[1])*factor)/2];control=next(e.dxf.text for e in notes if e.dxf.text.startswith('SOURCE CONTROL M '));mch=re.fullmatch(r'SOURCE CONTROL M ([^ ]+) PAPER MM ([^ ]+) SCALE 1:(\d+)',control);assert int(mch[3])==sc
   for a,b in zip([*map(float,mch[1].split(',')),*map(float,mch[2].split(','))],lo+off):near(a,b)
   ent=[e for e in m.query('LINE') if e.dxf.layer=='TA_GEOMETRY'];assert len(ent)==len(lines)
   for e,(a,z) in zip(ent,lines):
    for point,src in [(e.dxf.start,a),(e.dxf.end,z)]:
     for k in range(2):
      val=(src[k]-lo[k])*factor+off[k];near(point[k],val);maxgeom=max(maxgeom,abs(point[k]-val))
   if record:views+=1
  return
 group=rr[0]['columnKeys'];width=390/len(group);marks=sorted([e for e in notes if e.dxf.text.startswith('ROW ')],key=lambda x:-x.dxf.insert.y);assert len(marks)==len(rr)
 # derive header boundary from actual horizontal native grid: largest y below 260.
 ys=sorted(set(round(e.dxf.start.y,7) for e in m.query('LINE') if e.dxf.layer=='TA_TABLE' and abs(e.dxf.start.y-e.dxf.end.y)<1e-8 and abs(min(e.dxf.start.x,e.dxf.end.x)-15)<1e-7 and abs(max(e.dxf.start.x,e.dxf.end.x)-405)<1e-7),reverse=True);assert ys[0]==260;top=ys[1]
 for marker,ref in zip(marks,rr):
  a=re.fullmatch(r'ROW (\d+) \| LINES (\d+)-(\d+)/(\d+) \| GROUP (\d+)/(\d+)',marker.dxf.text);assert a and a[2]=='1' and a[3]==a[4];i=int(a[1])-1;assert i==ref['rowIndex'];bottom=marker.dxf.insert.y;assert any(abs(y-(bottom-.6))<1e-6 for y in ys)
  for j,k in enumerate(group):
   x=17+j*width;es=sorted([e for e in txt if abs(e.dxf.insert.x-x)<1e-6 and bottom<e.dxf.insert.y<top],key=lambda e:-e.dxf.insert.y);value=''.join(e.dxf.text for e in es);assert value==cr[i][k],(i,k,value,cr[i][k]);
   if record:cells+=1;seenrows.add((i,k))
  top=bottom
for meta in idx:read_sheet(root/(meta['id']+'.dxf'),meta,True)
assert seenrows=={(i,k) for i in range(2) for k in cols}
# Native CAD tampering (input digest, screened capacity on blocked row) persists via save/reopen.
negdir=root.parent/(root.name+'-negative');negdir.mkdir(exist_ok=True); meta=next(v for v in idx if any('screenedSensibleW' in q.get('columnKeys',[]) for q in v['sourceReferences']));path=root/(meta['id']+'.dxf');neg=[]
for name in ['stale','invented-capacity']:
 doc=ezdxf.readfile(path);m=doc.modelspace();
 if name=='stale':next(e for e in m.query('TEXT') if e.dxf.text.startswith('INPUT SHA256 ')).dxf.text='INPUT SHA256 '+'0'*64
 else:
  group=meta['sourceReferences'][0]['columnKeys'];x=17+390/len(group)*group.index('screenedSensibleW');mark=next(e for e in m.query('TEXT') if e.dxf.text.startswith('ROW 1 ')); es=[e for e in m.query('TEXT') if e.dxf.layer=='TA_TEXT' and abs(e.dxf.insert.x-x)<1e-6 and mark.dxf.insert.y<e.dxf.insert.y<mark.dxf.insert.y+40];
  # Insert extra nonempty text in cell, including empty blocked cells.
  m.add_text('999',dxfattribs={'layer':'TA_TEXT','insert':(x,mark.dxf.insert.y+2),'height':2.7})
 dst=negdir/(name+'.dxf');doc.saveas(dst)
 try:read_sheet(dst,meta);raise RuntimeError('negative accepted: '+name)
 except AssertionError:neg.append(name)
print(json.dumps({'numericalChecks':checks,'maximumScaledError':maxerr,'nativeDXFSheets':len(idx),'newTableCells':cells,'wholeRouteViews':views,'maxGeometryErrorMm':maxgeom,'totalCenterlineLengthM':sum(lengths.values()),'negativeCAD':neg,'flowM3S':mass*s[2],'outdoorFraction':frac,'coolingW':cool,'reheatW':heat,'condensateKgS':water,'uncoveredSpaces':len(r['uncoveredSpaceIds'])},indent=2))
