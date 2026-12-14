"""Vertical return tee candidate. Reuses the previous conforming cell boundary mesh implementation.
Run: python script.py return-junction-input return-junction-return-tee
No product/IFC or installation approval; pressure allocation preserves unqualified equivalent K.
"""
import csv,hashlib,itertools,json,math,sys
from collections import Counter
from pathlib import Path
import numpy as np
import ezdxf
I,O=map(Path,sys.argv[1:]);O.mkdir(parents=True,exist_ok=True)
read=lambda n:json.loads((I/n).read_text());sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
p,raw,cal=map(read,['model.json','input.json','calculation.json']);r=cal['results'];E={e['id']:e for e in p['bim']['elements']};C={e['objectId']:e for e in r['components']};L={v['id']:v for v in p['levels']};B={v['id']:v for v in p['buildings']}
assert raw['thermalInputSHA256']==r['association']['inputSHA256'];ci=raw['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput'];assert ci['returnPressureInput']['returnInput']['roomServiceInput']['fanInput']['project']==p
assert all(x['installationServiceW'] is None for x in r['receipt']['rows'])
cond={q['id']:q for q in ci['returnPressureInput']['ductConditions']}
# Reuse mesh functions verbatim from the already audited supply tee producer; no module side effects.
src=Path(__file__).with_name('supply-tee-port-receipt.py').read_text();exec(src[src.index('def make_cells'):src.index('def tee_occupied')]);exec(src[src.index('def mesh'):src.index("parts={'TEE-SUPPLY")]);
w,h,t,reach=.6,.4,.01,.35
ids=['r-d0','r-d1','r-trunk'];names=['west-inlet','east-inlet','top-outlet'];axes=[0,0,2];signs=[-1,1,1];widthaxes=[1,1,0];heightaxes=[2,2,1]
def world(id,key):
 e=E[id];l=L[e['levelId']];b=B[l['buildingId']];return np.array(e['geometry'][key])+np.array([b['x'],b['y'],l['elevation']])
center=world('r-trunk','start');grid=[[-reach,-w/2,-w/2+t,w/2-t,w/2,reach],[-w/2,-w/2+t,-h/2,-h/2+t,h/2-t,h/2,w/2-t,w/2],[-h/2,-h/2+t,0,h/2-t,h/2,reach]]
def occupied(x,y,z):
 outer=(abs(y)<w/2 and abs(z)<h/2) or (abs(x)<w/2 and abs(y)<h/2 and z>0)
 inner=(abs(y)<w/2-t and abs(z)<h/2-t) or (abs(x)<w/2-t and abs(y)<h/2-t and z>0)
 return outer and not inner
tee='TEE-RETURN-001';parts={tee:mesh(grid,make_cells(grid,occupied),center)};ports=[];rows=[]
for id,name,a,s,u,v in zip(ids,names,axes,signs,widthaxes,heightaxes):
 e=E[id];g=e['geometry'];assert (g['width'],g['height'],g['wallThickness'])==(w,h,t);assert e['systemId']=='SYS-RETURN'
 inbound=a!=2;near=world(id,'end' if inbound else 'start');far=world(id,'start' if inbound else 'end');assert np.linalg.norm(near-center)<1e-9
 n=np.zeros(3);n[a]=s;length=float((far-center)@n);assert np.linalg.norm(far-center-length*n)<1e-9 and length>reach
 pos=center+reach*n;lo=np.minimum(pos,far);hi=np.maximum(pos,far);lo[u]-=w/2;hi[u]+=w/2;lo[v]-=h/2;hi[v]+=h/2
 G=[[lo[i],hi[i]] if i==a else [lo[i],lo[i]+t,hi[i]-t,hi[i]] for i in range(3)];parts[id]=mesh(G,make_cells(G,lambda *q:not(lo[u]+t<q[u]<hi[u]-t and lo[v]+t<q[v]<hi[v]-t)),[0,0,0]);
 q=C[id]['flowM3S'];k=cond[id];A=(w-2*t)*(h-2*t);D=2*A/(w+h-4*t);total=C[id]['lossPa'];factor=k['darcyFactor']*length/D+k['localK'];dyn=total/factor;dp=k['darcyFactor']*(length-reach)/D*dyn;allocated=(k['darcyFactor']*reach/D+k['localK'])*dyn;assert math.isclose(dp+allocated,total,abs_tol=1e-12)
 rows.append(dict(objectId=id,portId=tee+':'+name,flowM3S=q,oldLengthM=length,trimmedStraightM=length-reach,allocatedFittingAxisM=reach,straightLossPa=dp,allocatedEquivalentLossPa=allocated,oldLossPa=total,localK=k['localK'],manufacturer=None,qualifiedLossCurve=None,approval=None));
 ports.append(dict(portId=tee+':'+name,peerPortId=id+(':end' if inbound else ':start')+':trimmed-candidate',sourceObjectId=id,sourceObjectSHA256=C[id]['objectSHA256'],systemId='SYS-RETURN',positionM=pos.tolist(),outwardNormal=n.tolist(),peerOutwardNormal=(-n).tolist(),flowDirection='in' if inbound else 'out',widthAxis=u,heightAxis=v,outerWidthM=w,outerHeightM=h,innerWidthM=w-2*t,innerHeightM=h-2*t,connectionLengthM=reach,status='candidate',physicalConnectionApproved=None))
