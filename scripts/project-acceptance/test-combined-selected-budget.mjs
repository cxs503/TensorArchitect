import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {circularPipeHeadCoefficient,summarizeMappedPipeQuantities} from '../../dist/core/energy/zoned-shared-hydronics.js';
import {combineSelectedBudgets} from './combined-selected-budget.mjs';
const src='Independent synthetic model and material rates only';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const item=(id,oid,discipline,quantitySource,unit,unitRate,kind='material')=>({id,name:id,objectIds:[oid],discipline,quantitySource,unit,unitRate,currency:'CNY',kind,factor:1,priceSource:unitRate===null?'':src,priceDate:unitRate===null?null:'2026-12-28',measurementBasis:src,scopeCode:id});
function fixture(name,width,depth,win,L,d,t){
 const p=createBimProject({id:name,name,width,depth,floorCount:1});p.brief.use=name;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
 const levelId=p.levels[0].id;
 p.spaces.push({id:'R',name:'Room',kind:name,levelId,programId:null,x:.2,y:.2,width:width-.4,depth:depth-.4,locked:false});
 p.walls.push({id:'W',name:'Wall',levelId,x1:.1,y1:.1,x2:width-.1,y2:.1,thickness:.2,height:3,kind:'external',locked:false});
 p.openings.push({id:'V',name:'Window',wallId:'W',kind:'window',offset:.5,width:win,height:1.2,sill:1,locked:false});
 p.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 for(const [i,id] of ['changed','missing-price','unmapped'].entries())p.bim.elements.push({id,name:id,category:'pipe',levelId,typeId:null,materialId:null,systemId:'water',phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'segment',start:[1,1+i,2],end:[1+L+i,1+i,2],section:'circle',diameter:d,wallThickness:t}});
 p.bim.elements.push({id:'COL',name:'Column',category:'column',levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x:1,y:2,z:0,width:.3,depth:.3,height:3,rotation:0}});
 return normalizeBuildingProject(p);
}
async function receipt(p){
 const segments=await Promise.all(p.bim.elements.filter(e=>e.category==='pipe'&&e.id!=='unmapped').map(async e=>({objectId:e.id,objectSHA256:await hashJSON(e),pipeSystemId:e.systemId,...circularPipeHeadCoefficient(e.geometry,.02,1,9.81)})));
 const plant={systemId:'plant',status:'candidate-water-duty',water:{coils:segments.map(()=>({}))},geometryEvidence:segments.map((s,i)=>({coilObjectId:'coil-'+i,segments:[s]}))};
 const conditions=[{conditionId:'summer',plants:[plant]},{conditionId:'winter',plants:[plant]}];
 return {schema:'tensorarchitect.zoned-shared-hydronics/1',association:{projectSHA256:await hashJSON(p),sourceRevision:p.revision,hydronicBasisSHA256:await hashJSON({source:src,revision:p.revision})},conditions,pipeQuantity:summarizeMappedPipeQuantities(conditions)};
}
const geometry={currency:'CNY',scope:'selected geometry',scopeDeclaredComplete:false,measurementMode:'raw',items:[item('window','V','architecture','area','m2',100),item('wall','W','architecture','netVolume','m3',200),item('column','COL','structure','netVolume','m3',300),item('old-pipe','changed','plumbing','length','m',40),item('old-unknown','unmapped','plumbing','length','m',10)]};
const selected=[item('mapped-pipe','changed','plumbing','length','m',50),item('mapped-unknown','unmapped','plumbing','length','m',10),item('mapped-missing-price','missing-price','plumbing','length','m',null)];
const replacements=[{geometryRowId:'old-pipe',mappedRowId:'mapped-pipe',source:src},{geometryRowId:'old-unknown',mappedRowId:'mapped-unknown',source:src}];
const opts=async(p,h,g=geometry)=>({expectedProjectSHA256:await hashJSON(p),expectedHydronicSHA256:await hashJSON(h),expectedGeometrySHA256:await hashJSON(g),currency:'CNY',items:selected,replacements});
for(const [name,width,depth,win,L,d,t,delta] of [['residential',28,18,1.2,4,.056,.003,.5],['office',32,20,1.8,9,.088,.004,1.25]])test(name,async()=>{
 const p=fixture(name,width,depth,win,L,d,t),original=JSON.stringify(p),g0=JSON.stringify(geometry),h=await receipt(p),o=await opts(p,h),a=await combineSelectedBudgets(p,h,geometry,o);
 const row=(out,id)=>out.budget.rows.find(r=>r.id===id);
 near(row(a,'mapped-pipe').cost,L*50);near(row(a,'window').baseQuantity,win*1.2);assert.equal(row(a,'old-pipe'),undefined);assert.equal(row(a,'old-unknown'),undefined);assert.equal(row(a,'mapped-missing-price').cost,null);assert.equal(a.blocked[0].reason,'unmapped-pipe');assert.equal(a.budget.totalCost,null);assert.equal(a.wholeProjectBudget,null);assert.equal(a.budget.rows.length,5);assert.ok(a.budgetCSV.includes('mapped-pipe'));
 const changed=structuredClone(p);changed.revision++;changed.openings[0].width-=.2;changed.bim.elements.find(e=>e.id==='changed').geometry.end[0]+=delta;
 const q=normalizeBuildingProject(changed),h2=await receipt(q),b=await combineSelectedBudgets(q,h2,geometry,await opts(q,h2));
 near(b.knownSubtotal-a.knownSubtotal,-24+9.6+delta*50);near(row(b,'mapped-pipe').cost-row(a,'mapped-pipe').cost,delta*50);near(row(b,'window').cost-row(a,'window').cost,-24);near(row(b,'wall').cost-row(a,'wall').cost,9.6);near(row(b,'column').cost,row(a,'column').cost);assert.equal(JSON.stringify(p),original);assert.equal(JSON.stringify(geometry),g0);
 await assert.rejects(combineSelectedBudgets(p,h,geometry,{...o,replacements:[]}),/Overlapping/);
 await assert.rejects(combineSelectedBudgets(p,h,geometry,{...o,replacements:[...replacements,replacements[0]]}),/Invalid explicit/);
 await assert.rejects(combineSelectedBudgets(p,h,geometry,{...o,replacements:[{...replacements[0],geometryRowId:'window'},replacements[1]]}),/Invalid explicit/);
 await assert.rejects(combineSelectedBudgets(p,h,geometry,{...o,expectedGeometrySHA256:'0'.repeat(64)}),/pin/);
 await assert.rejects(combineSelectedBudgets(q,h,geometry,await opts(q,h)),/Mixed hydronic/);
 console.log(JSON.stringify({name,before:a.knownSubtotal,after:b.knownSubtotal,delta:b.knownSubtotal-a.knownSubtotal,removed:2,blocked:a.blocked.length,missingPrice:row(a,'mapped-missing-price').cost}));
});
