import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleMeshPlateDynamics,solveMeshPlateModal} from '../../dist/core/structural/mesh-plate-modal.js';
const src='Public synthetic dynamic validation',rho=2500;
export function fixture(n,{k=0,free=false,distort=false,hole=false}={}){
 const nodes=[],elements=[],id=(i,j)=>'N'+(j*(n+1)+i);
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
  const inside=i>0&&i<n&&j>0&&j<n,dx=distort&&inside?.16*Math.sin(i*2.3+j*.9)*4/n:0,dy=distort&&inside?.16*Math.cos(i*.8+j*1.7)*3/n:0;
  nodes.push({id:id(i,j),xM:4*i/n+dx,yM:3*j/n+dy,fixed:free?[false,false,false]:[i===0||i===n||j===0||j===n,j===0||j===n,i===0||i===n],supportSource:src});
 }
 for(let j=0;j<n;j++)for(let i=0;i<n;i++)if(!hole||i!==Math.floor(n/2)||j!==Math.floor(n/2))elements.push({id:'E'+(j*n+i),nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:0,source:src});
 return {format:'tensorarchitect-mesh-plate-modal',schemaVersion:1,modeCount:6,mass:{densityKgPerM3:rho,source:src},model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.12,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:k,nodes,elements,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}}};
}
const rel=(a,b)=>Math.abs(a-b)/Math.abs(b);
function analytic(p,m=1,n=1){
 const t=p.model.thicknessM,E=p.model.EPa,nu=p.model.nu,D=E*t**3/(12*(1-nu**2)),S=p.model.shearCorrection*E*t/(2*(1+nu)),l=(m*Math.PI/4)**2+(n*Math.PI/3)**2;
 const a=(S*l+p.model.foundationModulusNPerM3)/(rho*t),d=(D*l+S)/(rho*t**3/12),b=-S*Math.sqrt(l)/Math.sqrt(rho*t*rho*t**3/12);
 return Math.sqrt(2*(a*d-b*b)/(a+d+Math.hypot(a-d,2*b)))/(2*Math.PI);
}
const check=r=>{assert.ok(r.execution.maxRelativeResidual<=1e-7);assert.ok(r.execution.maxMassOrthogonalityError<=1e-8);assert.ok(r.mass.cumulativePhysicalMassRatio<=1+1e-8);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);};
test('consistent mass and rotary inertia preserve independent polygon area with distortion and hole',()=>{
 const p=fixture(5,{distort:true,hole:true}),a=assembleMeshPlateDynamics({model:p.model,mass:p.mass}),by=new Map(p.model.nodes.map(n=>[n.id,n]));
 let area=0;for(const e of p.model.elements){const xy=e.nodeIds.map(id=>by.get(id));area+=xy.reduce((s,u,i)=>{const v=xy[(i+1)%4];return s+u.xM*v.yM-v.xM*u.yM},0)/2;}
 assert.ok(area<12);assert.ok(rel(a.physicalMassKg,rho*p.model.thicknessM*area)<1e-10);assert.ok(rel(a.rotaryInertiaKgM2,rho*p.model.thicknessM**3*area/12)<1e-10);
 // Independent closed-form regular single element consistent mass: diag 4, edge 2, diagonal 1, factor area/36.
 const q=fixture(1),b=assembleMeshPlateDynamics({model:q.model,mass:q.mass}),idx=[0,1,3,2],row=[4,2,1,2];
 for(let d=0;d<3;d++)for(let j=0;j<4;j++)assert.ok(rel(b.M[d][3*idx[j]+d],row[j]*(d===0?b.physicalMassKg:b.rotaryInertiaKgM2)/36)<1e-10);
 console.log('mass partition',JSON.stringify({area,mass:a.physicalMassKg,rotary:a.rotaryInertiaKgM2,residual:a.massResidual}));
});
test('free bilateral foundation has exact uniform translation eigenfrequency',()=>{
 const p=fixture(3,{free:true,k:2e7,distort:true}),r=solveMeshPlateModal(p),expected=Math.sqrt(p.model.foundationModulusNPerM3/(rho*p.model.thicknessM))/(2*Math.PI),mode=r.modes.reduce((a,b)=>a.verticalEffectiveMassKg>b.verticalEffectiveMassKg?a:b);
 assert.ok(rel(mode.frequencyHz,expected)<1e-8);assert.ok(rel(mode.verticalEffectiveMassKg,r.mass.physicalMassKg)<1e-8);check(r);
 console.log('foundation',JSON.stringify({expected,actual:mode.frequencyHz,ratio:mode.verticalEffectiveMassKg/r.mass.physicalMassKg,execution:r.execution}));
});
test('simply supported Mindlin fundamental frequency converges to independent continuum solution',()=>{
 for(const k of [0,2e7]){let previous=Infinity;for(const n of [3,6,9]){const p=fixture(n,{k}),r=solveMeshPlateModal(p),expected=analytic(p),e=rel(r.modes[0].frequencyHz,expected);check(r);console.log('convergence',JSON.stringify({k,n,expected,actual:r.modes[0].frequencyHz,error:e,execution:r.execution}));assert.ok(e<previous);previous=e;}assert.ok(previous<=.02);}
});
test('reject missing density/source, pressure/prestress, free mechanisms and invalid mode count',()=>{
 for(const change of [p=>p.mass.densityKgPerM3=0,p=>delete p.mass.densityKgPerM3,p=>p.mass.source='',p=>p.model.elements[0].pressurePa=100,p=>p.model.nodes.forEach(n=>n.fixed=[false,false,false]),p=>p.modeCount=0,p=>p.modeCount=1.5,p=>p.modeCount=25,p=>p.model.elements[0].nodeIds.reverse()]){const p=fixture(3);change(p);assert.throws(()=>solveMeshPlateModal(p));}
});
