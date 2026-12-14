"""Public synthetic supply tee material candidate and native CAD receipt, not an approved fitting.
Run from archive root: python source/docs/work-packages/WP-012/supply-tee-port-receipt.py supply-input tee-output
"""
import csv, hashlib, itertools, json, math, sys
from collections import Counter
from pathlib import Path
import numpy as np
import ezdxf
I,O=map(Path,sys.argv[1:]);O.mkdir(parents=True,exist_ok=True)
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
read=lambda f:json.loads((I/f).read_text())
model,cal,raw=map(read,['model.json','calculation.json','input.json']);r=cal['results'];E={e['id']:e for e in model['bim']['elements']};C={x['objectId']:x for x in r['components']};co={x['id']:x for x in read('supply-coefficients.json')};B={b['id']:b for b in model['buildings']};L={l['id']:l for l in model['levels']}
assert r['association']['inputSHA256']==raw['thermalInputSHA256'];assert all(x['installationServiceW'] is None for x in r['receipt']['rows'])
assert raw['thermalInput']['connectorPressureInput']['interfaceInput']['combinedInput']['returnPressureInput']['returnInput']['roomServiceInput']['fanInput']['project']==model
ids=['trunk-tee-feed','d0','d1']; axes=[1,0,0]; signs=[-1,-1,1]; names=['inlet','west','east']; center=np.array(E[ids[0]]['geometry']['end']);l=L[E[ids[0]]['levelId']];b=B[l['buildingId']];center+=np.array([b['x'],b['y'],l['elevation']]);w,h,t=.6,.4,.01; reach=.35
# Coordinate grid union of outer prisms minus open internal air passage. No end caps across the air path.
# Rectangular tee: opposed x branches, y inlet. Exact cell boundary mesh with conforming vertices.
x=[-reach,-w/2,-w/2+t,w/2-t,w/2,reach];y=[-reach,-w/2,-w/2+t,w/2-t,w/2];z=[-h/2,-h/2+t,h/2-t,h/2];grid=[x,y,z]
def make_cells(grid,occupied):
    return {i for i in itertools.product(*(range(len(v)-1) for v in grid)) if occupied(*[(grid[k][j]+grid[k][j+1])/2 for k,j in enumerate(i)])}
def tee_occupied(x,y,z):
    outer=(abs(y)<w/2 or abs(x)<w/2 and y<0) and abs(z)<h/2
    inner=(abs(y)<w/2-t or abs(x)<w/2-t and y<0) and abs(z)<h/2-t
    return outer and not inner
cells=make_cells(grid,tee_occupied)
def mesh(grid,cells,origin):
    faces=[]
    for c in sorted(cells):
        for a in range(3):
            for s in [-1,1]:
                other=list(c);other[a]+=s
                if tuple(other) in cells:continue
                u,v=(a+1)%3,(a+2)%3;vs=[]
                for j,k in [(0,0),(1,0),(1,1),(0,1)]:
                    q=list(c);q[a]+=(s==1);q[u]+=j;q[v]+=k;vs.append(tuple(round(grid[i][q[i]]+origin[i],10) for i in range(3)))
                if s==-1:vs=vs[::-1]
                faces.extend([(vs[0],vs[1],vs[2]),(vs[0],vs[2],vs[3])])
    return faces
parts={'TEE-SUPPLY-001':mesh(grid,cells,center)};rows=[];ports=[]
for id,a,s,n in zip(ids,axes,signs,names):
    g=E[id]['geometry'];assert (g['width'],g['height'],g['wallThickness'])==(w,h,t);assert E[id]['levelId']==l['id'];assert E[id]['systemId']==E[ids[0]]['systemId']
    o=np.array([b['x'],b['y'],l['elevation']]);p0=np.array(g['start'])+o;p1=np.array(g['end'])+o;at=p1 if n=='inlet' else p0;far=p0 if n=='inlet' else p1;assert np.linalg.norm(at-center)<1e-9
    normal=np.zeros(3);normal[a]=s;length=float((far-center)@normal);assert np.linalg.norm(far-center-length*normal)<1e-9 and length>reach
    pos=center+reach*normal;lo=np.minimum(pos,far);hi=np.maximum(pos,far);u=1-a;lo[u]-=w/2;hi[u]+=w/2;lo[2]-=h/2;hi[2]+=h/2
    G=[[lo[i],hi[i]] if i==a else [lo[i],lo[i]+t,hi[i]-t,hi[i]] for i in range(3)]
    M=make_cells(G,lambda *p: not (lo[u]+t<p[u]<hi[u]-t and lo[2]+t<p[2]<hi[2]-t));parts[id]=mesh(G,M,[0,0,0])
    q=C[id]['flowM3S']; k=co[id];dyn=k['densityKgM3']*q*q/(2*k['innerAreaM2']**2); friction=k['darcyFactor']/k['hydraulicDiameterM'];
    # Keep original equivalent pressure and K assignment (inlet elbow is NOT a tee coefficient).
    local_elbow=k['localK'] if n=='inlet' else 0.; local_tee=k['localK'] if n!='inlet' else 0.
    dp_straight=friction*(length-reach)*dyn;dp_tee=(friction*reach+local_tee)*dyn;dp_elbow=local_elbow*dyn
    assert math.isclose(dp_straight+dp_tee+dp_elbow,C[id]['lossPa'],abs_tol=1e-12)
    rows.append(dict(objectId=id,portId='TEE-SUPPLY-001:'+n,oldLengthM=length,trimmedStraightLengthM=length-reach,teeAxisLengthM=reach,flowM3S=q,velocityMS=q/k['innerAreaM2'],darcyFactor=k['darcyFactor'],teeBranchK=local_tee,upstreamElbowK=local_elbow,straightLossPa=dp_straight,teeAllocationLossPa=dp_tee,upstreamElbowLossPa=dp_elbow,oldEquivalentLossPa=C[id]['lossPa'],manufacturer=None,qualifiedLossCurve=None,installationApproval=None))
    ports.append(dict(portId='TEE-SUPPLY-001:'+n,peerPortId=id+(':end' if n=='inlet' else ':start')+':trimmed-candidate',sourceObjectId=id,sourceObjectSHA256=C[id]['objectSHA256'],systemId=E[id]['systemId'],positionM=pos.tolist(),outwardNormal=normal.tolist(),peerOutwardNormal=(-normal).tolist(),flowDirection='in' if n=='inlet' else 'out',outerWidthM=w,outerHeightM=h,innerWidthM=w-2*t,innerHeightM=h-2*t,connectionLengthM=reach,status='candidate',physicalConnectionApproved=None))
