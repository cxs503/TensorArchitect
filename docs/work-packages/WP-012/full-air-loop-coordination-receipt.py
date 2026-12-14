"""Public synthetic full-loop gross-envelope coordination; no construction approval.
Usage: python script.py INPUT_DIR OUTPUT_DIR. Input is immutable historical CROSS-350.
"""
import csv, hashlib, itertools, json, math, sys
from pathlib import Path
import numpy as np
from scipy.optimize import linprog
from scipy.spatial import ConvexHull
import ezdxf
from ezdxf.math import Vec3
I,O=map(Path,sys.argv[1:]);O.mkdir(parents=True,exist_ok=True)
read=lambda n:json.loads((I/n).read_text())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
p=read('model.json');r=read('calculation.json')['results'];raw=read('input.json');receipt=read('cross-receipt.json');oldreq=read('opening-requests.json');tol=1e-8
assert raw['thermalInputSHA256']==receipt['thermalInputSHA256']==r['association']['inputSHA256']
assert raw['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput']['returnPressureInput']['returnInput']['roomServiceInput']['fanInput']['project']==p
assert all(x['installationServiceW'] is None for x in r['receipt']['rows'])
L={x['id']:x for x in p['levels']};B={x['id']:x for x in p['buildings']};E={x['id']:x for x in p['bim']['elements']};assert len(E)==len(p['bim']['elements'])
# Oriented box representation (center, axes columns, half-lengths). Circle is gross square envelope.
def origin(l):
 b=B[L[l]['buildingId']];return np.array([b['x'],b['y'],L[l]['elevation']])
def box(c,u,h):return np.array(c),np.array(u),np.array(h)
def obj(e):
 g=e['geometry'];o=origin(e['levelId'])
 if g['kind']=='box':
  t=math.radians(g['rotation']);u=np.array([[math.cos(t),-math.sin(t),0],[math.sin(t),math.cos(t),0],[0,0,1]]);h=np.array([g['width'],g['depth'],g['height']])/2;return box(o+np.array([g['x'],g['y'],g['z']])+u@h,u,h)
 a,b=np.array(g['start'])+o,np.array(g['end'])+o;d=b-a;n=np.linalg.norm(d);assert n>tol;d/=n;up=[0,1,0] if abs(d[2])>.999999 else [0,0,1];u=np.cross(up,d);u/=np.linalg.norm(u);v=np.cross(d,u);w,h=(g['width'],g['height']) if g['section']=='rectangle' else (g['diameter'],g['diameter']);return box((a+b)/2,np.array([d,u,v]).T,[n/2,w/2,h/2])
def wall(w):
 a=np.array([w['x1'],w['y1'],0])+origin(w['levelId']);b=np.array([w['x2'],w['y2'],0])+origin(w['levelId']);d=b-a;n=np.linalg.norm(d);d/=n;z=np.array([0,0,1]);return box((a+b)/2+z*w['height']/2,np.array([d,np.cross(z,d),z]).T,[n/2,w['thickness']/2,w['height']/2])
def space(s):
 l=L[s['levelId']];h=l['height']-l['slabThickness'];return box(origin(s['levelId'])+np.array([s['x']+s['width']/2,s['y']+s['depth']/2,h/2]),np.eye(3),[s['width']/2,s['depth']/2,h/2])
G={k:obj(e) for k,e in E.items()};W={w['id']:wall(w) for w in p['walls']};S={s['id']:space(s) for s in p['spaces']};C={x['objectId'] for x in r['components']};assert C<=set(E)
sgns=np.array(list(itertools.product([-1,1],repeat=3)));edges=[(i,j) for i in range(8) for j in range(i+1,8) if sum(sgns[i]!=sgns[j])==1]
def vertices(g):c,u,h=g;return c+(sgns*h)@u.T
def sat(a,b):
 c,u,h=a;d,v,k=b
 for n in [*u.T,*v.T,*[np.cross(x,y) for x in u.T for y in v.T]]:
  norm=np.linalg.norm(n)
  if norm<tol:continue
  n=n/norm
  if abs(n@(d-c))>=sum(abs(n@u)*h)+sum(abs(n@v)*k)-tol:return False
 return True
