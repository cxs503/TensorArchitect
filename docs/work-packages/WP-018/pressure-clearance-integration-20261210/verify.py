"""Compare public solver outputs with independent node-pressure and convex-feasibility solutions."""
import json, sys, subprocess
from pathlib import Path
import numpy as np
from scipy.optimize import linprog, least_squares

repo=Path(__file__).resolve().parents[4]
rng=np.random.default_rng(128129)
ducts=[];terminals=[]
parents=['root','a','a','b','b','c']
for i,(key,parent) in enumerate(zip('abcdef',parents)):
    ducts.append(dict(id=key,parentId=parent,lossK=[4.,3.,1.1,2.3,4.4,0.][i],minFlowM3S=0,maxFlowM3S=100,source='declared verification coefficient'))
for key,k in zip('def',[3.6,2.8,5.2]):
    terminals.append(dict(id='out-'+key,ductId=key,lossK=k,minFlowM3S=0,maxFlowM3S=100,requiredFlowM3S=0.05,source='declared outlet resistance',limitSource='verification design flow'))
pressures=[10.,80.,900.]
trees=[dict(rootId='root',inletTotalPressurePa=p,pressureSource='prescribed inlet',densityKgM3=1.2,densitySource='constant',ducts=ducts,terminals=terminals) for p in pressures]
geometry=[]
for i in range(100):
    a=rng.uniform(-2,2,3);d=rng.normal(size=3)
    if i%20==0:d=np.array([1e-7,1e-6,2.])
    b=a+d;w,h=rng.uniform(.12,1.5,2);c=(a+b)/2+rng.normal(0,.8,3);half=rng.uniform(.1,.9,3)
    geometry.append([a.tolist(),b.tolist(),w,h,(c-half).tolist(),(c+half).tolist()])
geometry.append([[0.,0.,0.],[2.,0.,0.],1.,1.,[1.,.5,-.2],[1.5,.9,.2]])
js="""import fs from 'node:fs';
import {solvePressureDrivenSupplyTree as solve} from './dist/core/hvac/pressure-driven-supply-tree.js';
import {rectangularZoneRelation as classify} from './dist/core/mep-layout/rectangular-zone-clearance.js';
const x=JSON.parse(fs.readFileSync(0,'utf8'));
console.log(JSON.stringify({flows:x.trees.map(solve),relations:x.geometry.map(v=>classify(...v).relation)}));"""
data=subprocess.run(['node','--input-type=module','-e',js],input=json.dumps(dict(trees=trees,geometry=geometry)),text=True,capture_output=True,cwd=repo,check=True)
actual=json.loads(data.stdout);pressure_results=[]
for p,sol in zip(pressures,actual['flows']):
    # Unknowns are six edge flows and six downstream pressures. Equations enforce
    # each duct's loss and each node's mass balance or terminal pressure drop.
    def residual(x):
        flows=x[:6];pressure=dict(zip('abcdef',x[6:]));pressure['root']=p
        out=[(pressure[e['parentId']]-pressure[e['id']]-e['lossK']*q*q)/p for e,q in zip(ducts,flows)]
        for i,e in enumerate(ducts):
            children=[j for j,other in enumerate(ducts) if other['parentId']==e['id']]
            if children:out.append((flows[i]-sum(flows[j] for j in children))/np.sqrt(p))
            else:
                term=next(t for t in terminals if t['ductId']==e['id']);out.append((pressure[e['id']]-term['lossK']*flows[i]**2)/p)
        return out
    ref=least_squares(residual,[np.sqrt(p)/4]*6+[p/2]*6,bounds=(0,np.inf),gtol=1e-14,ftol=1e-14,xtol=1e-14)
    assert ref.success and max(abs(np.array(ref.fun)))<1e-10
    by_id={d['id']:d for d in sol['ducts']};err=max(abs(ref.x[i]-by_id[k]['flowM3S']) for i,k in enumerate('abcdef'))
    dp=max(abs(ref.x[i+6]-by_id[k]['outletTotalPressurePa']) for i,k in enumerate('abcdef'))
    assert err<1e-8 and dp<1e-7 and sol['conserved'] and not sol['engineeringApproved']
    pressure_results.append(dict(inletPa=p,maxAbsFlowErrM3s=err,maxAbsPressureErrPa=dp))
counts={}
for v,relation in zip(geometry,actual['relations']):
    a,b,w,h,lo,hi=v;a,b,lo,hi=map(np.array,(a,b,lo,hi));delta=b-a;u=delta/np.linalg.norm(delta);ux,uy,uz=u
    if abs(uz)>.99:side=np.array([uz,0,-ux])/np.hypot(uz,ux)
    else:side=np.array([-uy,ux,0])/np.hypot(ux,uy)
    axes=np.vstack((side,np.cross(u,side),u));centre=(a+b)/2;half=np.array([w,h,np.linalg.norm(delta)])/2
    normals=np.vstack((axes,-axes,np.eye(3),-np.eye(3)))
    rhs=np.concatenate((axes@centre+half,-axes@centre+half,hi,-lo))
    # Maximize the radius of a common inscribed sphere. Its sign distinguishes
    # disjoint interiors, touching boundaries and positive common interior.
    ref=linprog([0.,0.,0.,-1.],A_ub=np.column_stack((normals,np.ones(12))),b_ub=rhs,bounds=[(None,None)]*4,method='highs')
    assert ref.success
    r=ref.x[3];expected='overlap' if r>1e-8 else 'separated' if r< -1e-8 else 'boundary-review'
    assert expected==relation,(r,relation,expected)
    counts[expected]=counts.get(expected,0)+1
assert set(counts)=={'overlap','separated','boundary-review'}
Path(sys.argv[1]).write_text(json.dumps(dict(pressureChecks=pressure_results,clearanceCases=counts,seed=128129,engineeringSignoff=False),indent=2)+'\n')
