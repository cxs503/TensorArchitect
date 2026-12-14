"""Independent mixer connector receipt: OBB contact screening and native CAD readback. No installation approval."""
import csv,hashlib,json,math,sys
from pathlib import Path
import numpy as np
import ezdxf
root=Path(sys.argv[1]); p=json.loads((root/'model.json').read_text());r=json.loads((root/'calculation.json').read_text())['results']; by={e['id']:e for e in p['bim']['elements']}; tol=1e-8
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
def origin(e):
 l=next(l for l in p['levels'] if l['id']==e['levelId']); b=next(b for b in p['buildings'] if b['id']==l['buildingId']); return np.array([b['x'],b['y'],l['elevation']])
def axes(e):
 g=e['geometry']; o=origin(e)
 if g['kind']=='box':
  t=math.radians(g['rotation']); U=np.array([[math.cos(t),-math.sin(t),0],[math.sin(t),math.cos(t),0],[0,0,1]]); half=np.array([g['width'],g['depth'],g['height']])/2;return o+np.array([g['x'],g['y'],g['z']])+U@half,U,half
 a,z=np.array(g['start'])+o,np.array(g['end'])+o; d=z-a; L=np.linalg.norm(d); d/=L; up=np.array([0,1,0] if abs(d[2])>.999999 else [0,0,1]); u=np.cross(up,d);u/=np.linalg.norm(u);v=np.cross(d,u);w,h=(g['width'],g['height']) if g['section']=='rectangle' else (g['diameter'],g['diameter']);return (a+z)/2,np.array([d,u,v]).T,np.array([L,w,h])/2
# Separating axes for two oriented boxes. A circle is conservatively bounded by its square.
def overlaps(A,B):
 ca,ua,ha=A;cb,ub,hb=B;ds=cb-ca
 tests=[*ua.T,*ub.T,*[np.cross(a,b) for a in ua.T for b in ub.T]]
 for v in tests:
  n=np.linalg.norm(v)
  if n<tol:continue
  v=v/n; gap=abs(v@ds)-sum(abs(v@ua)*ha)-sum(abs(v@ub)*hb)
  if gap>=-tol:return False
 return True
boxes={k:axes(v) for k,v in by.items()}; interfaces={v['id']:v for v in r['equipmentInterfaces']['interfaces']}; focus=['recirc-mixer','outdoor-mixer']; ids=[d['objectId'] for key in focus for d in interfaces[key]['segments']]; ports=[]; hits=[]; comparisons=0; bounds=[]; length={}; approved=False
for key in focus:
 v=interfaces[key]; chain=v['segments'];length[key]=sum(math.dist(d['fromM'],d['toM']) for d in chain)
 for role,seg,eid in [('from',chain[0],v['fromObjectId']),('to',chain[-1],v['toObjectId'])]:
  start=np.array(seg['fromM']);end=np.array(seg['toM']);point,far=(start,end) if role=='from' else (end,start); C,U,H=boxes[eid];local=U.T@(point-C);axis=int(np.argmin(abs(abs(local)-H)));sgn=np.sign(local[axis]);normal=sgn*U[:,axis];assert abs(abs(local[axis])-H[axis])<tol;d=(far-point)/np.linalg.norm(far-point);angle=math.degrees(math.acos(np.clip(d@normal,-1,1)));_,D,hd=boxes[seg['objectId']];corners=[U.T@(point+a*hd[1]*D[:,1]+b*hd[2]*D[:,2]-C) for a in [-1,1] for b in [-1,1]];margin=min(H[k]-abs(x[k]) for x in corners for k in range(3) if k!=axis);ports.append(dict(connection=key,role=role,equipment=eid,segment=seg['objectId'],normalAngleDeg=angle,marginM=float(margin),pointM=point.tolist()))
for k in ids:
 C,U,H=boxes[k];z=float(sum(abs(U[2,:])*H));bounds.append([k,float(C[2]-z),float(C[2]+z)])
 for j,V in boxes.items():
  if j in ids:continue
  comparisons+=1
  if overlaps(boxes[k],V):hits.append([k,j])
# Check the two changed routes against one another as well; consecutive members intentionally share bend regions.
for a in interfaces[focus[0]]['segments']:
 for b in interfaces[focus[1]]['segments']:
  comparisons+=1
  if overlaps(boxes[a['objectId']],boxes[b['objectId']]):hits.append([a['objectId'],b['objectId']])
