import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {normalizeFrame3D,solveLinearFrame3D,runFrame3DLoadCombinations,exportFrame3DCalculationHTML,FRAME3D_LIMITS} from '../dist/core/structural-frame3d.js';

const example=JSON.parse(fs.readFileSync(new URL('../examples/engineering/frame3d-cantilever.json',import.meta.url),'utf8'));
const near=(actual,expected,tolerance=1e-9)=>assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1e-7,Math.abs(expected)),`${actual} differs from ${expected}`);
const vectorNear=(actual,expected,tolerance)=>actual.forEach((v,i)=>near(v,expected[i],tolerance));
function beam(){const model=structuredClone(example);model.loadCases=[{id:'L',name:'独立解析载荷',source:'合成独立解析基准',nodalLoads:[],memberLoads:[]}];model.combinations=[];return model;}
function endLoad(forces=[0,0,0],moments=[0,0,0]){const model=beam();model.loadCases[0].nodalLoads=[{nodeId:'B',forces,moments}];return model;}
const tip=result=>result.nodes.find(n=>n.id==='B');
const root=result=>result.nodes.find(n=>n.id==='A');
const reference={E:200e9,G:80e9,A:.02,Iy:2e-5,Iz:5e-5,J:1e-5,L:4};
function assertBalanced(r){assert.equal(r.converged,true);assert.ok(r.residuals.relativeForce<1e-10);assert.ok(r.residuals.relativeMoment<1e-10);assert.ok(r.residuals.relativeGlobalForce<1e-10);assert.ok(r.residuals.relativeGlobalMoment<1e-10);for(const field of ['engineeringApproved','regulatoryComplianceChecked','readyForConstruction'])assert.equal(r[field],false);}

test('cantilever bending about both principal axes agrees with independent closed-form displacement and rotation',()=>{
  const {E,Iy,Iz,L}=reference,Py=-2000,Pz=3000;
  const r=solveLinearFrame3D(endLoad([0,Py,Pz]));assertBalanced(r);
  vectorNear(tip(r).displacement,[0,Py*L**3/(3*E*Iz),Pz*L**3/(3*E*Iy)]);
  vectorNear(tip(r).rotation,[0,-Pz*L**2/(2*E*Iy),Py*L**2/(2*E*Iz)]);
  vectorNear(root(r).reactionForces,[0,-Py,-Pz]);vectorNear(root(r).reactionMoments,[0,Pz*L,-Py*L]);
});

test('axial, torsional and end-moment response has correct 3D signs and independent units',()=>{
  const {E,G,A,Iy,Iz,J,L}=reference,N=1000,T=400,My=500,Mz=-600;
  const r=solveLinearFrame3D(endLoad([N,0,0],[T,My,Mz]));assertBalanced(r);
  vectorNear(tip(r).displacement,[N*L/(E*A),Mz*L**2/(2*E*Iz),-My*L**2/(2*E*Iy)]);
  vectorNear(tip(r).rotation,[T*L/(G*J),My*L/(E*Iy),Mz*L/(E*Iz)]);
  vectorNear(root(r).reactionMoments,[-T,-My,-Mz]);near(r.members[0].sectionForceExtrema.T.max.value,T);
});

test('combined six-component tip load matches separately derived analytical values',()=>{
  const r=solveLinearFrame3D(example,{loadCaseId:'P'});assertBalanced(r);
  vectorNear(tip(r).displacement,[.000001,-.004746666666666667,.015]);
  vectorNear(tip(r).rotation,[.002,-.0055,-.00184]);
  vectorNear(root(r).reactionForces,[-1000,2000,-3000]);vectorNear(root(r).reactionMoments,[-400,11500,8600]);
  assert.equal(r.members[0].objectId,'SYNTHETIC-BEAM-1');assert.match(r.inputHash,/^fnv1a64:/);
});

test('uniform transverse, axial and twisting loads include the consistent load vector',()=>{
  const model=beam(),{E,G,A,Iy,Iz,J,L}=reference,q=[120,-230,340],mx=85;
  model.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:q,torsionPerLength:mx}];
  const r=solveLinearFrame3D(model);assertBalanced(r);
  vectorNear(tip(r).displacement,[q[0]*L**2/(2*E*A),q[1]*L**4/(8*E*Iz),q[2]*L**4/(8*E*Iy)]);
  vectorNear(tip(r).rotation,[mx*L**2/(2*G*J),-q[2]*L**3/(6*E*Iy),q[1]*L**3/(6*E*Iz)]);
  vectorNear(root(r).reactionForces,q.map(v=>-v*L));vectorNear(root(r).reactionMoments,[-mx*L,q[2]*L**2/2,-q[1]*L**2/2]);
});

