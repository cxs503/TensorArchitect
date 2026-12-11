import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoupledProductionExample} from '../../dist/core/structural/coupled-production-tools.js';
import {solveCoupledFootingFeedback,solveCoupledFootingUnilateral} from '../../dist/core/structural/coupled-footing-feedback.js';
import {recoverCoupledFootingMembers as recover} from '../../dist/core/structural/coupled-footing-member-recovery.js';
import {hashJSON} from '../../dist/core/production-data.js';
const sha='a'.repeat(64),src='Public synthetic footing recovery benchmark';
function fixture(unilateral){const model=createCoupledProductionExample({wall:true});model.frame.sourceRevision=1;model.frame.sourceModelHash=sha;return {format:unilateral?'tensorarchitect-coupled-footing-unilateral':'tensorarchitect-coupled-footing-feedback',schemaVersion:1,model,expectedSourceModelSHA256:sha,expectedSourceRevision:1,expectedModelSHA256:'',footings:model.frame.nodes.filter(n=>n.id.startsWith('B')).map(n=>({id:n.id,objectId:'F'+n.id,nodeId:n.id,centerM:n.position.slice(),lengthM:1,widthM:1,subgradeModulusNPerM3:20e6,source:src}))};}
async function bind(feedback){feedback.expectedModelSHA256=await hashJSON(feedback.model);const r=await (feedback.format.endsWith('unilateral')?solveCoupledFootingUnilateral:solveCoupledFootingFeedback)(feedback);return {format:'tensorarchitect-coupled-footing-member-recovery',schemaVersion:1,feedback,expectedFeedbackSHA256:await hashJSON(r)};}
function check(r){assert.equal(r.execution.maxSharedDisplacementDifference,0);assert.ok(r.execution.maxEquilibriumBackwardError<=1e-8);assert.ok(r.execution.energyResidual<=1e-8);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);}
const near=(a,b,t)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}, tol ${t}`);
test('two soil modes: independent uniform axial shortening, wall stress and zero plate curvature',async()=>{
 let maxAxial=0,maxStress=0,maxMoment=0;for(const mode of [false,true]){const p=fixture(mode);p.footings.slice(0,2).forEach(f=>f.subgradeModulusNPerM3*=2);const r=await recover(await bind(p));check(r);
 // 6000 N total, four columns 1e9 N/m each plus wall 2e9 N/m. 1 um compression, 50 um settlement.
 for(const m of r.frameMembers){const q=m.localEndForces;for(let i=0;i<12;i++){const ref=i===0?1000:i===6?-1000:0;near(q[i],ref,1e-5);if(i===0||i===6)maxAxial=Math.max(maxAxial,Math.abs(q[i]-ref)/1000);}}
 for(const w of r.wallElements){near(w.strain[1],-1e-6/3,1e-12);near(w.stressPa[1],-10000,1e-4);maxStress=Math.max(maxStress,Math.abs(w.stressPa[1]+10000)/10000);near(w.stressPa[0],0,1e-4);near(w.stressPa[2],0,1e-4);}
 for(const b of r.plateElements){near(b.centerDeflectionM,51e-6,1e-12);for(const x of [...b.bendingMomentPerWidthNmPerM,...b.transverseShearPerWidthNPerM]){near(x,0,1e-5);maxMoment=Math.max(maxMoment,Math.abs(x));}}}
 console.log('axial relative',maxAxial,'wall relative',maxStress,'zero plate resultant max',maxMoment);
});
test('unilateral partial contact: manufactured rigid tilt gives zero elastic actions',async()=>{
 const p=fixture(true),z=.0001,ry=.001;p.model.plate.elements[0].pressurePa=0;p.model.frame.loadCases[0].nodalLoads=p.footings.map(v=>{const c=z-ry*v.centerM[0],cut=c/ry,k=v.subgradeModulusNPerM3;let P=0,M=0;if(cut<=-.5){P=-k*c;M=-k*ry/12;}else if(cut<.5){P=k*ry*(.5-cut)**2/2;M=-P*(cut+1)/3;}return {nodeId:v.nodeId,forces:[0,0,-P],moments:[0,-M,0]};});
 const r=await recover(await bind(p));check(r);assert.equal(r.footings.filter(f=>f.contactStatus==='partial-contact').length,2);let max=0;for(const q of [...r.frameMembers.map(m=>m.localEndForces),...r.wallElements.map(w=>w.stressPa),...r.plateElements.map(b=>[...b.bendingMomentPerWidthNmPerM,...b.transverseShearPerWidthNPerM])])for(const v of q){near(v,0,1e-4);max=Math.max(max,Math.abs(v));}console.log('rigid tilt max absolute recovered action',max);
});
test('asymmetric settlement produces nonzero elastic moments and independently recovered axial forces',async()=>{
 const p=fixture(false);p.footings[0].subgradeModulusNPerM3*=5;const r=await recover(await bind(p));check(r);let max=0;for(const m of r.frameMembers){const d=m.localDisplacement,q=m.localEndForces,ref=30e9*.1*(d[6]-d[0])/3;near(q[6],ref,1e-5);near(q[0],-ref,1e-5);max=Math.max(max,Math.abs(q[6]-ref));near(q[1]+q[7],0,1e-5);near(q[2]+q[8],0,1e-5);near(q[4]+q[10]-3*q[8],0,1e-5);near(q[5]+q[11]+3*q[7],0,1e-5);}assert.ok(r.plateElements.some(e=>e.bendingMomentPerWidthNmPerM.some(x=>Math.abs(x)>1e-3)));console.log('asymmetric axial force max absolute difference',max,'plate moments',r.plateElements.map(x=>x.bendingMomentPerWidthNmPerM),'equilibrium',r.execution);
});
test('stale digest, changed model, unsupported mode and unknown fields fail closed',async()=>{
 for(const mutate of [p=>p.expectedFeedbackSHA256='b'.repeat(64),p=>p.expectedFeedbackSHA256=null,p=>p.feedback.model.plate.elements[0].pressurePa++,p=>p.feedback.expectedSourceRevision++,p=>p.feedback.format='unsupported',p=>p.approved=true]){const p=await bind(fixture(false));mutate(p);await assert.rejects(()=>recover(p));}
});