passed=not hits and all(q['normalAngleDeg']<1e-5 and q['marginM']>=.025-tol for q in ports)
if root.name in ('CANDIDATE','ROOM-OVERLOAD','COIL-FAIL'):assert passed
elif root.name=='BAD-ORDER':assert not passed and any(j=='interface-duct-0' for k,j in hits)
elif root.name=='BASELINE':assert not passed
# Create native editable open-lumen straight wall surfaces, NOT actual bends.
doc=ezdxf.new('R2013');doc.units=4;m=doc.modelspace();doc.layers.new('STRAIGHT_WALL');doc.layers.new('UNVERIFIED_BEND');doc.layers.new('VERSION');expected=[]
for k in ids:
 C,U,H=boxes[k];w=by[k]['geometry']['wallThickness']
 def ring(x,inner):
  y,z=H[1]-(w if inner else 0),H[2]-(w if inner else 0);return [(C+U@np.array([x,a*y,b*z]))*1000 for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]]
 ao,bo=ring(-H[0],False),ring(H[0],False);ai,bi=ring(-H[0],True),ring(H[0],True)
 for i in range(4):
  j=(i+1)%4
  for f in ([ao[i],ao[j],bo[j],bo[i]],[ai[j],ai[i],bi[i],bi[j]],[ao[j],ao[i],ai[i],ai[j]],[bo[i],bo[j],bi[j],bi[i]]):m.add_3dface(f,dxfattribs={'layer':'STRAIGHT_WALL'});expected.append(np.array(f))
for key in focus:
 for d in interfaces[key]['segments'][:-1]:m.add_point(np.array(d['toM'])*1000,dxfattribs={'layer':'UNVERIFIED_BEND'})
marker='MODEL SHA256 '+sha(root/'model.json');m.add_text(marker,dxfattribs={'layer':'VERSION','height':30,'insert':(12000,12000,1200)});m.add_text(('LOCAL-PORT-CANDIDATE' if passed else 'FAILED-PORT-OR-ROUTE')+' - NOT INSTALLED - BENDS UNVERIFIED',dxfattribs={'layer':'VERSION','height':40,'insert':(12000,12000,1000)})
path=root/'mixer-straight-wall.dxf';doc.saveas(path)
def receive(path):
 d=ezdxf.readfile(path);assert d.units==4 and not d.audit().errors;ms=d.modelspace();faces=list(ms.query('3DFACE'));assert len(faces)==len(expected)
 for e,ref in zip(faces,expected):assert np.max(abs(np.array([getattr(e.dxf,'vtx'+str(i)) for i in range(4)])-ref))<1e-6
 assert any(e.dxf.text==marker for e in ms.query('TEXT'))
receive(path);d=ezdxf.readfile(path);face=next(iter(d.modelspace().query('3DFACE')));face.dxf.vtx0+=ezdxf.math.Vec3(5,0,0);bad=root.parent/(root.name+'-negative')/'mixer-moved-face.dxf';d.saveas(bad)
try:receive(bad)
except AssertionError:pass
else:raise RuntimeError('edited native face accepted')
for q in r['receipt']['rows']:assert q['installationServiceW'] is None
with (root/'mixer-port-schedule.csv').open('w') as f:
 w=csv.DictWriter(f,fieldnames=list(ports[0]));w.writeheader();w.writerows(ports)
report=dict(status='LOCAL-PORT-CANDIDATE' if passed else 'FAILED-PORT-OR-ROUTE',modelFileSHA256=sha(root/'model.json'),calculationFileSHA256=sha(root/'calculation.json'),ports=ports,comparisons=comparisons,positiveOverlapPairs=hits,lengthM=length,verticalBoundsM=bounds,minimumEnvelopeM=min(v[1] for v in bounds),syntheticHeadroomM=2.3,headroomScreenPassed=all(v[1]>=2.3-tol for v in bounds),straightWallFaces=len(expected),nativeEditRejected=True,installationApproved=False,installationServiceW=None,limitations='Only 2 changed connections; other connections and building coordination unverified. Straight walls and bend points, not elbows or IFC. Local OBB screen not clearance. No manufacturer data.')
(root/'mixer-geometry-receipt.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))