test('simply supported uniform loads recover internal quartic deflection despite zero end translations',()=>{
  const model=beam(),{E,Iy,Iz,L}=reference,qy=-230,qz=340;
  model.nodes[0].restraints=[true,true,true,true,false,false];model.nodes[1].restraints=[false,true,true,false,false,false];
  model.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:[0,qy,qz]}];
  const r=solveLinearFrame3D(model,{samplesPerMember:12});assertBalanced(r);
  vectorNear(tip(r).displacement,[0,0,0]);
  const middle=r.members[0].samples[6];near(middle.localDisplacement[1],5*qy*L**4/(384*E*Iz));near(middle.localDisplacement[2],5*qz*L**4/(384*E*Iy));
  near(middle.Mz,-qy*L**2/8);near(middle.My,qz*L**2/8);
  near(r.members[0].sectionForceExtrema.Mz.max.x,L/2);near(r.members[0].sectionForceExtrema.My.max.x,L/2);
  assert.ok(r.maxSampledDisplacement>r.maxNodalDisplacement);
});

test('fixed-end axial and distributed twist recover interior deformation bubble terms',()=>{
  const model=beam(),{E,G,A,J,L}=reference,qx=120,mx=85;
  model.nodes[1].restraints=[true,true,true,true,true,true];model.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:[qx,0,0],torsionPerLength:mx}];
  const r=solveLinearFrame3D(model);assertBalanced(r);
  assert.equal(r.dofs.free,0);near(r.members[0].samples[6].localDisplacement[0],qx*L**2/(8*E*A));near(r.members[0].samples[6].twist,mx*L**2/(8*G*J));
  near(root(r).reactionForces[0],-qx*L/2);near(tip(r).reactionMoments[0],-mx*L/2);
});

test('strain energy includes the uniform-load particular solution even when all nodal DOFs vanish',()=>{
  const model=beam(),{E,Iz,L}=reference,q=-250;
  model.nodes[1].restraints=[true,true,true,true,true,true];model.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:[0,q,0]}];
  const r=solveLinearFrame3D(model);assertBalanced(r);assert.equal(r.nodalQuadraticEnergy,0);
  near(r.strainEnergy,q*q*L**5/(1440*E*Iz));assert.ok(r.strainEnergy>0);
  const cantilever=solveLinearFrame3D(endLoad([0,q,0]));near(cantilever.strainEnergy,.5*q*tip(cantilever).displacement[1]);
});

test('explicit gravity uses density and area, transforms to local axes and preserves physical weight',()=>{
  const r=solveLinearFrame3D(example,{loadCaseId:'G'}),{E,Iy,L}=reference,q=-7850*.02*9.81;assertBalanced(r);
  near(tip(r).displacement[2],q*L**4/(8*E*Iy));near(root(r).reactionForces[2],-q*L);
  near(r.members[0].uniformLoad.forcePerLength[2],q);
  const input=structuredClone(example);delete input.materials[0].density;assert.throws(()=>normalizeFrame3D(input),/density/);
});

test('arbitrary rigid rotation preserves displacements, rotations and reactions',()=>{
  const original=endLoad([1000,-2000,3000],[400,500,-600]),a=Math.PI/5,b=Math.PI/7,c=Math.cos(a),s=Math.sin(a),d=Math.cos(b),t=Math.sin(b);
  const R=[[c*d,-s,c*t],[s*d,c,s*t],[-t,0,d]],rotate=v=>R.map(row=>row.reduce((n,x,i)=>n+x*v[i],0));
  const rotated=structuredClone(original);for(const node of rotated.nodes)node.position=rotate(node.position);rotated.members[0].localY=rotate(rotated.members[0].localY);
  const load=rotated.loadCases[0].nodalLoads[0];load.forces=rotate(load.forces);load.moments=rotate(load.moments);
  const before=solveLinearFrame3D(original),after=solveLinearFrame3D(rotated);assertBalanced(after);
  vectorNear(tip(after).displacement,rotate(tip(before).displacement),1e-8);vectorNear(tip(after).rotation,rotate(tip(before).rotation),1e-8);
  vectorNear(root(after).reactionForces,rotate(root(before).reactionForces),1e-8);vectorNear(root(after).reactionMoments,rotate(root(before).reactionMoments),1e-8);
  vectorNear(after.members[0].localEndForces,before.members[0].localEndForces,1e-8);
});

