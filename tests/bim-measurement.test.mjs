import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {bimQuantities,createBimDemoProject,listBimObjects} from '../dist/core/bim-model.js';
import {measureBimQuantities,priceBimMeasurement,MeasurementLimitError} from '../dist/core/bim-measurement.js';
import {emptyBimEngineering} from '../dist/core/bim-engineering-schema.js';
import {createAuthoringDemoProject} from '../dist/core/bim-authoring-commands.js';
import {measurementBox as box,measurementProject as project,tripleElements,measurementAcceptanceCases} from './helpers/bim-measurement-fixtures.mjs';

const close=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<=Math.max(tolerance,Math.abs(b)*1e-8),a+' != '+b);
const rows=report=>Object.fromEntries(report.rows.map(row=>[row.id,row]));

test('measurement deducts a triple joint once, with retained-owner evidence and unchanged canonical QTO',()=>{
  const p=project(tripleElements()),snapshot=JSON.stringify(p),raw=bimQuantities(p),report=measureBimQuantities(p),byId=rows(report);
  close(report.totals.rawVolume,24);close(report.totals.measuredNetVolume,16);close(report.totals.deductedVolume,8);
  close(byId.A.measuredNetVolume,8);close(byId.B.measuredNetVolume,4);close(byId.C.measuredNetVolume,4);
  assert.deepEqual(report.deductions.filter(d=>d.fromId==='C').map(d=>[d.retainedById,d.volume]),[['A',3],['B',1]]);
  assert.equal(report.rule.confirmed,false);assert.equal(report.scope.statutoryMeasurementRules,false);assert.equal(JSON.stringify(p),snapshot);assert.deepEqual(bimQuantities(p),raw);close(raw.totals.netVolume,24);
});

test('measurement priority is explicit and deterministic, including object overrides and full containment',()=>{
  const p=project(tripleElements()),base=measureBimQuantities(p),changed=measureBimQuantities(p,{priority:['beam','column','foundation'],rule:{id:'PROJECT-42',source:'项目合同附件 42',basis:'此测试项目的明确保留顺序',confirmed:true}});
  close(rows(changed).C.measuredNetVolume,8);close(changed.totals.measuredNetVolume,base.totals.measuredNetVolume);assert.equal(changed.rule.source,'项目合同附件 42');
  const override=measureBimQuantities(p,{objectPriority:['C']});assert.equal(override.rows[0].id,'C');close(rows(override).C.measuredNetVolume,8);
  const reordered=structuredClone(p);reordered.bim.elements.reverse();assert.deepEqual(measureBimQuantities(reordered).deductions,base.deductions);
  const nested=measureBimQuantities(project([box('OUT','foundation',0,0,0,3,3,3),box('IN','column',.5,.5,.5,.5,.5,.5)]));close(rows(nested).IN.measuredNetVolume,0);close(rows(nested).IN.deductedVolume,.125);
  const same=measureBimQuantities(project([box('B','column',0,0,0),box('A','column',0,0,0)]));close(rows(same).A.measuredNetVolume,8);close(rows(same).B.measuredNetVolume,0);
});

test('measurement respects concave extrusion holes and rectangular hollow swept interiors',()=>{
  const cases=measurementAcceptanceCases(),concave=measureBimQuantities(cases.find(c=>c.name==='concave-profile-and-void').project),hollow=measureBimQuantities(cases.find(c=>c.name==='hollow-rectangular-sweep').project);
  close(rows(concave).S.rawVolume,19);close(rows(concave).S.deductedVolume,1);close(rows(concave).S.measuredNetVolume,18);assert.deepEqual(concave.deductions.map(d=>d.retainedById),['C-CUT']);
  close(rows(hollow).D.rawVolume,7);close(rows(hollow).D.deductedVolume,.8);close(rows(hollow).D.measuredNetVolume,6.2);assert.deepEqual(hollow.deductions.map(d=>d.retainedById),['C-CUT']);
  const touching=measureBimQuantities(project([box('A','column',0,0,0),box('B','beam',2,0,0)]));assert.deepEqual(touching.deductions,[]);close(touching.totals.measuredNetVolume,16);
});

