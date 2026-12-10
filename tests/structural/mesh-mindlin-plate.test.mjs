import test from 'node:test';
import assert from 'node:assert/strict';
import {solveMeshMindlinPlate} from '../../dist/core/structural/mesh-mindlin-plate.js';
import {solveRectangularMindlinPlate} from '../../dist/core/structural/rectangular-mindlin-plate.js';
const src='Synthetic independent numerical test; not a project condition';
const rel=(a,b)=>Math.abs(a-b)/Math.max(1e-30,Math.abs(b));
export function mesh(n=4,{distort=false,hole=false,k=0,free=false,nonuniform=false,thickness=.12}={}){
 const nodes=[],elements=[],id=(i,j)=>'N'+(j*(n+1)+i);
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const inside=i>0&&i<n&&j>0&&j<n,dx=distort&&inside?.22*Math.sin(i*2.3+j*.9)*4/n:0,dy=distort&&inside?.22*Math.cos(i*.8+j*1.7)*3/n:0;nodes.push({id:id(i,j),xM:4*i/n+dx,yM:3*j/n+dy,fixed:free?[false,false,false]:[i===0||i===n||j===0||j===n,j===0||j===n,i===0||i===n],supportSource:src});}
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){if(hole&&i===Math.floor(n/2)&&j===Math.floor(n/2))continue;elements.push({id:'E'+(j*n+i),nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:nonuniform?100+25*i-10*j:100,source:src});}
 return {format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:thickness,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:k,nodes,elements,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}};
}
function reference(p){const D=p.EPa*p.thicknessM**3/(12*(1-p.nu**2)),S=p.shearCorrection*p.EPa*p.thicknessM/(2*(1+p.nu));let z=0;for(let i=1;i<=201;i+=2)for(let j=1;j<=201;j+=2){const lambda=(i*Math.PI/4)**2+(j*Math.PI/3)**2;z+=1600/(Math.PI**2*i*j)*Math.sin(i*Math.PI/2)*Math.sin(j*Math.PI/2)/(D*lambda**2*S/(S+D*lambda)+p.foundationModulusNPerM3)}return z;}
function oldInput(p,n){const edge=fixed=>({fixed,source:src});return {format:'tensorarchitect-rectangular-mindlin-plate',schemaVersion:1,lengthM:4,widthM:3,thicknessM:p.thicknessM,EPa:p.EPa,nu:p.nu,shearCorrection:p.shearCorrection,subdivisionsX:n,subdivisionsY:n,pressurePa:100,foundationModulusNPerM3:p.foundationModulusNPerM3,edgeRestraints:{left:edge([true,false,true]),right:edge([true,false,true]),bottom:edge([true,true,false]),top:edge([true,true,false])},sources:{geometry:src,material:src,pressure:src,foundation:src,shearCorrection:src}};}
const balance=r=>{assert.ok(r.execution.maxFreeBackwardError<=1e-9);assert.ok(r.execution.verticalForceRelativeResidual<=1e-6);assert.ok(r.execution.energyRelativeResidual<=1e-6);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false)};
test('regular mesh reproduces retained rectangular solver and independent continuum at three levels',()=>{
 for(const k of [0,2e7]){let previous=Infinity;for(const n of [4,8,12]){const p=mesh(n,{k}),r=solveMeshMindlinPlate(p),a=solveRectangularMindlinPlate(oldInput(p,n)),center=r.nodes[n/2*(n+1)+n/2].deflectionM,e=rel(center,reference(p));assert.ok(rel(center,a.nodes[n/2*(n+1)+n/2].deflectionM)<1e-8);assert.ok(e<previous);previous=e;assert.ok(rel(r.parameters.areaM2,12)<1e-12);balance(r);console.log('regular',k,n,e)}assert.ok(previous<.025);}
});
test('distorted mesh on same rectangular boundary converges toward independent center reference',()=>{
 let previous=Infinity;for(const n of [4,8,12]){const p=mesh(n,{distort:true}),r=solveMeshMindlinPlate(p); // Compare field at true center with inverse isoparametric interpolation, not the displaced center node.
 const x=2,y=1.5,es=new Map(r.nodes.map(n=>[n.id,n]));let value=null;for(const el of r.elements){const pts=el.nodeIds.map(i=>es.get(i));let u=0,v=0;for(let k=0;k<12;k++){const X=[-1,1,1,-1],Y=[-1,-1,1,1],N=X.map((a,i)=>(1+a*u)*(1+Y[i]*v)/4),dr=X.map((a,i)=>a*(1+Y[i]*v)/4),ds=Y.map((a,i)=>a*(1+X[i]*u)/4),sum=(a,key)=>a.reduce((s,z,i)=>s+z*pts[i][key],0),rx=x-sum(N,'xM'),ry=y-sum(N,'yM'),a=sum(dr,'xM'),b=sum(ds,'xM'),c=sum(dr,'yM'),d=sum(ds,'yM'),det=a*d-b*c;if(Math.abs(det)<1e-14)break;u+=(d*rx-b*ry)/det;v+=(a*ry-c*rx)/det;}if(Math.abs(u)<=1+1e-8&&Math.abs(v)<=1+1e-8){const N=[-1,1,1,-1].map((a,i)=>(1+a*u)*(1+[-1,-1,1,1][i]*v)/4);value=N.reduce((s,z,i)=>s+z*pts[i].deflectionM,0);break;}}assert.notEqual(value,null);const e=rel(value,reference(p));console.log('distorted',n,e);assert.ok(e<previous);previous=e;balance(r)}assert.ok(previous<.035);
});
test('openings and distorted cells: exact uniform free-foundation solution and independent polygon area',()=>{
 const p=mesh(5,{hole:true,distort:true,k:2e7,free:true}),r=solveMeshMindlinPlate(p),by=new Map(p.nodes.map(n=>[n.id,n]));let area=0;for(const e of p.elements){const pts=e.nodeIds.map(i=>by.get(i));area+=pts.reduce((s,a,i)=>{const b=pts[(i+1)%4];return s+a.xM*b.yM-b.xM*a.yM},0)/2;}assert.ok(area<12);assert.ok(rel(r.parameters.areaM2,area)<1e-12);assert.ok(rel(r.execution.appliedForceN,area*100)<1e-12);const error=Math.max(...r.nodes.map(n=>rel(n.deflectionM,100/2e7)));console.log('open-hole free patch',area,error);assert.ok(error<1e-8);balance(r);
});
test('piecewise pressure, rotation and translation preserve force and deflection for clamped perimeter',()=>{
 const p=mesh(5,{distort:true,hole:true,nonuniform:true});for(const n of p.nodes){if(n.fixed[0])n.fixed=[true,true,true]}const r=solveMeshMindlinPlate(p),q=structuredClone(p),a=.41,c=Math.cos(a),s=Math.sin(a);for(const n of q.nodes){const {xM:x,yM:y}=n;n.xM=100+c*x-s*y;n.yM=200+s*x+c*y;}const z=solveMeshMindlinPlate(q);assert.ok(rel(r.execution.appliedForceN,z.execution.appliedForceN)<1e-10);assert.ok(Math.max(...r.nodes.map((v,i)=>Math.abs(v.deflectionM-z.nodes[i].deflectionM)))/Math.max(...r.nodes.map(v=>Math.abs(v.deflectionM)))<1e-8);balance(r);balance(z);
});
test('reject invalid topology, unrestrained system, unavailable conditions and nonconforming geometry',()=>{
 const cases=[p=>p.elements[0].nodeIds.reverse(),p=>p.elements.push({...p.elements[0],id:'duplicate'}),p=>p.nodes[1].xM=p.nodes[0].xM,p=>p.nodes[0].supportSource='',p=>p.elements[0].pressurePa=null,p=>p.nodes.forEach(n=>n.fixed=[false,false,false]),p=>p.elements[0].nodeIds[1]='unknown',p=>p.elements.splice(0,1),p=>p.nodes[6].xM=9,p=>p.nodes[2].fixed=[true,false,null],p=>p.sources.material=''];for(const change of cases){const p=mesh();change(p);assert.throws(()=>solveMeshMindlinPlate(p));}console.log('negative cases',cases.length);
});

import './plate-frame-coupling.test.mjs';