# Independent half-space Chebyshev-ball LP: positive radius iff gross solids overlap in positive volume.
checks=0;max_rad=0.
def compare(a,b):
 global checks,max_rad
 pred=sat(a,b);rows=[];rhs=[]
 for c,u,h in [a,b]:
  for n,k in zip(u.T,h):
   for sign in [-1,1]:rows.append([*(sign*n),1]);rhs.append(k+sign*n@c)
 q=linprog([0,0,0,-1],A_ub=rows,b_ub=rhs,bounds=[(None,None)]*4,method='highs');assert q.success,q.message;checks+=1;rad=float(q.x[3]);assert pred==(rad>tol),(pred,rad);max_rad=max(max_rad,rad);return pred,rad,q.x[:3]
# Identify only declared direct interfaces and graph adjacencies; no blanket exclusion of them.
adj=set();pair=lambda a,b:tuple(sorted([a,b]))
for q in r['equipmentInterfaces']['interfaces']:
 ids=[q['fromObjectId'],*[d['objectId'] for d in q['segments']],q['toObjectId']];adj.update(pair(a,b) for a,b in zip(ids,ids[1:]))
fi=raw['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput']['returnPressureInput']['returnInput'];f=fi['roomServiceInput']['fanInput'];adj.update(pair(x['id'],x['parentId']) for x in f['ducts']);adj.update(pair(x['id'],x['ductId']) for x in f['terminals']);adj.update(pair(x['id'],x['downstreamId']) for x in fi['ducts']);adj.update(pair(x['objectId'],x['ductId']) for x in fi['returns']);
for kind in ['OA','EA']:
 ids=[kind+'-boundary',kind+'-1',kind+'-2',kind+'-device'];adj.update(pair(a,b) for a,b in zip(ids,ids[1:]))
issues=[]
def issue(kind,a,b,point,rad=None,details=''):
 v=dict(issueId=f'MEP-{len(issues)+1:04d}',kind=kind,objectId=a,relatedId=b,xM=float(point[0]),yM=float(point[1]),zM=float(point[2]),overlapBallRadiusM=rad,details=details,state='OPEN-CANDIDATE',approval=None);issues.append(v);return v
for a,b in itertools.combinations(sorted(G),2):
 hit,rad,pt=compare(G[a],G[b]);
 if hit:
  kind='CONNECTED-JUNCTION-DETAIL' if pair(a,b) in adj else ('CROSS-SYSTEM-OVERLAP' if E[a]['systemId']!=E[b]['systemId'] else 'NONADJACENT-SYSTEM-OVERLAP')
  issue(kind,a,b,pt,rad,'Gross envelopes; connected joint still requires real fitting. Circle envelope conservative.')
for a,b in itertools.product(sorted(G),sorted(W)):
 hit,rad,pt=compare(G[a],W[b]);
 if hit:issue('GROSS-WALL-INTERSECTION',a,b,pt,rad,'Wall gross prism; door/window voids not deducted; structural/fire review required.')
# Clip box to slab or room vertical range by enumerating edge/plane intersections.
def clipz(g,lo,hi):
 v=vertices(g);out=[x for x in v if lo-tol<=x[2]<=hi+tol]
 for i,j in edges:
  a,b=v[i],v[j];dz=b[2]-a[2]
  if abs(dz)<tol:continue
  for z in [lo,hi]:
   t=(z-a[2])/dz
   if -tol<=t<=1+tol:out.append(a+t*(b-a))
 return np.array(out)
# Floor plane interval uses previous storey's slabThickness, not an approved slab model.
slabs=[]
for b in B.values():
 levels=sorted([x for x in L.values() if x['buildingId']==b['id']],key=lambda l:l['elevation'])
 for lower,upper in zip(levels,levels[1:]):
  hi=upper['elevation'];lo=hi-lower['slabThickness'];g=box([b['x']+b['width']/2,b['y']+b['depth']/2,(lo+hi)/2],np.eye(3),[b['width']/2,b['depth']/2,(hi-lo)/2]);slabs.append((upper['id'],lo,hi,g))
requests=[]
for a,g in sorted(G.items()):
 for level,lo,hi,sl in slabs:
  hit,rad,pt=compare(g,sl)
  if not hit:continue
  v=clipz(g,lo,hi);assert len(v)>0;mn=v.min(axis=0);mx=v.max(axis=0);prior=next((x for x in oldreq if x['duct']==a),None)
  # An oblique penetration uses the full swept envelope over slab thickness, not just nominal width.
  req=dict(requestId=f'PEN-{len(requests)+1:03d}',objectId=a,levelId=level,slabBottomM=lo,slabTopM=hi,xMinM=float(mn[0]-.05),xMaxM=float(mx[0]+.05),yMinM=float(mn[1]-.05),yMaxM=float(mx[1]+.05),widthM=float(mx[0]-mn[0]+.10),depthM=float(mx[1]-mn[1]+.10),priorRequestId=prior['id'] if prior else None,approval=None,firestop=None,source='Gross envelope + synthetic 50mm/side; no structural authorization')
  if prior:assert abs(req['widthM']-prior['requestWidthM'])<tol and abs(req['depthM']-prior['requestDepthM'])<tol
  requests.append(req);issue('SLAB-PENETRATION-REQUEST',a,level,pt,rad,req['requestId'])