test('measurement leaves analytic circles and affected lower-priority volumes explicitly unknown',()=>{
  const circle={id:'P',name:'解析圆管',category:'pipe',levelId:'L01',geometry:{kind:'segment',section:'circle',start:[0,0,0],end:[0,0,3],diameter:1,wallThickness:.1}};
  const p=project([circle,box('C','column',-.25,-.25,.5,.5,.5,1),box('FAR','column',5,5,0)]),report=measureBimQuantities(p,{objectPriority:['P']}),byId=rows(report);
  assert.equal(byId.P.status,'unsupported');assert.equal(byId.P.measuredNetVolume,null);close(byId.P.rawVolume,Math.PI*(.25-.16)*3);
  // An AABB candidate in a pipe void remains unknown. A faceted circular
  // Boolean or sampled absence of intersection is not accepted as exact.
  assert.equal(byId.C.status,'blocked');assert.equal(byId.C.measuredNetVolume,null);assert.equal(byId.C.diagnostics[0].objectId,'P');assert.equal(byId.FAR.status,'measured');
  assert.equal(report.totals.complete,false);assert.equal(report.totals.measuredNetVolume,null);assert.equal(report.totals.unknownCount,2);close(report.totals.knownMeasuredNetVolume,8);
});

test('measurement excludes demolished phases, spaces and assembly containers rather than double counting',()=>{
  const p=createBimDemoProject({id:'measurement-demo'}),report=measureBimQuantities(p),objects=listBimObjects(p),raw=bimQuantities(p);
  close(report.totals.rawVolume,raw.totals.netVolume);assert.ok(report.rows.some(r=>r.status==='excluded'&&r.category==='space'));assert.equal(report.scope.materialLayerDeductions,false);
  for(const object of objects.filter(o=>o.assembly))assert.equal(rows(report)[object.id].status,'excluded');
  const demolished=project([{...box('D','foundation',0,0,0),phase:'demolished'},box('C','column',0,0,0)]),d=measureBimQuantities(demolished);assert.equal(rows(d).D.status,'excluded');close(rows(d).C.measuredNetVolume,8);close(d.totals.rawVolume,8);
});

test('measurement rejects quota exhaustion and malformed rules without returning partial accepted quantities',()=>{
  const p=project(tripleElements());for(const limit of ['maxObjects','maxPairs','maxOperations','maxPieces','maxEvidence'])assert.throws(()=>measureBimQuantities(p,{[limit]:0}),error=>error instanceof MeasurementLimitError&&error.limit===limit&&error.code==='MEASUREMENT_LIMIT_EXCEEDED');
  for(const options of [{priority:['beam','beam']},{priority:['unregistered']},{objectPriority:['missing']},{rule:{confirmed:'yes'}},{rule:{source:''}},{tolerance:0},{maxOperations:1.2},{silentTruncate:true}])assert.throws(()=>measureBimQuantities(p,options));
  const separate=project(Array.from({length:100},(_,i)=>box('S'+i,'column',i*3,0,0)));const r=measureBimQuantities(separate,{maxPairs:0,maxOperations:0});assert.equal(r.stats.broadPhaseTests,0);assert.equal(r.stats.planeOperations,0);assert.equal(r.totals.complete,true);
});

const confirmed={rule:{source:'PROJECT-CONTRACT-42',basis:'测试项目按基础、柱、梁的顺序保留，合同单价按扣减后的同材料实体 m³ 计取。',confirmed:true}};
const costItem=(id,objectIds,extra={})=>({id,name:id,objectIds,unit:'m3',quantitySource:'netVolume',unitRate:100,currency:'CNY',factor:1,kind:'material',...extra});
function pricedProject(){
  const p=project(tripleElements());p.bim.materials=[{id:'M',name:'混凝土',color:'#cccccc',density:2400,unitCost:100,carbonFactor:.2}];for(const e of p.bim.elements)e.materialId='M';
  p.bim.engineering=emptyBimEngineering();p.bim.engineering.lifecycle.costItems=[costItem('TOTAL',['A','B','C'],{factor:1.1}),costItem('USD',['A'],{currency:'USD',unitRate:10}),costItem('NO-RATE',['B'],{unit:'m³',unitRate:null}),costItem('COUNT',['A'],{unit:'ea',quantitySource:'count'}),costItem('MANUAL',['A'],{quantitySource:'manual',quantity:20}),costItem('BAD-UNIT',['A'],{unit:'m2'})];return p;
}

