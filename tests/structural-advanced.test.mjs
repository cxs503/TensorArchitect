import test from 'node:test';
import assert from 'node:assert/strict';
import {solveFrame3DModal,solveFrame3DResponseSpectrum,solveFrame3DLinearBuckling,equalDampingCQCCorrelation} from '../dist/core/structural-advanced.js';
import {createStructuralAdvancedExample,listStructuralAdvancedTools,runStructuralAdvancedTool} from '../dist/core/structural-advanced-tools.js';

const copy=v=>structuredClone(v);
const relative=(a,b)=>Math.abs(a-b)/Math.max(1e-30,Math.abs(b));
const close=(a,b,tolerance=1e-8)=>assert.ok(relative(a,b)<tolerance,`${a} vs ${b}, rel=${relative(a,b)}`);
const allModes=segments=>{const p=createStructuralAdvancedExample(segments);p.options.modeCount=Math.min(120,segments*6);return p;};
const spectrumInput=()=>copy(listStructuralAdvancedTools().find(t=>t.id.endsWith('response-spectrum')).inputExample);
const bucklingInput=segments=>{const p=createStructuralAdvancedExample(segments);return {model:p.model,reference:{kind:'load-case',id:'P',source:'Synthetic axial reference'},options:{...p.options,modeCount:4}};};
const fixed=p=>{for(const n of p.model.nodes)n.restraints.fill(true);return p;};