# Room gross overlap and local low-object screen; vertical routes are not automatically classified as occupied routes.
rooms=[];mapped={x['spaceId'] for x in r['receipt']['rows']}
for sid,sg in sorted(S.items()):
 s=next(x for x in p['spaces'] if x['id']==sid);floor=L[s['levelId']]['elevation'];hits=[];low=[];vertical=[]
 for a,g in sorted(G.items()):
  hit,rad,pt=compare(g,sg)
  if not hit:continue
  hits.append(a);v=clipz(g,floor,floor+L[s['levelId']]['height']-L[s['levelId']]['slabThickness']);assert len(v);bottom=float(v[:,2].min()-floor)
  if E[a]['category']=='duct' and abs(g[1][2,0])>.999999:vertical.append(a);continue
  if bottom<2.3-tol:low.append(a);issue('ROOM-LOW-ENVELOPE-SCREEN',a,sid,pt,None,f'Conservative bottom {bottom:.6f}m from floor; occupancy/ceiling/insulation unknown; 2.30m synthetic only.')
 rooms.append(dict(spaceId=sid,levelId=s['levelId'],kind=s['kind'],calculatedRoomService=sid in mapped,installationService=None,intersectingObjects=';'.join(hits),lowScreenObjects=';'.join(low),verticalRouteObjects=';'.join(vertical),occupancyConfirmed=False))
assert set(r['uncoveredSpaceIds'])==set(S)-mapped
# Per-object quantities only centerlines; no fabricated price, fitting or final material quantity.
objects=[]
for a,g in sorted(G.items()):
 e=E[a];v=vertices(g);objects.append(dict(objectId=a,systemId=e['systemId'],levelId=e['levelId'],category=e['category'],calculationComponent=a in C,centerlineM=float(g[2][0]*2) if e['category']=='duct' else None,minZM=float(v[:,2].min()),maxZM=float(v[:,2].max()),issueCount=sum(x['objectId']==a or x['relatedId']==a for x in issues),installationApproved=False))
def savecsv(n,rows):
 with (O/n).open('w') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