test('measurement pricing requires matching project and report provenance and an explicit compatible m³ basis',()=>{
  const p=pricedProject(),snapshot=JSON.stringify(p),measurement=measureBimQuantities(p,confirmed),cost=priceBimMeasurement(p,JSON.parse(JSON.stringify(measurement))),byId=rows(cost);
  close(byId.TOTAL.rawBaseQuantity,24);close(byId.TOTAL.baseQuantity,16);close(byId.TOTAL.calculatedQuantity,17.6);close(byId.TOTAL.cost,1760);close(byId.USD.cost,80);
  assert.equal(byId['NO-RATE'].cost,null);close(byId['NO-RATE'].baseQuantity,4);assert.equal(byId['NO-RATE'].diagnostics[0].code,'unit-rate-unknown');
  for(const id of ['COUNT','MANUAL','BAD-UNIT']){assert.equal(byId[id].cost,null);assert.ok(byId[id].diagnostics.some(d=>d.code==='incompatible-quantity-basis'));}
  assert.deepEqual(cost.totals.map(t=>[t.currency,t.unpricedCount]),[['CNY',4],['USD',0]]);close(cost.totals[0].knownCost,1760);close(cost.totals[1].knownCost,80);assert.equal(JSON.stringify(p),snapshot);
  const unconfirmed=priceBimMeasurement(p,measureBimQuantities(p));assert.equal(unconfirmed.rows[0].cost,null);assert.ok(unconfirmed.rows[0].diagnostics.some(d=>d.code==='measurement-rule-unconfirmed'));
  const changed=structuredClone(p);changed.bim.elements[0].geometry.width+=.1;assert.throws(()=>priceBimMeasurement(changed,measurement),e=>e.code==='MEASUREMENT_STALE');
  const changedRate=structuredClone(p);changedRate.bim.engineering.lifecycle.costItems[0].unitRate=110;assert.throws(()=>priceBimMeasurement(changedRate,measurement),e=>e.code==='MEASUREMENT_STALE');
  const altered=structuredClone(measurement);altered.rows[0].measuredNetVolume=0;assert.throws(()=>priceBimMeasurement(p,altered),e=>e.code==='MEASUREMENT_REPORT_CHANGED');
});

test('measurement pricing does not silently price mixed material, layered or partly unsupported object sets',()=>{
  const mixed=pricedProject();mixed.bim.materials.push({...mixed.bim.materials[0],id:'M2',name:'另一材料'});mixed.bim.elements[1].materialId='M2';const mixedCost=priceBimMeasurement(mixed,measureBimQuantities(mixed,confirmed));
  assert.equal(rows(mixedCost).TOTAL.cost,null);assert.ok(rows(mixedCost).TOTAL.diagnostics.some(d=>d.code==='mixed-material-basis'));close(rows(mixedCost).USD.cost,80);
  const partly=pricedProject();partly.bim.elements.push({id:'P',name:'圆管',category:'pipe',levelId:'L01',materialId:'M',geometry:{kind:'segment',section:'circle',start:[8,8,0],end:[8,8,3],diameter:.5,wallThickness:.05}});partly.bim.engineering.lifecycle.costItems=[costItem('PART',['A','P'])];const partialCost=priceBimMeasurement(partly,measureBimQuantities(partly,confirmed));assert.equal(partialCost.rows[0].baseQuantity,null);assert.equal(partialCost.rows[0].cost,null);assert.ok(partialCost.rows[0].diagnostics.some(d=>d.code==='unknown-measured-quantity'));
  const layered=createAuthoringDemoProject(),wall=layered.bim.authoring.walls[0];layered.bim.engineering=emptyBimEngineering();layered.bim.engineering.lifecycle.costItems=[costItem('LAYER',[wall.id])];const layerCost=priceBimMeasurement(layered,measureBimQuantities(layered,confirmed));assert.equal(layerCost.rows[0].cost,null);assert.ok(layerCost.rows[0].diagnostics.some(d=>d.code==='layer-volume-basis-unsupported'));
});

test('measurement has independent native OCC Boolean and Shapely volume agreement for 14 fixtures',{timeout:120000},()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bim-measurement-'));
  try{const cases=measurementAcceptanceCases().map(c=>({...c,measurement:measureBimQuantities(c.project)}));fs.writeFileSync(path.join(directory,'cases.json'),JSON.stringify(cases));
    const result=spawnSync('python',['scripts/validate-bim-measurement.py',directory],{cwd:path.resolve(import.meta.dirname,'..'),encoding:'utf8',maxBuffer:4*1024*1024});assert.equal(result.status,0,result.stderr||result.stdout);const report=JSON.parse(result.stdout);assert.equal(report.status,'passed');assert.equal(report.cases,14);assert.equal(report.objectChecks,51);assert.equal(report.occChecks,51);assert.equal(report.shapelyChecks,45);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

// Keep the specialist regression in the normal root test gate.
import './cost/wall-finish-budget.test.mjs';

// Integration: include specialist suite in the existing root regression gate.
import './cost/horizontal-finish-material-takeoff.test.mjs';
