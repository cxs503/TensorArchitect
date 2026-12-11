import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoupledProductionExample} from '../../dist/core/structural/coupled-production-tools.js';
import {solveCoupledFootingFeedback,solveCoupledFootingUnilateral} from '../../dist/core/structural/coupled-footing-feedback.js';
import {evaluateUnilateralFooting as evaluate} from '../../dist/core/structural/footing-unilateral-tangent.js';
import {solveRigidFootingContact} from '../../dist/core/structural/rigid-footing-contact.js';
import {hashJSON} from '../../dist/core/production-data.js';
const src='Public synthetic unilateral rigid footing benchmark',sha='a'.repeat(64),near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
function fixture(){const model=createCoupledProductionExample({wall:true});model.frame.sourceRevision=1;model.frame.sourceModelHash=sha;return {format:'tensorarchitect-coupled-footing-unilateral',schemaVersion:1,model,expectedSourceModelSHA256:sha,expectedSourceRevision:1,expectedModelSHA256:'',footings:model.frame.nodes.filter(n=>n.id.startsWith('B')).map(n=>({id:n.id,objectId:'F'+n.id,nodeId:n.id,centerM:n.position.slice(),lengthM:1,widthM:1,subgradeModulusNPerM3:20e6,source:src}))};}
async function bind(p){p.expectedModelSHA256=await hashJSON(p.model);return p;}
async function run(p){return solveCoupledFootingUnilateral(await bind(p));}
function verify(r){assert.equal(r.status,'partial-unilateral-equilibrium');for(const key of ['freeBackwardError','forceResidual','momentResidual','energyResidual'])assert.ok(r.execution[key]<=1e-8,`${key} ${r.execution[key]}`);for(const f of r.footings)assert.ok(f.cornerPressurePa.every(x=>x>=0));assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.readyForConstruction,false);}
test('one-way triangular pressure and tangent against closed form; zero/open and full contact',()=>{
 const s=evaluate(1,1,20e6,[-.0001,0,.001]);near(s.contactAreaM2,.6); // penetration=.0001+.001*x, x >= -.1
 const peak=12000,P=.5*.6*peak,ex=(-.1+2*.5)/3;
 near(-s.internal[0],P);near(-s.internal[2],-P*ex);near(s.energyJ,20e6*.6*.0006**2/6);near(Math.max(...s.cornerPressurePa),peak);assert.equal(s.contactStatus,'partial-contact');
 const full=evaluate(2,3,20e6,[-.002,.0002,.0003]);assert.equal(full.contactStatus,'full-contact');near(full.tangent[0][0],120e6);near(full.tangent[1][1],90e6);near(full.tangent[2][2],40e6);const open=evaluate(2,3,20e6,[.002,0,0]);assert.equal(open.contactStatus,'open');assert.deepEqual(open.internal,[0,0,0]);assert.equal(open.energyJ,0);
});
test('biaxial clipped pressure integral and tangent finite differences',()=>{
 let max=0;for(const c of [[-.0001,.001,.0012],[.0001,.001,-.0012],[-.002,.0003,.0002]]){
  const L=2,B=1.5,k=20e6,s=evaluate(L,B,k,c),h=1e-9;
  for(let j=0;j<3;j++){const plus=c.slice(),minus=c.slice();plus[j]+=h;minus[j]-=h;const a=evaluate(L,B,k,plus),b=evaluate(L,B,k,minus);for(let i=0;i<3;i++){const derivative=(a.internal[i]-b.internal[i])/(2*h),err=Math.abs(derivative-s.tangent[i][j])/Math.max(1,k*L*B);max=Math.max(max,err);assert.ok(err<1e-8);near(s.tangent[i][j],s.tangent[j][i]);}}
  const P=-s.internal[0],ex=s.internal[2]/P,ey=-s.internal[1]/P;
  if(Math.abs(2*ex/L)<=.8&&Math.abs(2*ey/B)<=.8){const old=solveRigidFootingContact({lengthM:L,widthM:B,subgradeModulusNPerM3:k,verticalLoadN:P,eccentricityXM:ex,eccentricityYM:ey,sources:Object.fromEntries(['lengthM','widthM','subgradeModulusNPerM3','verticalLoadN','eccentricityXM','eccentricityYM'].map(x=>[x,src]))});near(old.contactAreaM2,s.contactAreaM2);near(old.settlement.centerM,-c[0]);near(old.settlement.slopeX,c[2]);near(old.settlement.slopeY,-c[1]);}
 }console.log('finite difference normalized tangent max',max);
});
// Manufacture loads without using either contact evaluator or assembled structural stiffness:
// rigid motion generates no frame/plate/wall strains. Each 1m x 1m footing has
// linear pressure in x with analytic rectangular or triangular resultant.
function tilt(p,z,ry){p.model.plate.elements[0].pressurePa=0;const exact=new Map();p.model.frame.loadCases[0].nodalLoads=p.footings.map(v=>{const c=z-ry*v.centerM[0],cut=c/ry,k=v.subgradeModulusNPerM3;let P=0,M=0,area=0,peak=0;if(cut<=-.5){area=1;P=-k*c;M=-k*ry/12;peak=k*(-c+ry*.5);}else if(cut<.5){area=.5-cut;peak=k*ry*area;P=peak*area/2;M=-P*(cut+1)/3;}exact.set(v.id,{P,M,area,peak});return {nodeId:v.nodeId,forces:[0,0,-P],moments:[0,-M,0]};});return exact;}
test('actual wall/plate/frame displacement feedback with partial contact and independent triangular pressure',async()=>{
 const p=fixture(),z=.0001,ry=.001,ref=tilt(p,z,ry),r=await run(p);verify(r);assert.ok(r.execution.iterations>0);let displacement=0,force=0;
 for(const n of p.model.frame.nodes){const [x,y,h]=n.position,expect=[ry*h,0,z-ry*x,0,ry,0];r.frameNodes.find(v=>v.id===n.id).displacement.forEach((v,i)=>{displacement=Math.max(displacement,Math.abs(v-expect[i]));near(v,expect[i],1e-10);});}
 for(const f of r.footings){const a=ref.get(f.id);near(f.contactAreaM2,a.area);near(f.centerReaction[0],a.P);near(f.centerReaction[2],a.M);near(Math.max(...f.cornerPressurePa),a.peak);force=Math.max(force,Math.abs(f.centerReaction[0]-a.P)/Math.max(1,a.P),Math.abs(f.centerReaction[2]-a.M)/Math.max(1,Math.abs(a.M)));}
 assert.equal(r.footings.filter(f=>f.contactStatus==='partial-contact').length,2);console.log('partial contact',r.footings.map(f=>({id:f.id,area:f.contactAreaM2,force:f.centerReaction[0],peak:Math.max(...f.cornerPressurePa)})),'iterations',r.execution.iterations,'displacement error',displacement,'reaction relative error',force,'residuals',r.execution);
 const old=structuredClone(p);old.format='tensorarchitect-coupled-footing-feedback';await assert.rejects(()=>solveCoupledFootingFeedback(old),/tensile corner/);
});
test('complete local lift-off retains equilibrium when other supports stabilize the assembly',async()=>{
 const p=fixture(),z=.0008,ry=.001,ref=tilt(p,z,ry),r=await run(p);verify(r);for(const f of r.footings){const a=ref.get(f.id);near(f.contactAreaM2,a.area);near(f.centerReaction[0],a.P);near(f.centerReaction[2],a.M);}assert.equal(r.footings.filter(f=>f.contactStatus==='open').length,2);for(const f of r.footings.filter(f=>f.contactStatus==='open'))assert.ok(f.centerReaction.every(x=>x===0));console.log('open supports',r.footings.map(f=>[f.id,f.contactStatus,f.centerReaction[0]]),'iterations',r.execution.iterations);
});
test('full contact solution agrees with existing bilateral solver and shared nodes',async()=>{
 const p=fixture(),r=await run(p),old=structuredClone(p);old.format='tensorarchitect-coupled-footing-feedback';const a=await solveCoupledFootingFeedback(old);verify(r);assert.equal(r.execution.iterations,0);for(let i=0;i<r.frameNodes.length;i++)r.frameNodes[i].displacement.forEach((v,j)=>near(v,a.frameNodes[i].displacement[j],1e-12));for(let i=0;i<r.footings.length;i++){assert.equal(r.footings[i].contactStatus,'full-contact');r.footings[i].centerReaction.forEach((v,j)=>near(v,a.footings[i].centerReaction[j]));}for(const l of p.model.connections){const f=r.frameNodes.find(v=>v.id===l.frameNodeId),b=r.plateNodes.find(v=>v.id===l.plateNodeId);near(b.localDisplacement[0],-f.displacement[2]);near(b.localDisplacement[1],f.displacement[4]);near(b.localDisplacement[2],-f.displacement[3]);}
});
test('all supports uplift under net upward load fails closed; invalid geometry and digest rejected',async()=>{
 const p=fixture();p.model.plate.elements[0].pressurePa=-1000;p.model.frame.loadCases[0].nodalLoads=[];await assert.rejects(()=>run(p),/singular|did not converge|line search/);
 for(const mutate of [p=>p.footings=[],p=>p.footings[0].subgradeModulusNPerM3=0,p=>p.footings[0].lengthM=5,p=>p.footings[0].source='',p=>p.expectedSourceRevision++,p=>p.footings[0].centerM[2]=1]){const q=fixture();mutate(q);await assert.rejects(()=>run(q));}await assert.rejects(()=>solveCoupledFootingUnilateral(fixture()),/identity/);
});
test('independent midpoint grid converges for oblique contact including dominant-axis exchange',()=>{
 const L=2,B=1.5,k=20e6;let max=0;for(const c of [[.0001,.001,-.0012],[-.00015,.002,.0004]]){
  const s=evaluate(L,B,k,c),integrate=n=>{const r=[0,0,0],a=L*B/n**2;for(let i=0;i<n;i++)for(let j=0;j<n;j++){const x=L*((i+.5)/n-.5),y=B*((j+.5)/n-.5),f=k*Math.max(0,-c[0]-c[1]*y+c[2]*x)*a;r[0]-=f;r[1]-=f*y;r[2]+=f*x;}return r;};
  const error=r=>Math.max(...r.map((v,i)=>Math.abs(v-s.internal[i])/Math.max(1,Math.abs(s.internal[i])))),coarse=error(integrate(100)),fine=error(integrate(800));assert.ok(fine<coarse/20);assert.ok(fine<1e-5);max=Math.max(max,fine);console.log('grid convergence',coarse,fine);
 }console.log('fine grid max normalized force error',max);
});

import "./coupled-footing-actions.test.mjs";