test('all three catalog examples actually calculate and preserve approval boundaries',()=>{
  for(const descriptor of listStructuralAdvancedTools()){
    const r=runStructuralAdvancedTool(descriptor.id,descriptor.inputExample);
    assert.equal(r.status,'calculated',descriptor.id);assert.ok(r.results.converged);assert.ok(r.tables.length);
    assert.equal(r.engineeringApproved,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.readyForConstruction,false);
    assert.ok(descriptor.inputPathUnits);assert.ok(descriptor.outputUnits);assert.ok(descriptor.sources.length>=4);
  }
});
test('Euler–Bernoulli cantilever first bending frequency converges to continuum beta1 root',()=>{
  const beta=1.875104068711961,exact=beta**2/(2*Math.PI*4**2)*Math.sqrt(200e9*2e-5/(7850*.02)),errors=[];
  for(const count of [1,2,4,8,16]){const r=solveFrame3DModal(allModes(count));errors.push(relative(r.modes[0].frequency,exact));assert.ok(r.execution.maxRelativeResidual<1e-7);}
  errors.slice(1).forEach((e,i)=>assert.ok(e<errors[i],JSON.stringify(errors)));
  assert.ok(errors[0]>.004&&errors[0]<.006);assert.ok(errors.at(-1)<1.4e-7);
});
test('mass-normalized full eigenspace exhausts projected mass but does not hide support projection loss',()=>{
  const r=solveFrame3DModal(allModes(4));
  for(const axis of ['X','Y','Z']){const m=r.massSummary[axis];close(m.physicalMass,628);close(m.cumulativeProjectedMassRatio,1,1e-9);assert.ok(m.cumulativePhysicalMassRatio<.99);assert.ok(m.unrepresentedMass>0);}
  assert.ok(r.execution.maxMassOrthogonalityError<1e-9);
});
test('mesh refinement increases represented mass for uniform base translation',()=>{
  const ratios=[1,2,4,8].map(n=>solveFrame3DModal(allModes(n)).massSummary.Y.cumulativePhysicalMassRatio);
  ratios.slice(1).forEach((x,i)=>assert.ok(x>ratios[i]));assert.ok(ratios.at(-1)>.96);
});
test('axial and torsional frequencies converge with separate Ip=Iy+Iz rotary inertia',()=>{
  const r=solveFrame3DModal(allModes(16));
  const pure=component=>r.modes.filter(m=>m.shape.reduce((s,n)=>s+Math.abs(component<3?n.translation[component]:n.rotation[component-3]),0)>1e-8&&m.shape.every(n=>[...n.translation,...n.rotation].every((v,j)=>j===component||Math.abs(v)<1e-8))).sort((a,b)=>a.frequency-b.frequency)[0];
  close(pure(0).frequency,Math.sqrt(200e9/7850)/(4*4),.0005);
  close(pure(3).frequency,Math.sqrt(80e9*1e-5/(7850*(2e-5+5e-5)))/(4*4),.0005);
});
test('explicit nodal SDOF gives closed-form frequency, displacement, effective mass and elastic base action',()=>{
  const p=spectrumInput();p.model=createStructuralAdvancedExample(1).model;p.model.nodes[1].restraints=[false,true,true,true,true,true];
  p.mass={formulation:'explicit-nodal',source:'Synthetic point mass',units:{translation:'kg',rotation:'kg·m²'},nodalMasses:[{nodeId:'N1',translation:[1000,0,0],rotation:[0,0,0],source:'Known tip mass'}]};
  p.options.modeCount=1;p.direction=[1,0,0];p.minimumEffectiveMassRatio=1;
  const r=solveFrame3DResponseSpectrum(p),stiffness=200e9*.02/4;
  close(r.modal.modes[0].frequency,Math.sqrt(stiffness/1000)/(2*Math.PI));close(r.nodes[1].displacement[0],1000*2/stiffness);
  close(r.massCheck.cumulativeEffectiveMass,1000);close(r.baseElasticForcePeak[0],2000);close(r.members[0].localEndForcePeak[0],2000);
  assert.equal(r.massCheck.passed,true);
});
test('explicit additional nodal mass lowers the fundamental frequency and increases physical mass',()=>{
  const p=allModes(4),before=solveFrame3DModal(p);p.mass.nodalMasses.push({nodeId:'N4',translation:[100,100,100],rotation:[1,1,1],source:'Explicit attached test inertia'});
  const after=solveFrame3DModal(p);assert.ok(after.modes[0].frequency<before.modes[0].frequency);close(after.massSummary.Z.physicalMass,728);
});
test('insufficient retained physical effective mass has an error and requires-correction status',()=>{
  const p=spectrumInput();p.options.modeCount=2;p.minimumEffectiveMassRatio=.9;const r=solveFrame3DResponseSpectrum(p);
  assert.equal(r.status,'requires-correction');assert.equal(r.massCheck.passed,false);assert.ok(r.issues.some(i=>i.code==='insufficient-effective-mass'&&i.severity==='error'));
});
test('a truncated repeated modal subspace is not approved by a low mass threshold',()=>{
  const p=spectrumInput();p.model.sections[0].Iz=p.model.sections[0].Iy;p.options.modeCount=1;p.minimumEffectiveMassRatio=.01;
  const r=solveFrame3DResponseSpectrum(p);assert.equal(r.status,'requires-correction');assert.ok(r.issues.some(i=>i.code==='truncated-frequency-cluster'&&i.severity==='error'));
});
test('CQC is symmetric, exactly correlated at repeated frequency, and bounded',()=>{
  close(equalDampingCQCCorrelation(10,10,.05),1);
  for(const r of [.01,.1,.8,.99,1,1.01,2,100]){const a=equalDampingCQCCorrelation(10,10*r,.05);assert.ok(a>=0&&a<=1+1e-14);close(a,equalDampingCQCCorrelation(10*r,10,.05));}
});
test('linear spectrum ordinate interpolation is explicit and retained modal scaling is linear',()=>{
  const p=spectrumInput(),first=solveFrame3DResponseSpectrum(p);p.spectrum.points.forEach(x=>{x.acceleration*=3;});const second=solveFrame3DResponseSpectrum(p);
  close(second.nodes.at(-1).displacement[1],3*first.nodes.at(-1).displacement[1]);
  const T=first.modal.modes[0].period;p.spectrum.points=[{period:0,acceleration:1},{period:T*2,acceleration:5}];
  const third=solveFrame3DResponseSpectrum(p);close(third.modalResponses[0].spectralAcceleration,3);
});
test('SRSS and CQC run as different explicit combinations',()=>{
  const p=spectrumInput(),cqc=solveFrame3DResponseSpectrum(p);p.combination='SRSS';const srss=solveFrame3DResponseSpectrum(p);
  assert.notEqual(cqc.nodes.at(-1).displacement[1],srss.nodes.at(-1).displacement[1]);
  assert.ok(srss.correlationMatrix.every((r,i)=>r.every((v,j)=>v===(i===j?1:0))));
});
test('Euler cantilever buckling converges from above to pi² EI/(4 L²)',()=>{
  const exact=Math.PI**2*200e9*2e-5/(4*4**2),errors=[1,2,4,8,16].map(n=>{
    const r=solveFrame3DLinearBuckling(bucklingInput(n));assert.ok(r.criticalLoadFactor*1000>exact*(1-1e-9));return relative(r.criticalLoadFactor*1000,exact);
  });errors.slice(1).forEach((e,i)=>assert.ok(e<errors[i]));assert.ok(errors.at(-1)<1.4e-7);
});
test('Euler pin-ended column converges independently to pi² EI/L²',()=>{
  const exact=Math.PI**2*200e9*2e-5/(4**2),errors=[1,2,4,8].map(n=>{
    const p=bucklingInput(n);p.model.nodes[0].restraints=[true,true,true,true,false,false];p.model.nodes.at(-1).restraints=[false,true,true,false,false,false];return relative(solveFrame3DLinearBuckling(p).criticalLoadFactor*1000,exact);
  });errors.slice(1).forEach((e,i)=>assert.ok(e<errors[i]));assert.ok(errors[0]>.2);assert.ok(errors.at(-1)<.00004);
});
test('reference scaling and explicit combinations change buckling factor reciprocally',()=>{
  const p=bucklingInput(4),a=solveFrame3DLinearBuckling(p);p.model.combinations=[{id:'double',source:'Explicit scaling only',limitState:'other',factors:[{caseId:'P',factor:2}]}];p.reference={kind:'combination',id:'double',source:'Twice the synthetic tip load'};
  const b=solveFrame3DLinearBuckling(p);close(a.criticalLoadFactor,2*b.criticalLoadFactor);b.referenceAxialForces.forEach(n=>close(n.compressionAtI,2000));
});
test('linearly varying axial force from uniform load is integrated instead of treated as constant',()=>{
  const p=bucklingInput(4);p.model.loadCases[0].nodalLoads=[];p.model.loadCases[0].memberLoads=p.model.members.map(m=>({memberId:m.id,forcePerLength:[-1000,0,0],torsionPerLength:0}));
  const r=solveFrame3DLinearBuckling(p);close(r.referenceAxialForces[0].compressionAtI,4000);assert.ok(Math.abs(r.referenceAxialForces.at(-1).compressionAtJ)<1e-8);assert.ok(r.criticalLoadFactor>0);
});
test('critical reference action returns requires-correction, never design approval',()=>{
  const p=bucklingInput(4);p.model.loadCases[0].nodalLoads[0].forces[0]=-1e6;
  const r=solveFrame3DLinearBuckling(p);assert.ok(r.criticalLoadFactor<1);assert.equal(r.status,'requires-correction');assert.ok(r.issues.some(i=>i.severity==='error'));
});
test('rigid body / mechanism models fail instead of producing arbitrary positive frequencies',()=>{
  const p=createStructuralAdvancedExample(2);p.model.nodes[0].restraints.fill(false);
  assert.throws(()=>solveFrame3DModal(p),e=>e.code==='unstable_model');p.model.nodes[0].restraints[0]=true;assert.throws(()=>solveFrame3DModal(p),e=>e.code==='unstable_model');
});
test('zero or rank-deficient mass fails without silently inserting rotational inertia',()=>{
  const p=createStructuralAdvancedExample(1);p.mass.formulation='explicit-nodal';assert.throws(()=>solveFrame3DModal(p),e=>e.code==='singular_mass');
  p.mass.nodalMasses=[{nodeId:'N1',translation:[100,100,100],rotation:[0,0,0],source:'Incomplete inertia'}];assert.throws(()=>solveFrame3DModal(p),e=>e.code==='singular_mass');
});
test('missing density, negative mass, unknown fields and unsupported prescribed displacement fail',()=>{
  let p=createStructuralAdvancedExample();delete p.model.materials[0].density;assert.throws(()=>solveFrame3DModal(p),e=>e.code==='missing_density');
  p=createStructuralAdvancedExample();p.mass.nodalMasses=[{nodeId:'N4',translation:[-1,0,0],rotation:[0,0,0],source:'Invalid'}];assert.throws(()=>solveFrame3DModal(p));
  p=createStructuralAdvancedExample();p.options.secretPass=true;assert.throws(()=>solveFrame3DModal(p));
  p=createStructuralAdvancedExample();p.model.nodes[0].prescribed=[1e-3,0,0,0,0,0];assert.throws(()=>solveFrame3DModal(p),e=>e.code==='unsupported_prescribed_displacement');
});
test('iteration exhaustion explicitly fails, never returns a converged flag',()=>{
  const p=allModes(8);p.options.maxSweeps=1;assert.throws(()=>solveFrame3DModal(p),e=>e.code==='eigen_nonconvergence');
  const b=bucklingInput(8);b.options.maxSweeps=1;assert.throws(()=>solveFrame3DLinearBuckling(b),e=>e.code==='eigen_nonconvergence');
});
test('tension-only buckling has no positive proportional buckling factor and explicitly fails',()=>{
  const p=bucklingInput(4);p.model.loadCases[0].nodalLoads[0].forces[0]=1000;assert.throws(()=>solveFrame3DLinearBuckling(p),e=>e.code==='no_positive_buckling_mode');
});
test('no DOFs / excessive dense DOFs fail with bounded-resource diagnostics',()=>{
  assert.throws(()=>solveFrame3DModal(fixed(createStructuralAdvancedExample())),e=>e.code==='no_free_dofs');
  const p=createStructuralAdvancedExample(30);p.model.nodes.push({id:'extra',position:[4,1,0],restraints:Array(6).fill(false)});p.model.members.push({id:'extra',from:'N30',to:'extra',materialId:'MAT',sectionId:'SEC',localY:[0,0,1]});
  // The published bound is 240 active DOFs; the frame helper is intentionally
  // capped at 30 segments, so extend the fixture explicitly beyond the bound.
  for(let j=1;j<=10;j++){p.model.nodes.push({id:'extra'+j,position:[4,1+j,0],restraints:Array(6).fill(false)});p.model.members.push({id:'extra'+j,from:j===1?'extra':'extra'+(j-1),to:'extra'+j,materialId:'MAT',sectionId:'SEC',localY:[0,0,1]});}
  assert.throws(()=>solveFrame3DModal(p),e=>e.code==='resource_limit');
});
test('spectrum units, damping, kind, out-of-range and unknown direction are rejected',()=>{
  for(const mutate of [p=>{p.spectrum.units.acceleration='g';},p=>{p.spectrum.kind='absolute-acceleration';},p=>{p.spectrum.dampingRatio=0;},p=>{p.spectrum.outOfRange='hold';},p=>{p.direction=[1,1,0];},p=>{p.spectrum.points=[{period:1,acceleration:2},{period:2,acceleration:2}];},p=>{p.spectrum.points[1].period=0;}]){const p=spectrumInput();mutate(p);assert.throws(()=>solveFrame3DResponseSpectrum(p));}
});
test('rigid rotation of the 3-D assembly preserves frequencies, local spectrum end-force peaks and buckling factors',()=>{
  const p=spectrumInput(),before=solveFrame3DResponseSpectrum(p),Q=[[.36,-.48,.8],[.8,.6,0],[-.48,.64,.6]],rotate=v=>Q.map(r=>r.reduce((s,x,i)=>s+x*v[i],0));
  p.model.nodes.forEach(n=>{n.position=rotate(n.position);});p.model.members.forEach(m=>{m.localY=rotate(m.localY);});p.model.loadCases[0].nodalLoads[0].forces=rotate(p.model.loadCases[0].nodalLoads[0].forces);p.direction=rotate(p.direction);
  const after=solveFrame3DResponseSpectrum(p);before.modal.modes.forEach((m,i)=>close(m.frequency,after.modal.modes[i].frequency,1e-7));
  before.members.forEach((m,i)=>m.localEndForcePeak.forEach((v,j)=>assert.ok(Math.abs(v-after.members[i].localEndForcePeak[j])<1e-5*Math.max(1,Math.abs(v)))));
  const b=bucklingInput(4),original=solveFrame3DLinearBuckling(b);b.model=p.model;close(solveFrame3DLinearBuckling(b).criticalLoadFactor,original.criticalLoadFactor,1e-7);
});
test('sparse arrays and accessor payloads are rejected before invoking getters',()=>{
  const p=createStructuralAdvancedExample();p.mass.nodalMasses=new Array(1);assert.throws(()=>solveFrame3DModal(p));
  let called=false;const q=createStructuralAdvancedExample();Object.defineProperty(q.mass,'source',{get(){called=true;return 'hidden';},enumerable:true});assert.throws(()=>solveFrame3DModal(q));assert.equal(called,false);
});

// Include the WP-010 plate suite in the existing root test discovery.
import './structural/rectangular-mindlin-plate.test.mjs';

import './structural/bim-rectangular-plate.test.mjs';

import './structural/mesh-mindlin-plate.test.mjs';

import './structural/bim-mesh-plate.test.mjs';

// Run the independent rigid-footing contact regressions in the standard root test gate.
import "./structural/rigid-footing-contact.test.mjs";
import './structural/mesh-plate-modal.test.mjs';
import './structural/coupled-plate-wall-action-schedules.test.mjs';

import './structural/floor-connectivity-audit.test.mjs';

import './structural/reviewed-floor-coupled.test.mjs';

import './structural/reviewed-coupled-member-demands.test.mjs';

// Register merged opening revision dependency review in the normal structural gate.
import './structural/opening-revision-impact.test.mjs';

// Include the merged specialist suite in the normal root regression gate.
import './structural/bim-equipment-gravity.test.mjs';

// Register simultaneous member action exports in the existing structural suite.
import './structural/combination-member-action-rows.test.mjs';