for n,rows in [('coordination-issues.csv',issues),('penetration-requests.csv',requests),('room-coverage.csv',rooms),('object-schedule.csv',objects)]:savecsv(n,rows)
# Actual editable DXF geometry, ID markers and immutable evidence binding. No alteration of model.
marker='MODEL SHA256 '+sha(I/'model.json');calcmarker='CALC SHA256 '+sha(I/'calculation.json')
expected={}
def drawing(name,level=None):
 d=ezdxf.new('R2013');d.units=4;ms=d.modelspace();d.appids.new('MEP_RECEIPT');records=[]
 for n in ['DUCT','EQUIPMENT','GROSS_WALL','SPACE','ISSUE','PENETRATION_REQUEST','VERSION']:d.layers.new(n)
 def line(a,b,layer,id):
  a,b=np.array(a)*1000,np.array(b)*1000;e=ms.add_line(a,b,dxfattribs={'layer':layer});e.set_xdata('MEP_RECEIPT',[(1000,id)]);records.append(('LINE',layer,id,a.tolist(),b.tolist()))
 def label(t,a,layer,id):
  a=np.array(a)*1000;e=ms.add_text(t,dxfattribs={'layer':layer,'height':60,'insert':a});e.set_xdata('MEP_RECEIPT',[(1000,id)]);records.append(('TEXT',layer,id,t,a.tolist()))
 def shape(g,layer,id):
  v=vertices(g)
  if level is None:
   for a,b in edges:line(v[a],v[b],layer,id)
  else:
   floor=L[level]['elevation'];v=clipz(g,floor,floor+L[level]['height']);
   if len(v)<3:return
   xy=np.unique(np.round(v[:,:2],10),axis=0)
   if len(xy)<3:return
   hull=ConvexHull(xy);ring=xy[hull.vertices];
   for a,b in zip(ring,np.roll(ring,-1,axis=0)):line([*a,0],[*b,0],layer,id)
 for a,g in G.items():shape(g,'DUCT' if E[a]['category']=='duct' else 'EQUIPMENT',a)
 for a,g in W.items():
  if level is None or next(w for w in p['walls'] if w['id']==a)['levelId']==level:shape(g,'GROSS_WALL',a)
 for a,g in S.items():
  if level is not None and next(s for s in p['spaces'] if s['id']==a)['levelId']==level:shape(g,'SPACE',a)
 for q in issues:
  z=q['zM'];pt=[q['xM'],q['yM'],z];
  if level is not None:
   if not L[level]['elevation']-tol<=z<=L[level]['elevation']+L[level]['height']+tol:continue
   pt[2]=0
  label(q['issueId'],pt,'ISSUE',q['issueId'])
 for q in requests:
  if level is not None and level!=q['levelId']:continue
  z=q['slabTopM'] if level is None else 0;ring=[[x,y,z] for x,y in [(q['xMinM'],q['yMinM']),(q['xMaxM'],q['yMinM']),(q['xMaxM'],q['yMaxM']),(q['xMinM'],q['yMaxM'])]]
  for a,b in zip(ring,ring[1:]+ring[:1]):line(a,b,'PENETRATION_REQUEST',q['requestId'])
  label(q['requestId']+' REQUEST ONLY',ring[0],'PENETRATION_REQUEST',q['requestId'])
 label(marker,[12,10,0],'VERSION','MODEL');label(calcmarker,[12,9.8,0],'VERSION','CALC');label('SYNTHETIC GROSS ENVELOPES - NOT FOR CONSTRUCTION',[12,9.6,0],'VERSION','STATE');d.saveas(O/name);expected[name]=records
for level in L:drawing('coordination-'+level+'.dxf',level)
drawing('coordination-3D.dxf')
# Native receiving independent of in-memory document: validate every geometry and label against source-derived record.
def receive(path,records):
 d=ezdxf.readfile(path);assert d.units==4 and not d.audit().errors;ms=list(d.modelspace());assert len(ms)==len(records)
 for e,r0 in zip(ms,records):
  t,l,id,*rest=r0;assert e.dxftype()==t and e.dxf.layer==l and e.get_xdata('MEP_RECEIPT')[0].value==id
  if t=='LINE':assert np.max(abs(np.array([e.dxf.start,e.dxf.end])-np.array(rest)))<1e-6
  else:assert e.dxf.text==rest[0] and np.max(abs(np.array(e.dxf.insert)-rest[1]))<1e-6
negative=[]
for name,records in expected.items():
 path=O/name;receive(path,records)
 for kind in ['geometry','version','identity']:
  d=ezdxf.readfile(path);m=d.modelspace();
  if kind=='geometry':e=next(iter(m.query('LINE')));e.dxf.start+=Vec3(5,0,0)
  elif kind=='version':e=next(e for e in m.query('TEXT') if e.dxf.text==marker);e.dxf.text='STALE MODEL'
  else:e=next(iter(m.query('LINE')));e.set_xdata('MEP_RECEIPT',[(1000,'WRONG')])
  bad=O/(path.stem+'-negative-'+kind+'.dxf');d.saveas(bad)
  try:receive(bad,records)
  except AssertionError:negative.append(str(bad.name))
  else:raise RuntimeError('edited CAD accepted '+kind)
from collections import Counter
report=dict(status='BLOCKED-INSTALLATION',historicalModelSHA256=sha(I/'model.json'),calculationSHA256=sha(I/'calculation.json'),thermalInputSHA256=raw['thermalInputSHA256'],objects=len(G),ducts=sum(e['category']=='duct' for e in E.values()),equipment=sum(e['category']=='equipment' for e in E.values()),walls=len(W),rooms=len(S),calculatedRooms=len(mapped),uncoveredRooms=len(S)-len(mapped),SAT_LP_agreement=checks,issuesByType=dict(Counter(q['kind'] for q in issues)),penetrations=requests,drawings={n:len(v) for n,v in expected.items()},nativeEditNegativesRejected=negative,installationApproved=False,installedService=None,scope='Gross boxes, including conservative circular envelopes; walls do not subtract existing openings; not final collision/clearance approval; no beam/ceiling/insulation/fitting or actual site data.')
(O/'coordination-receipt.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))
