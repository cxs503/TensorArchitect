import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {circularPipeHeadCoefficient,summarizeMappedPipeQuantities} from '../../dist/core/energy/zoned-shared-hydronics.js';
import {prepareMappedPipeBudget} from './mapped-pipe-budget.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const src='Independent synthetic straight pipe geometry and material rates only';
function fixture(name,width,depth,L,d,w){
 const p=createBimProject({id:name,name,width,depth,floorCount:1});p.brief.use=name;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
 p.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 for(const [i,id] of ['changed','independent','missing-price','unmapped'].entries())p.bim.elements.push({id,name:id,category:'pipe',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:'water',phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'segment',start:[1,1+i,2],end:[1+L+i,1+i,2],section:'circle',diameter:d,wallThickness:w}});
 return normalizeBuildingProject(p);
}
// These are actual specialist geometry calculations and quantity reducer outputs,
// not a full upstream HVAC replay. No claim that the synthetic plant is designed.
async function receipt(p,{conflict=false}={}){
 const segments=await Promise.all(p.bim.elements.filter(e=>e.id!=='unmapped').map(async e=>({objectId:e.id,objectSHA256:await hashJSON(e),pipeSystemId:e.systemId,...circularPipeHeadCoefficient(e.geometry,.02,1,9.81)})));
 const plant={systemId:'plant',status:'candidate-water-duty',water:{coils:segments.map(()=>({}))},geometryEvidence:segments.map((s,i)=>({coilObjectId:'coil-'+i,segments:[s]}))};
 const conditions=[{conditionId:'summer',plants:[plant]},{conditionId:'winter',plants:[plant]}];
 if(conflict)conditions.push({conditionId:'other',plants:[{...plant,systemId:'other-plant',geometryEvidence:[plant.geometryEvidence[0]]}]});
 return {schema:'tensorarchitect.zoned-shared-hydronics/1',association:{projectSHA256:await hashJSON(p),sourceRevision:p.revision,hydronicBasisSHA256:await hashJSON({source:src,revision:p.revision})},conditions,pipeQuantity:summarizeMappedPipeQuantities(conditions)};
}
const item=(id,unitRate,quantitySource='length')=>({id,name:id,objectIds:[id],discipline:'plumbing',quantitySource,unit:quantitySource==='length'?'m':'m3',currency:'CNY',kind:'material',factor:1,unitRate,priceSource:unitRate===null?'':src,priceDate:unitRate===null?null:'2026-12-28',measurementBasis:'Analytical straight pipe body only',scopeCode:'body-'+id});
const items=[item('changed',50),item('independent',200,'netVolume'),item('missing-price',null),item('unmapped',10)];
const opts=async(p,h,rows=items)=>({expectedProjectSHA256:await hashJSON(p),expectedHydronicSHA256:await hashJSON(h),currency:'CNY',items:rows});
for(const [name,width,depth,L,d,w,delta] of [['residential',28,18,4,.056,.003,.5],['office',32,20,9,.088,.004,1.25]])test(name,async()=>{
 const p=fixture(name,width,depth,L,d,w),original=JSON.stringify(p),h=await receipt(p),o=await opts(p,h),a=await prepareMappedPipeBudget(p,h,o);
 near(a.links.find(r=>r.objectId==='changed').quantity,L);near(a.links.find(r=>r.objectId==='independent').quantity,Math.PI*(d*d-(d-2*w)**2)*(L+1)/4);
 assert.deepEqual(a.links[0].conditionIds,['summer','winter']);assert.equal(a.budget.rows.find(r=>r.id==='missing-price').cost,null);assert.equal(a.budget.totalCost,null);assert.equal(a.wholeProjectBudget,null);assert.deepEqual(a.blocked,[{id:'unmapped',objectId:'unmapped',reason:'unmapped-pipe',cost:null}]);assert.equal(a.budget.rows.length,3);assert.ok(a.budgetCSV.includes('missing-price'));
 const next=structuredClone(p);next.revision++;next.bim.elements.find(e=>e.id==='changed').geometry.end[0]+=delta;const n=normalizeBuildingProject(next),h2=await receipt(n),b=await prepareMappedPipeBudget(n,h2,await opts(n,h2));
 near(b.budget.knownCost-a.budget.knownCost,delta*50);assert.deepEqual(a.links.find(r=>r.objectId==='independent'),b.links.find(r=>r.objectId==='independent'));assert.equal(JSON.stringify(p),original);
 await assert.rejects(prepareMappedPipeBudget(n,h,await opts(n,h)),/Mixed hydronic/);await assert.rejects(prepareMappedPipeBudget(p,h,{...o,expectedHydronicSHA256:'0'.repeat(64)}),/pins/);
 await assert.rejects(prepareMappedPipeBudget(p,h,{...o,items:[...items,items[0]]}),/Duplicate/);
 await assert.rejects(prepareMappedPipeBudget(p,h,{...o,items:[{...items[0],unit:'mm'}]}),/basis/);
 const altered=structuredClone(h);altered.pipeQuantity.objects[0].lengthM+=1;await assert.rejects(prepareMappedPipeBudget(p,altered,await opts(p,altered)),/condition evidence/);
 const c=await receipt(p,{conflict:true}),blocked=await prepareMappedPipeBudget(p,c,await opts(p,c));assert.equal(blocked.blocked[0].reason,'conflicting-mapping');assert.deepEqual(blocked.links.find(r=>r.objectId==='independent'),a.links.find(r=>r.objectId==='independent'));
 const omitted=await prepareMappedPipeBudget(p,h,await opts(p,h,[items[0]]));assert.deepEqual(omitted.unselectedMappedObjectIds,['independent','missing-price']);assert.equal(omitted.budget.totalCost,null);
 console.log(JSON.stringify({name,beforeLength:L,afterLength:L+delta,independentVolume:a.links[1].quantity,beforeKnown:a.budget.knownCost,afterKnown:b.budget.knownCost,delta:b.budget.knownCost-a.budget.knownCost,blocked:a.blocked.length,missingPrice:a.budget.rows.find(r=>r.id==='missing-price').cost}));
});
