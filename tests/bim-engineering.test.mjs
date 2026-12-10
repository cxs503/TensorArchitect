import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject,listBimObjects,applyBimCommands} from '../dist/core/bim-model.js';
import {normalizeBuildingProject,saveBuildingVersion,restoreBuildingVersion} from '../dist/core/building-project.js';
import {emptyBimEngineering,normalizeBimEngineering,applyEngineeringCommands,createEngineeringDemo,engineeringReport,createTensorSolverJob} from '../dist/core/bim-engineering.js';
import {solveLinearFrame2D,createStructuralAnalysisFromElements} from '../dist/core/bim-structural.js';
import {solveMepNetwork,mepPressureDrop,colebrookFriction,buildMepNetworkFromElements} from '../dist/core/bim-mep.js';
import {validateInformationRequirements,exportInformationIDS,importInformationIDS} from '../dist/core/bim-rules.js';
import {analyzeLifecycle,analyzeConstructionSchedule,calculateCostItems,analyzeAssets} from '../dist/core/bim-lifecycle.js';
import {createAuthoringDemoProject,applyAuthoringCommands} from '../dist/core/bim-authoring-commands.js';
import {buildSpatialRoutes,checkSpatialRequirements,segmentInWalkableSpace,shortestPathInSpace} from '../dist/core/bim-rules-spatial.js';
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} differs from ${b}`);
const beam=()=>({plane:'XZ',nodes:[{id:'A',x:0,y:0,restraints:[true,true,true]},{id:'B',x:3,y:0}],materials:[{id:'MAT',E:200e9}],sections:[{id:'SEC',A:.01,I:1e-5,depth:.2}],members:[{id:'BEAM',from:'A',to:'B',materialId:'MAT',sectionId:'SEC'}],loads:[{id:'LOAD',nodeId:'B',fx:0,fy:-1000,moment:0}]});
const edge=(id,from,to,extra={})=>({id,from,to,length:10,shape:'circle',diameter:.1,roughness:0,minorLoss:0,model:'linear',resistance:1e6,...extra});
const network=(nodes,edges)=>({fluid:{name:'water',density:1000,dynamicViscosity:.001,gravity:9.81},nodes:nodes.map(n=>({position:[0,0,0],...n})),edges});

test('engineering extension persists with snapshots, atomically edits references and rejects unknown/invalid values',()=>{
  const p=createBimDemoProject(),data=createEngineeringDemo(p),next=applyEngineeringCommands(p,[{op:'replace-all',value:data}],{expectedRevision:p.revision});assert.equal(next.revision,p.revision+1);assert.deepEqual(normalizeBuildingProject(next).bim.engineering,data);assert.equal(p.bim.engineering,undefined);
  const saved=saveBuildingVersion(next,'工程数据'),restored=restoreBuildingVersion(saved,saved.versions[0].id);assert.deepEqual(restored.bim.engineering,data);
  assert.throws(()=>applyEngineeringCommands(next,[{op:'remove',collection:'structure.nodes',id:'ANA-A'}]),/不存在/);assert.deepEqual(next.bim.engineering,data);
  assert.throws(()=>applyEngineeringCommands(next,[{op:'replace-all',value:data}],{expectedRevision:p.revision}),/过期/);
  for(const mutate of [d=>d.extra=1,d=>d.mep.fluid.density=0,d=>d.structure.sections[0].I=NaN,d=>d.lifecycle.assets[0].objectId='MISSING']){const bad=structuredClone(data);mutate(bad);assert.throws(()=>normalizeBimEngineering(bad,p));}
});
test('cantilever frame gives exact Euler–Bernoulli tip deflection, rotation, reaction and stress',()=>{
  const r=solveLinearFrame2D(beam()),E=200e9,I=1e-5,L=3,P=-1000;assert.equal(r.status,'solved');near(r.nodes[1].uy,P*L**3/(3*E*I));near(r.nodes[1].rotation,P*L**2/(2*E*I));near(r.nodes[0].reactions[1],-P);near(r.nodes[0].reactions[2],-P*L);near(r.members[0].maxNormalStress,30e6);assert.ok(r.residuals.relativeFreeDof<1e-12);assert.equal(r.engineeringApproved,false);
});
test('uniform-load simply supported beam includes interior quartic deflection, not only nodal displacement',()=>{
  const m=beam();m.nodes[0].restraints=[true,true,false];m.nodes[1].restraints=[false,true,false];m.loads=[];m.members[0].uniformLoad=[0,-1000];const r=solveLinearFrame2D(m),L=3,EI=200e9*1e-5;near(r.nodes[0].reactions[1],1500);near(r.nodes[1].reactions[1],1500);near(r.members[0].samples[12].transverseDisplacement,-5*1000*L**4/(384*EI));near(r.members[0].samples[12].moment,1000*L**2/8);assert.ok(r.maxDisplacement>0);
});
test('frame axial forces, prescribed displacement, rotated member and mechanisms are handled explicitly',()=>{
  const axial=beam();axial.loads=[{id:'load',nodeId:'B',fx:1000}];near(solveLinearFrame2D(axial).nodes[1].ux,1000*3/(200e9*.01));
  const imposed=beam();imposed.loads=[];imposed.nodes[1].restraints=[true,true,true];imposed.nodes[1].prescribed=[.001,0,0];const r=solveLinearFrame2D(imposed);near(r.nodes[1].reactions[0],200e9*.01*.001/3);
  const inclined=beam();inclined.nodes[1].x=0;inclined.nodes[1].y=3;inclined.loads=[{id:'load',nodeId:'B',fx:1000}];near(solveLinearFrame2D(inclined).nodes[1].ux,.0045);
  const mechanism=beam();mechanism.nodes[0].restraints=[true,true,false];assert.throws(()=>solveLinearFrame2D(mechanism),/奇异|机构/);const disconnected=beam();disconnected.nodes.push({id:'C',x:1,y:1});assert.throws(()=>solveLinearFrame2D(disconnected),/刚度|约束/);
});
test('linear hydraulic branches satisfy mass and energy with independent series/parallel solutions',()=>{
  const n=network([{id:'A',pressure:10000},{id:'B',demand:.001},{id:'C',demand:.002}],[edge('AB','A','B'),edge('BC','B','C')]);const r=solveMepNetwork(n);assert.equal(r.converged,true);near(r.edges[0].flow,.003);near(r.edges[1].flow,.002);near(r.nodes[1].pressure,7000);near(r.nodes[2].pressure,5000);near(r.nodes[0].boundarySupply,.003);
  const p=network([{id:'A',pressure:10000},{id:'B',demand:.003}],[edge('P1','A','B'),edge('P2','A','B',{resistance:2e6})]);const s=solveMepNetwork(p);near(s.edges[0].flow,.002);near(s.edges[1].flow,.001);near(s.nodes[1].pressure,8000);
});
test('Darcy–Weisbach laminar pipe agrees with Hagen–Poiseuille and includes hydrostatic head',()=>{
  const q=1e-6,D=.02,L=10,mu=.001,rho=1000,loss=128*mu*L*q/(Math.PI*D**4);const n=network([{id:'A',pressure:10000},{id:'B',position:[0,0,1],demand:q}],[edge('E','A','B',{diameter:D,length:L,model:'darcy-weisbach',resistance:null})]);const r=solveMepNetwork(n,{flowTolerance:1e-12});assert.equal(r.converged,true);near(r.edges[0].flow,q,1e-11);near(r.nodes[1].pressure,10000-rho*9.81-loss,1e-9);assert.equal(r.edges[0].regime,'laminar');
  const f=colebrookFriction(1e5,.0001);near(1/Math.sqrt(f)+2*Math.log10(.0001/3.7+2.51/(1e5*Math.sqrt(f))),0,1e-12);
});
test('quadratic pipe network, constant pump pressure, reverse flow and missing anchors are explicit',()=>{
  const n=network([{id:'A',pressure:0},{id:'B',demand:.01}],[edge('E','A','B',{model:'quadratic',resistance:1e8,pumpPressure:20000})]);const r=solveMepNetwork(n);assert.equal(r.converged,true);near(r.nodes[1].pressure,10000,1e-6);
  const rev=solveMepNetwork(network([{id:'A',pressure:0},{id:'B',pressure:10000}],[edge('E','A','B')]));near(rev.edges[0].flow,-.01);
  assert.throws(()=>solveMepNetwork(network([{id:'A'},{id:'B',demand:1}],[edge('E','A','B')])),/压力边界/);
});
test('actual BIM segment endpoints yield ports and shared fittings without connecting crossings',()=>{
  const p=createBimDemoProject(),pipe=p.bim.elements.find(e=>e.category==='pipe'),copy=structuredClone(pipe);copy.id='BRANCH';copy.geometry.start=[...pipe.geometry.end];copy.geometry.end=copy.geometry.start.map((v,i)=>i===1?v+1:v);p.bim.elements.push(copy);const r=buildMepNetworkFromElements(p,{objectIds:[pipe.id,copy.id]});assert.equal(r.network.edges.length,2);assert.equal(r.network.nodes.length,3);assert.equal(r.ports.length,4);assert.equal(r.fittings[0].kind,'elbow');assert.equal(r.fittings[0].lossCoefficientsAssigned,false);
});
test('information validation distinguishes absent, optional and prohibited values and real comparison failures',()=>{
  const object={id:'W',category:'wall',ifcClass:'IfcWall',properties:[{set:'Fire',name:'Rating',value:60}],material:{name:'Concrete'}};
  const rule={id:'R',name:'Rating',applicability:{ifcClasses:['IFCWALL']},requirements:[{facet:'property',propertySet:'Fire',name:'Rating',operator:'min',value:90}]};const failed=validateInformationRequirements([object],[rule]);assert.equal(failed.summary.failed,1);assert.equal(failed.geometryChecked,false);
  rule.requirements[0].value=60;assert.equal(validateInformationRequirements([object],[rule]).summary.passed,1);rule.requirements[0].cardinality='prohibited';assert.equal(validateInformationRequirements([object],[rule]).summary.failed,1);
  rule.requirements[0].name='Unknown';rule.requirements[0].cardinality='optional';assert.equal(validateInformationRequirements([object],[rule]).summary.passed,1);
});
test('IDS XML roundtrips actual information requirements and rejects unsupported facets or external entities',()=>{
  const rules=[{id:'R',name:'墙耐火信息',applicability:{ifcClasses:['IFCWALL']},requirements:[{facet:'property',propertySet:'Pset_WallCommon',name:'FireRating',operator:'equals',value:'2HR',cardinality:'required'}],minOccurs:1}];const xml=exportInformationIDS(rules),imported=importInformationIDS(xml);assert.equal(imported.rules[0].requirements[0].value,'2HR');assert.equal(imported.rules[0].applicability.ifcClasses[0],'IFCWALL');assert.equal(imported.rules[0].minOccurs,1);assert.throws(()=>importInformationIDS(xml.replace('<ids:entity>','<ids:partOf>')),/标签|不支持/);assert.throws(()=>importInformationIDS('<!DOCTYPE ids SYSTEM "file:///etc/passwd">'+xml),/DTD/);assert.throws(()=>importInformationIDS(xml.replace('IFC4','IFC4X3_ADD2')),/只接受/);
});
test('CPM calculates branching critical path, float and separate planned/actual object states',()=>{
  const l={...emptyBimEngineering().lifecycle,startDate:'2026-12-01',tasks:[{id:'A',durationDays:2,objectIds:['OBJ'],percentComplete:100},{id:'B',durationDays:5,dependencies:[{taskId:'A'}],objectIds:['OBJ'],percentComplete:0},{id:'C',durationDays:3,dependencies:[{taskId:'A'}]},{id:'D',durationDays:1,dependencies:[{taskId:'B'},{taskId:'C'}]}]};const r=analyzeConstructionSchedule(l,{atDay:8});assert.equal(r.durationDays,8);assert.deepEqual(r.criticalTaskIds,['A','B','D']);near(r.tasks.find(t=>t.id==='C').totalFloatDays,2);assert.equal(r.objectStates[0].plannedState,'complete');assert.equal(r.objectStates[0].actualState,'in-progress');l.tasks[0].dependencies=[{taskId:'D'}];assert.throws(()=>analyzeConstructionSchedule(l),/循环/);
});
test('CPM reports parallel critical paths as dependency chains rather than an artificial serialized list',()=>{
  const lifecycle={...emptyBimEngineering().lifecycle,tasks:[{id:'D',durationDays:1,dependencies:[{taskId:'B'},{taskId:'C'}]},{id:'C',durationDays:3,dependencies:[{taskId:'A',lagDays:1}]},{id:'A',durationDays:2},{id:'B',durationDays:3,dependencies:[{taskId:'A',lagDays:1}]}]},r=analyzeConstructionSchedule(lifecycle);assert.equal(r.durationDays,7);assert.deepEqual(r.criticalPaths.map(p=>p.join(',')).sort(),['A,B,D','A,C,D']);assert.equal(r.criticalPathsTruncated,false);assert.equal(r.criticalLinks.length,4);assert.ok(!r.criticalLinks.some(e=>e.from==='B'&&e.to==='C'));
});
test('cost rows preserve unknown values and currencies, maintenance derives actual service dates',()=>{
  const l={...emptyBimEngineering().lifecycle,costItems:[{id:'C1',unit:'m³',objectIds:['O'],quantitySource:'netVolume',unitRate:10,factor:1.05},{id:'C2',unit:'day',quantitySource:'manual',quantity:null,unitRate:20},{id:'C3',unit:'item',quantitySource:'manual',quantity:1,unitRate:5,currency:'USD'}],assets:[{id:'A',objectId:'O',commissionDate:'2026-01-01',maintenanceIntervalDays:90,records:[{id:'S',date:'2026-04-01',note:'完成维护',status:'completed'}]}]};const cost=calculateCostItems(l,[{id:'O',quantities:{netVolume:2}}]);near(cost.rows[0].cost,21);assert.equal(cost.rows[1].cost,null);assert.equal(cost.totals.length,2);assert.equal(cost.totals.find(x=>x.currency==='CNY').complete,false);const assets=analyzeAssets(l,{date:'2026-07-01'});assert.equal(assets.assets[0].nextServiceDate,'2026-06-30');assert.equal(assets.assets[0].maintenanceState,'overdue');
});
test('engineering demo computes from model-associated inputs and remote job is explicitly unsubmitted',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);const report=engineeringReport(p,listBimObjects(p),{date:'2026-12-06'});assert.equal(report.mep.converged,true);assert.equal(report.structure.converged,true);assert.equal(report.lifecycle.schedule.durationDays,32);assert.equal(report.lifecycle.cost.status,'incomplete');const job=createTensorSolverJob(p);assert.equal(job.status,'not-submitted');assert.equal(job.execution,null);assert.equal(job.objectMap[0].objectId,p.bim.elements.find(e=>e.category==='beam').id);
});

test('geometry fingerprint invalidates changed BIM inputs but not analysis pressure/load edits',()=>{
  let p=createBimDemoProject();p=applyEngineeringCommands(p,[{op:'replace-all',value:createEngineeringDemo(p)}]);const node=structuredClone(p.bim.engineering.mep.nodes[0]);node.pressure=250000;p=applyEngineeringCommands(p,[{op:'upsert',collection:'mep.nodes',value:node}]);let r=engineeringReport(p,listBimObjects(p));assert.equal(r.mep.modelAssociation.status,'current');assert.equal(r.structure.modelAssociation.status,'current');
  const manualNode=structuredClone(p.bim.engineering.structure.nodes[1]);manualNode.x+=1;const manual=applyEngineeringCommands(p,[{op:'upsert',collection:'structure.nodes',value:manualNode}]),manualReport=engineeringReport(manual,listBimObjects(manual));assert.equal(manualReport.structure.modelAssociation.status,'analytical-overrides');assert.equal(manualReport.structure.status,'requires-review');
  const id=p.bim.engineering.structure.members[0].objectId,element=p.bim.elements.find(e=>e.id===id),geometry=structuredClone(element.geometry);geometry.height*=1.1;p=applyBimCommands(p,[{op:'update',collection:'elements',id,changes:{geometry}}]);r=engineeringReport(p,listBimObjects(p));assert.equal(r.structure.status,'stale');assert.equal(r.structure.nodes.length,0);assert.equal(r.mep.modelAssociation.status,'current');assert.throws(()=>createTensorSolverJob(p),/几何已变化/);
});
test('IDS scalar datatype checks preserve numeric and boolean restrictions and do not silently ignore measurement units',()=>{
  const rules=[{id:'TYPE',name:'类型检查',applicability:{ifcClasses:['IFCWALL']},requirements:[{facet:'property',propertySet:'P',name:'Count',operator:'oneOf',value:[1,2],dataType:'IFCINTEGER'},{facet:'property',propertySet:'P',name:'Flag',operator:'equals',value:true,dataType:'IFCBOOLEAN'}]}];const xml=exportInformationIDS(rules),imported=importInformationIDS(xml),object={id:'W',ifcClass:'IfcWall',properties:[{set:'P',name:'Count',value:1,dataType:'IfcInteger'},{set:'P',name:'Flag',value:true,dataType:'IfcBoolean'}]};assert.equal(validateInformationRequirements([object],imported.rules).status,'passed');object.properties[0].dataType='IfcReal';assert.equal(validateInformationRequirements([object],imported.rules).status,'failed');assert.throws(()=>importInformationIDS(xml.replace('IFCINTEGER','IFCLENGTHMEASURE')),/SI 转换/);assert.throws(()=>importInformationIDS(xml.replace('xmlns:ids="http://standards.buildingsmart.org/IDS"','xmlns:ids="https://invalid.example/"')),/命名空间/);
  const escaped=exportInformationIDS([{...rules[0],name:'A &entity; B'}]);assert.equal(importInformationIDS(escaped).rules[0].name,'A &entity; B');
});
const thresholds={source:'项目自行设定验收输入',region:'示例项目，不引述法定阈值',effectiveDate:'2026-12-06',minDoorWidth:.9,minCorridorWidth:1.2,maxTravelDistance:30};
test('polygon route visibility avoids real courtyard holes and reports actual shortest detour',()=>{
  const profile=[[0,0],[10,0],[10,10],[0,10]],holes=[[[4,4],[4,6],[6,6],[6,4]]];assert.equal(segmentInWalkableSpace([2,5],[8,5],profile,holes),false);const path=shortestPathInSpace([2,5],[8,5],profile,holes);assert.ok(path.length>2);for(let i=1;i<path.length;i++)assert.ok(segmentInWalkableSpace(path[i-1],path[i],profile,holes));const length=path.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-path[i][0],p[1]-path[i][1]),0);near(length,2*Math.sqrt(5)+2);
});
test('project route checks use actual door frame width and flag disconnected upper storeys',()=>{
  let p=createAuthoringDemoProject();const spatial=buildSpatialRoutes(p,{exitDoorIds:['A0-D0'],thresholds});p=applyEngineeringCommands(p,[{op:'replace',section:'spatial',value:spatial}]);const report=checkSpatialRequirements(p);assert.equal(report.status,'failed');assert.equal(report.summary.reachable,1);assert.equal(report.routes.length,3);assert.equal(report.regulatoryComplianceChecked,false);assert.equal(report.results.find(r=>r.requirementId==='DOOR-WIDTH').actual,1.08);assert.equal(report.results.filter(r=>r.requirementId==='TRAVEL-DISTANCE'&&r.status==='fail').length,2);assert.ok(report.results.every(r=>r.source===thresholds.source&&r.region===thresholds.region));assert.throws(()=>buildSpatialRoutes(p,{exitDoorIds:['UNKNOWN'],thresholds}),/不存在/);assert.throws(()=>buildSpatialRoutes(p,{exitDoorIds:['A0-D0'],thresholds:{...thresholds,minDoorWidth:undefined}}),/有限/);
});
test('spatial stale state, forged exit nodes and courtyard shortcuts cannot create false passing routes',()=>{
  let p=createAuthoringDemoProject();const spatial=buildSpatialRoutes(p,{exitDoorIds:['A0-D0'],thresholds});p=applyEngineeringCommands(p,[{op:'replace',section:'spatial',value:spatial}]);
  const forged=structuredClone(spatial);for(const n of forged.nodes.filter(n=>n.kind==='start'))n.kind='exit';const checked=checkSpatialRequirements(p,{spatial:forged});assert.equal(checked.status,'failed');assert.ok(checked.diagnostics.some(d=>d.code==='invalid-exit-node'));
  p.bim.authoring.openings.find(o=>o.id==='A0-D0').offset=.4;p=normalizeBuildingProject(p);assert.equal(checkSpatialRequirements(p).status,'stale');
});

// Reviewed specialist suites participate in the normal regression gate.
import './mep-layout/pipe-clearance.test.mjs';
import './mep-layout/slab-penetration.test.mjs';
import './mep-layout/rectangular-penetration.test.mjs';

// Integration: execute the reviewed specialist suite in the existing root regression gate.
import './mep-layout/rectangular-zone-clearance.test.mjs';