assert abs(rows[0]['flowM3S']-sum(v['flowM3S'] for v in rows[1:]))<1e-12
# Closed MATERIAL boundary (open air ports). Signed tetra volume plus edge incidence.
def verify_mesh(faces):
    edges=Counter(); directed=Counter();vol=0.
    for f in faces:
        a,b,c=map(np.array,f);assert np.linalg.norm(np.cross(b-a,c-a))>1e-12;vol+=float((a-center)@np.cross(b-center,c-center))/6
        for u,v in zip(f,(f[1],f[2],f[0])):edges[tuple(sorted((u,v)))]+=1;directed[u,v]+=1
    assert all(n==2 for n in edges.values());assert all(n==directed[v,u] for (u,v),n in directed.items());assert vol>0
    return vol
volumes={k:verify_mesh(v) for k,v in parts.items()}
expected=(2*reach*w+(reach-w/2)*w)*h-(2*reach*(w-2*t)+(reach-w/2+t)*(w-2*t))*(h-2*t)
assert math.isclose(volumes['TEE-SUPPLY-001'],expected,abs_tol=1e-10)
for row in rows:assert math.isclose(volumes[row['objectId']],row['trimmedStraightLengthM']*(w*h-(w-2*t)*(h-2*t)),abs_tol=1e-9)
# Produce native editable faces and planar node detail. Model and hydraulic graph remain immutable.
receipt=dict(status='CANDIDATE-ONLY',installationApproved=False,installedService=None,sourceModelSHA256=sha(I/'model.json'),sourceCalculationSHA256=sha(I/'calculation.json'),sourceInputSHA256=sha(I/'input.json'),sourceThermalInputSHA256=raw['thermalInputSHA256'],sourceProjectSHA256=r['association']['projectSHA256'],geometrySource='Explicit synthetic 600x400mm outer section, 10mm wall, 350mm center-to-port; unqualified sharp tee',centerM=center.tolist(),ports=ports,hydraulics=rows,volumesM3=volumes,faceCounts={k:len(v) for k,v in parts.items()},coverage={'fittingsDetailed':1,'systemConnectedJunctionIssuesPrior':24,'calculatedRooms':2,'syntheticRooms':22,'realDenominator':None},limitations=['No approved IFC or BIM writeback; no actual fitting product data, clearances, insulation, joints or supports.','Pressure allocation preserves previous equivalent coefficients only; no measured tee curve, no changed hydraulic service.','Return junction now has an independent candidate; neither fitting has been adopted into the model.'])
(O/'tee-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');(O/'mesh.json').write_text(json.dumps(parts,indent=2)+'\n')
for name,rr in [('ports',ports),('pressure-allocation',rows),('material-volume',[dict(objectId=k,volumeM3=v) for k,v in volumes.items()])]:
    with (O/(name+'.csv')).open('w',newline='') as f:writer=csv.DictWriter(f,fieldnames=list(rr[0]));writer.writeheader();writer.writerows(rr)
d=ezdxf.new('R2010');d.units=6;m=d.modelspace()
for k,faces in parts.items():
    d.layers.new(k);[m.add_3dface([*f,f[-1]],dxfattribs={'layer':k}) for f in faces]
m.add_text('CANDIDATE ONLY '+receipt['sourceThermalInputSHA256'],dxfattribs={'height':.05,'insert':tuple(center+[0,0,1])});d.saveas(O/'tee-material-3D.dxf')
d=ezdxf.new('R2010');d.units=6;m=d.modelspace();d.layers.new('PORTS');d.layers.new('OUTER');d.layers.new('AIR')
# T outline and void outline in local node plane; port sections open on the three ends.
for layer,ww in [('OUTER',w),('AIR',w-2*t)]:
    a=ww/2;outline=[(-reach,-a),(-a,-a),(-a,-reach),(a,-reach),(a,-a),(reach,-a),(reach,a),(-reach,a)]
    m.add_lwpolyline([(center[0]+u,center[1]+v) for u,v in outline],close=True,dxfattribs={'layer':layer})
for p in ports:
    x,y,z=p['positionM'];m.add_circle((x,y),.025,dxfattribs={'layer':'PORTS'});m.add_text(p['portId'],dxfattribs={'height':.025,'insert':(x+.03,y+.03),'layer':'PORTS'})
m.add_text('CANDIDATE ONLY '+receipt['sourceThermalInputSHA256'],dxfattribs={'height':.025,'insert':(center[0]-1,center[1]+.8)});d.saveas(O/'tee-node-plan.dxf')
print('closed volumes',volumes,'tee analytic',expected,'faces',receipt['faceCounts'],'flow closure',rows[0]['flowM3S']-sum(v['flowM3S'] for v in rows[1:]))