test('two assembled members match a continuous cantilever and distribute self-weight once',()=>{
  const model=beam(),{E,Iy,L}=reference,Pz=3000,qz=-7850*.02*9.81;
  model.nodes.splice(1,0,{id:'C',position:[1.5,0,0],restraints:[false,false,false,false,false,false]});model.members[0].to='C';model.members.push({...model.members[0],id:'M2',from:'C',to:'B',objectId:'SYNTHETIC-BEAM-2'});
  model.loadCases[0].nodalLoads=[{nodeId:'B',forces:[0,0,Pz],moments:[0,0,0]}];model.loadCases[0].gravity={acceleration:[0,0,-9.81],source:'synthetic explicit gravity'};
  const r=solveLinearFrame3D(model);assertBalanced(r);near(tip(r).displacement[2],Pz*L**3/(3*E*Iy)+qz*L**4/(8*E*Iy));near(root(r).reactionForces[2],-Pz-qz*L);
  assert.equal(r.members.length,2);assert.equal(r.members[1].objectId,'SYNTHETIC-BEAM-2');
});

test('prescribed support displacement produces reactions and is applied once per combination',()=>{
  const model=beam(),{E,A,L}=reference,delta=.002;model.nodes[1].restraints=[true,true,true,true,true,true];model.nodes[1].prescribed=[delta,0,0,0,0,0];
  model.loadCases.push({...structuredClone(model.loadCases[0]),id:'Q'});
  model.combinations=[{id:'C',name:'settlement once',source:'explicit synthetic combination',limitState:'other',factors:[{caseId:'L',factor:2},{caseId:'Q',factor:3}]}];
  const r=runFrame3DLoadCombinations(model);for(const result of [...r.loadCases,...r.combinations]){assertBalanced(result);near(tip(result).displacement[0],delta);near(tip(result).reactionForces[0],E*A*delta/L);}
});

test('load combinations calculate actual factored actions, separate envelopes and retain governing IDs',()=>{
  const r=runFrame3DLoadCombinations(example);assert.equal(r.status,'calculated');assert.equal(r.execution.loadCasesSolved,2);assert.equal(r.execution.combinationsSolved,2);
  const p=r.loadCases.find(x=>x.selection.id==='P'),g=r.loadCases.find(x=>x.selection.id==='G'),c1=r.combinations.find(x=>x.selection.id==='C1'),c2=r.combinations.find(x=>x.selection.id==='C2');
  for(const result of [...r.loadCases,...r.combinations])assertBalanced(result);
  vectorNear(tip(c1).displacement,tip(p).displacement.map((v,i)=>1.5*v+1.2*tip(g).displacement[i]));vectorNear(tip(c2).displacement,tip(p).displacement.map((v,i)=>-v+tip(g).displacement[i]));
  const envelope=r.envelopes.combinations.nodes.find(n=>n.id==='B');assert.equal(envelope.dofs.uz.min.caseId,'C2');assert.equal(envelope.dofs.uz.max.caseId,'C1');
  assert.deepEqual(r.envelopes.combinations.caseIds,['C1','C2']);assert.deepEqual(r.envelopes.loadCases.caseIds,['P','G']);
  const moments=r.envelopes.combinations.members[0].sectionForces.My;assert.ok(['C1','C2'].includes(moments.min.caseId));assert.ok(Number.isFinite(moments.min.x));
});

test('missing combinations stay absent, with no manufactured ULS or SLS factors',()=>{
  const r=runFrame3DLoadCombinations(endLoad([0,0,1000]));assert.deepEqual(r.combinations,[]);assert.deepEqual(r.envelopes.combinations,{basis:'none',caseIds:[],nodes:[],members:[]});
  assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.execution.modellingAndCodeDesignChecksPerformed,false);
});

test('mechanisms, disconnected DOFs and nearly parallel local orientation are rejected',()=>{
  let model=beam();model.nodes[0].restraints=[true,true,true,false,false,false];assert.throws(()=>solveLinearFrame3D(model),e=>e.code==='unstable_model');
  model=beam();model.nodes[0].restraints=[false,false,false,false,false,false];assert.throws(()=>solveLinearFrame3D(model),e=>e.code==='unstable_model');
  model=beam();model.nodes.push({id:'ORPHAN',position:[1,1,1],restraints:[false,false,false,false,false,false]});assert.throws(()=>solveLinearFrame3D(model),e=>e.code==='unstable_model');
  model=beam();model.members[0].localY=[1,1e-12,0];assert.throws(()=>normalizeFrame3D(model),/localY/);
  model=beam();model.nodes[1].position=[0,0,0];assert.throws(()=>normalizeFrame3D(model),/杆长/);
});

