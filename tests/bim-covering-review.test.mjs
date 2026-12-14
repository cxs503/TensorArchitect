import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject,applyBimCommands,listBimObjects,bimQuantities,exportBimQuantitiesCSV} from '../dist/core/bim-model.js';
import {measureBimQuantities} from '../dist/core/bim-measurement.js';
import {importBIMIFC,exportBIMIFC} from '../dist/core/bim-exchange.js';
import {calculateConstructionBudget} from '../dist/core/construction-cost.js';
import {buildingProjectKey} from '../dist/core/building-project.js';
function fixture(){
  const p=createBimDemoProject({id:'covering-review-synthetic'}),room=p.spaces[0];
  const e={id:'COVERING-DEMO',name:'待审饰面',category:'covering',levelId:room.levelId,geometry:{kind:'extrusion',profile:[[0,0],[2,0],[2,2],[0,2]],holes:[[[.5,.5],[1.5,.5],[1.5,1.5],[.5,1.5]]],height:.02,z:.1},properties:Object.entries({Side:'floor',RoomId:room.id,SourceProjectSHA256:'1'.repeat(64),DecisionSHA256:'2'.repeat(64),Status:'candidate-only',EngineeringApproved:false,QuantityEligible:false,ActualMaterial:'unknown'}).map(([name,value])=>({set:'TA_CoveringTrial',name,type:typeof value==='boolean'?'boolean':'text',value,unit:''}))};
  return [p,applyBimCommands(p,[{op:'add',collection:'elements',value:e}],{expectedRevision:p.revision})];
}
const row=(id,source='manual',objectIds=[])=>({id,name:id,discipline:'architecture',quantitySource:source,quantity:source==='manual'?2:null,unit:source==='netVolume'?'m3':source==='area'?'m2':'项',unitRate:100,currency:'CNY',kind:'other',factor:1,priceSource:'synthetic explicit quote',priceDate:'2026-12-14',measurementBasis:'synthetic review',objectIds});
const budget=items=>({currency:'CNY',limit:1000000,stage:'drawing-budget',scope:'synthetic scope',scopeDeclaredComplete:true,items});
test('review-only covering survives IFC and excludes formal quantity and geometry totals',()=>{
  const [before,p]=fixture(),a=bimQuantities(before),b=bimQuantities(p),r=b.rows.find(r=>r.id==='COVERING-DEMO');
  for(const k of ['netVolume','area','length','physicalCount','knownCost','knownCarbon','knownMass'])assert.equal(a.totals[k],b.totals[k],k);
  assert.ok(Math.abs(b.reviewOnlyTotals.netVolume-.06)<1e-12);assert.equal(r.quantityEligible,false);assert.equal(r.cost,null);
  assert.deepEqual(importBIMIFC(exportBIMIFC(p)).project,p);const m=measureBimQuantities(p);assert.equal(m.rows.find(x=>x.id===r.id).status,'unsupported');assert.equal(m.totals.complete,false);
  assert.match(exportBimQuantitiesCSV(p).split(/\r?\n/).find(s=>s.includes(r.id)),/false/);
});
test('source flags, approval, room references and material assignment fail closed',()=>{
  const [,p]=fixture(),e=p.bim.elements.find(x=>x.id==='COVERING-DEMO');
  for(const [key,value] of [['EngineeringApproved',true],['QuantityEligible',true],['RoomId','missing'],['SourceProjectSHA256','invalid'],['ActualMaterial','concrete']]){
    const properties=structuredClone(e.properties);properties.find(x=>x.name===key).value=value;assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:e.id,changes:{properties}}]),/装修饰面/);
  }
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:e.id,changes:{materialId:p.bim.materials[0].id}}]),/装修饰面/);
  assert.throws(()=>applyBimCommands(p,[{op:'update',collection:'elements',id:e.id,changes:{category:'slab'}}]),/待审装修饰面/);
  assert.throws(()=>applyBimCommands(p,[{op:'remove',collection:'elements',id:e.id},{op:'add',collection:'elements',value:{...e,category:'slab'}}]),/待审装修饰面/);
});
test('candidate linked costs and omitted pending scope cannot produce complete budget',()=>{
  const [before,p]=fixture(),items=[row('INDEPENDENT'),...['manual','count','area','netVolume','mass'].map((s,i)=>row('C'+i,s,['COVERING-DEMO']))],r=calculateConstructionBudget(p,budget(items));
  assert.equal(r.knownCost,200);assert.equal(r.totalCost,null);assert.ok(r.rows.slice(1).every(x=>x.cost===null&&x.reasons.some(y=>y.code==='review-only-objects')));
  assert.equal(calculateConstructionBudget(p,budget([row('INDEPENDENT')])).totalCost,null);assert.equal(calculateConstructionBudget(before,budget([row('INDEPENDENT')])).totalCost,200);
  const objects=listBimObjects(p).map(o=>o.id==='COVERING-DEMO'?{...o,category:'slab'}:o);assert.equal(calculateConstructionBudget(p,budget([row('C','count',['COVERING-DEMO'])]),{objects}).rows[0].cost,null);
});
test('editing a candidate leaves unrelated old budget input stale',()=>{
  const [,p]=fixture(),e=p.bim.elements.find(o=>o.id==='COVERING-DEMO'),next=applyBimCommands(p,[{op:'update',collection:'elements',id:e.id,changes:{geometry:{...e.geometry,height:.03}}}],{expectedRevision:p.revision});
  const r=calculateConstructionBudget(next,budget([row('INDEPENDENT'),row('C','manual',[e.id])]),{sourceProjectKey:buildingProjectKey(p)});assert.ok(r.rows.every(x=>x.cost===null));assert.ok(Math.abs(bimQuantities(next).reviewOnlyTotals.netVolume-.09)<1e-12);
});
test('long STEP X2 model text round trips while malformed and overlapping delimiters fail',()=>{
  const [,p]=fixture();p.bim.elements.find(o=>o.id==='COVERING-DEMO').description='长文本'.repeat(500);const text=exportBIMIFC(p);
  assert.equal(importBIMIFC(text).validation.status,'passed');assert.equal(importBIMIFC(text.replace(/\\X2\\([0-9A-Fa-f])/,'\\X2\\Z')).validation.status,'rejected');
  assert.equal(importBIMIFC(text.replace(/\\X2\\[0-9A-Fa-f]+\\X0\\/,'\\X2\\X0\\')).validation.status,'rejected');
});