assert abs(sum(v['flowM3S'] for v in rows[:2])-rows[2]['flowM3S'])<1e-12
exec(src[src.index('def verify_mesh'):src.index('volumes={')]);volumes={k:verify_mesh(v) for k,v in parts.items()}
expected=(2*reach+(reach-h/2))*w*h-(2*reach+(reach-h/2+t))*(w-2*t)*(h-2*t);assert math.isclose(volumes[tee],expected,abs_tol=1e-10)
rec=dict(status='CANDIDATE-ONLY',installationApproved=False,installedService=None,sourceModelSHA256=sha(I/'model.json'),sourceCalculationSHA256=sha(I/'calculation.json'),sourceInputSHA256=sha(I/'input.json'),sourceThermalInputSHA256=raw['thermalInputSHA256'],sourceProjectSHA256=r['association']['projectSHA256'],centerM=center.tolist(),geometrySource='Synthetic 600x400 mm outer, 10 mm wall, 350 mm port reach',ports=ports,hydraulics=rows,volumesM3=volumes,faceCounts={k:len(v) for k,v in parts.items()},grossBottomM=float(center[2]-h/2),grossTopM=float(center[2]+reach),slabBottomM=3.35,syntheticScreenM=2.3,limitations=['No actual product, joint, seal, insulation, support or approval.','Allocates unqualified equivalent coefficients only; no measured fitting pressure loss.','Logical graph remains unmodified; candidate fitting not adopted.'])
for f,v in [('tee-receipt.json',rec),('mesh.json',parts)]: (O/f).write_text(json.dumps(v,indent=2)+'\n')
for f,rr in [('ports.csv',ports),('pressure-allocation.csv',rows),('material-volume.csv',[dict(objectId=k,volumeM3=v) for k,v in volumes.items()])]:
 with (O/f).open('w',newline='') as f:wr=csv.DictWriter(f,fieldnames=list(rr[0]));wr.writeheader();wr.writerows(rr)
d=ezdxf.new('R2010');d.units=6;m=d.modelspace()
for k,faces in parts.items():
 d.layers.new(k);[m.add_3dface([*f,f[-1]],dxfattribs={'layer':k}) for f in faces]
m.add_text('CANDIDATE ONLY '+rec['sourceThermalInputSHA256'],dxfattribs={'height':.05,'insert':tuple(center+[0,0,1])});d.saveas(O/'tee-material-3D.dxf')
# Editable section in local x-z plane, port labels and slab underside (not approved opening).
d=ezdxf.new('R2010');d.units=6;m=d.modelspace();d.layers.new('OUTER');d.layers.new('AIR');d.layers.new('PORTS');d.layers.new('SLAB');
for layer,ww,hh in [('OUTER',w,h),('AIR',w-2*t,h-2*t)]:
 a,b=ww/2,hh/2;outline=[(-reach,-b),(reach,-b),(reach,b),(a,b),(a,reach),(-a,reach),(-a,b),(-reach,b)];m.add_lwpolyline([(center[0]+x,center[2]+z) for x,z in outline],close=True,dxfattribs={'layer':layer})
for q in ports:
 x,y,z=q['positionM'];m.add_circle((x,z),.025,dxfattribs={'layer':'PORTS'});m.add_text(q['portId'],dxfattribs={'height':.025,'insert':(x+.03,z+.03),'layer':'PORTS'})
m.add_line((center[0]-.8,3.35),(center[0]+.8,3.35),dxfattribs={'layer':'SLAB'});m.add_text('CANDIDATE ONLY '+rec['sourceThermalInputSHA256'],dxfattribs={'height':.025,'insert':(center[0]-.8,3.8)});d.saveas(O/'tee-node-section.dxf')
print('return tee',volumes,'faces',rec['faceCounts'],'analytic volume',expected,'flow residual',sum(v['flowM3S'] for v in rows[:2])-rows[2]['flowM3S'])