test('strict schema rejects coercion, missing evidence, unsupported behavior and false compliance flags',()=>{
  const mutations=[m=>m.materials[0].E='200000000000',m=>m.sections[0].Iy=NaN,m=>m.materials[0].G=Infinity,m=>m.units.length='mm',m=>delete m.units.rotation,m=>m.basis.source='',m=>m.loadCases[0].source='',m=>m.sections[0].source='',m=>m.members[0].release=[true,false],m=>m.members[0].localY=[0,0,0],m=>m.nodes[1].prescribed=[.1,0,0,0,0,0],m=>m.engineeringApproved=true,m=>m.nodes[0].position=[null,0,0],m=>m.materials[0].density=0,m=>m.sourceModelHash='not-a-hash'];
  for(const mutate of mutations){const m=beam();mutate(m);assert.throws(()=>normalizeFrame3D(m),e=>e.code==='invalid_input');}
  assert.throws(()=>normalizeFrame3D(null));assert.throws(()=>normalizeFrame3D([]));
});

test('references, duplicate loads and case/combination identity are explicit',()=>{
  const mutations=[m=>m.members[0].sectionId='missing',m=>m.nodes[1].id='A',m=>m.loadCases[0].nodalLoads=[{nodeId:'missing',forces:[0,0,0],moments:[0,0,0]}],m=>m.loadCases[0].memberLoads=[{memberId:'missing',forcePerLength:[0,0,0]}],m=>m.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:[0,0,0]},{memberId:'M1',forcePerLength:[0,0,0]}],m=>m.combinations=[{id:'C',source:'synthetic',limitState:'ULS',factors:[{caseId:'bad',factor:1}]}],m=>m.combinations=[{id:'L',source:'synthetic',limitState:'ULS',factors:[{caseId:'L',factor:1}]}]];
  for(const mutate of mutations){const m=beam();mutate(m);assert.throws(()=>normalizeFrame3D(m),e=>e.code==='invalid_input');}
  assert.throws(()=>solveLinearFrame3D(example),/loadCaseId/);assert.throws(()=>solveLinearFrame3D(example,{loadCaseId:'missing'}));
});

test('inputs/results are detached, source hashes are traceable and changes invalidate input hashes',()=>{
  const model=beam(),before=structuredClone(model),a=solveLinearFrame3D(model);assert.deepEqual(model,before);
  a.members[0].localAxes[0][0]=12;assert.deepEqual(model,before);
  model.loadCases[0].nodalLoads=[{nodeId:'B',forces:[0,0,1],moments:[0,0,0]}];assert.notEqual(solveLinearFrame3D(model).inputHash,a.inputHash);
  model.sourceModelHash='AB'.repeat(32);model.basis.sourceDocumentHash='CD'.repeat(32);const normalized=normalizeFrame3D(model);assert.equal(normalized.sourceModelHash,'ab'.repeat(32));assert.equal(normalized.basis.sourceDocumentHash,'cd'.repeat(32));
  normalized.members[0].objectId='changed';assert.equal(model.members[0].objectId,'SYNTHETIC-BEAM-1');
});

test('resource limits are enforced before expensive computation',()=>{
  const model=beam();model.nodes=Array.from({length:FRAME3D_LIMITS.nodes+1},(_,i)=>({id:'N'+i,position:[i,0,0],restraints:[true,true,true,true,true,true]}));
  assert.throws(()=>normalizeFrame3D(model),/nodes/);
  assert.throws(()=>solveLinearFrame3D(beam(),{samplesPerMember:2.5}));assert.throws(()=>solveLinearFrame3D(beam(),{samplesPerMember:41}));assert.throws(()=>solveLinearFrame3D(beam(),{residualTolerance:.1}));assert.throws(()=>solveLinearFrame3D(beam(),{unexpected:true}));
});

test('printable calculation book recomputes actual results, escapes input and contains reproducible source data',()=>{
  const model=beam();model.name='<script>alert(1)</script>';model.basis.source='A & B';const html=exportFrame3DCalculationHTML(model);
  assert.ok(html.startsWith('<!doctype html>'));assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.ok(!html.includes('<script>'));
  for(const value of ['三维杆系静力计算书','可复算原始输入','局部 I 端','fnv1a64:','OpenSees','A &amp; B','未执行现行规范自动荷载组合'])assert.ok(html.includes(value),value);
  assert.throws(()=>exportFrame3DCalculationHTML({solved:true,engineeringApproved:true}));
});
