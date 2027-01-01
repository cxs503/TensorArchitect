import assert from 'node:assert/strict';
import {createBimProject} from '../../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON} from '../../../dist/core/production-data.js';
import {buildNativeMepQuantityBudget,verifyNativeMepQuantityBudget} from '../../../dist/core/plumbing/room-mep-quantity-budget.js';
const mk=async(use,n)=>{
 const p=createBimProject({id:'synthetic-'+use,name:'Synthetic '+use,floorCount:n,width:use==='residential'?28:36,depth:use==='residential'?18:24});
 p.brief.use=use;
 const items=[],expected={};
 for(const [i,l] of p.levels.entries()){
  const specs=[['pipe','plumbing',3+i,20],['duct','hvac',4+i,30],['cabletray','electrical',5+i,10],['equipment','fire',1,100],['equipment','low-voltage',1,null]];
  for(const [j,[category,discipline,q,rate]] of specs.entries()){
   const objectId=`mep-${i}-${j}`,geometry=category==='equipment'?{kind:'box',x:2+j,y:2,z:1,width:.4,depth:.4,height:.4}:category==='pipe'?{kind:'segment',section:'circle',start:[2,2+j,2],end:[2+q,2+j,2],diameter:.1,wallThickness:.005}:{kind:'segment',section:'rectangle',start:[2,2+j,2],end:[2+q,2+j,2],width:.2,height:.1,wallThickness:.005};
   p.bim.elements.push({id:objectId,name:objectId,category,levelId:l.id,geometry});
   items.push({objectId,discipline,ownershipSource:'synthetic explicit ownership',measurementBasis:category==='equipment'?'per object':'centreline metres',unitRate:rate,priceSource:rate===null?'':'synthetic rate',priceDate:rate===null?null:'2027-01-01'});
   expected[objectId]={q,cost:rate===null?null:q*rate};
  }
 }
 const base=p.bim.elements[0];p.bim.elements.push({...structuredClone(base),id:'unassigned',name:'unassigned'},{...structuredClone(base),id:'review-only',name:'review-only',properties:[{set:'Review',name:'QuantityEligible',type:'boolean',value:false,unit:''}]});
 const project=normalizeBuildingProject(p),raw={project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'normal',items},{conditionId:'alternative',items:structuredClone(items)}]};
 return {raw,expected};
};
for(const [use,n] of [['residential',2],['office',4]]){
 const {raw,expected}=await mk(use,n),initial=await hashJSON(raw),a=await buildNativeMepQuantityBudget(raw),byId=new Map(a.quantityRows.map(r=>[r.objectId,r]));
 assert.equal(a.quantityRows.length,n*5+2);assert.equal(a.budget.rows.length,n*5);assert.equal(a.budget.totalCost,null);
 for(const [id,v] of Object.entries(expected)){assert.equal(byId.get(id).quantity,v.q);assert.equal(byId.get(id).cost,v.cost);assert.equal(byId.get(id).conditionIds.length,2);}
 const cost=Object.values(expected).reduce((s,v)=>s+(v.cost??0),0);assert.equal(a.budget.knownCost,cost);
 assert.equal(byId.get('unassigned').cost,null);assert.equal(byId.get('review-only').quantity,null);
 const next=structuredClone(raw);next.project.bim.elements[0].geometry.end[0]+=2;next.project.revision++;next.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(next.project));
 const b=await buildNativeMepQuantityBudget(next);assert.equal(b.budget.knownCost-cost,40);assert.equal(b.quantityRows[0].quantity-byId.get('mep-0-0').quantity,2);
 for(const row of b.quantityRows.slice(1))assert.deepEqual(row,byId.get(row.objectId));
 await verifyNativeMepQuantityBudget(next,b);await assert.rejects(verifyNativeMepQuantityBudget(next,a),/stale or altered/);
 const conflict=structuredClone(raw);conflict.conditions[1].items[0].unitRate=99;await assert.rejects(buildNativeMepQuantityBudget(conflict),/conflicting ownership/);
 const missing=structuredClone(raw);for(const c of missing.conditions)c.items[0].priceSource='';const m=await buildNativeMepQuantityBudget(missing);assert.equal(m.budget.knownCost,cost-60);assert.equal(m.quantityRows[0].quantity,3);assert.equal(m.quantityRows[0].cost,null);
 const tampered=structuredClone(b);tampered.quantityRows[0].cost=0;await assert.rejects(verifyNativeMepQuantityBudget(next,tampered),/stale or altered/);
 assert.equal(await hashJSON(raw),initial);
 console.log(JSON.stringify({use,levels:n,inventory:a.quantityRows.length,owned:a.budget.rows.length,unpriced:a.budget.rows.filter(r=>r.cost===null).length,knownCost:cost,revisedKnownCost:b.budget.knownCost,unchanged:b.quantityRows.length-1,staleRejected:true,conflictRejected:true,missingPriceIsolated:true,tamperRejected:true}));
}
