import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildNativeMepQuantityBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {collectCombinedNativeBudget} from './combined-native-budget-replay.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
const out=process.argv[2];if(out)await mkdir(out,{recursive:true});
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const [use,n,w,d] of [['residential',2,28,18],['office',4,36,24]]){
  const model=createBimProject({id:'combined-'+use,name:'Synthetic '+use,floorCount:n,width:w,depth:d});model.brief.use=use;
  const bindings=[];
  for(const [i,l] of model.levels.entries()){
    for(const [j,[category,discipline,length,rate]] of [['pipe','plumbing',3+i,20],['duct','hvac',4+i,30],['cabletray','electrical',5+i,10],['equipment','fire',1,100],['equipment','low-voltage',1,null]].entries()){
      const id=`native-${i}-${j}`,geometry=category==='equipment'?{kind:'box',x:2+j,y:2,z:1,width:.4,depth:.4,height:.4}:category==='pipe'?{kind:'segment',section:'circle',start:[2,2+j,2],end:[2+length,2+j,2],diameter:.1,wallThickness:.005}:{kind:'segment',section:'rectangle',start:[2,2+j,2],end:[2+length,2+j,2],width:.2,height:.1,wallThickness:.005};
      model.bim.elements.push({id,name:id,category,levelId:l.id,geometry});bindings.push({objectId:id,discipline,ownershipSource:'synthetic explicit ownership',measurementBasis:category==='equipment'?'per object':'centreline metres',unitRate:rate,priceSource:rate===null?'':'synthetic rate',priceDate:rate===null?null:'2027-01-01'});
    }
  }
  const e=model.bim.elements[0];model.bim.elements.push({...structuredClone(e),id:'unassigned',name:'unassigned'},{...structuredClone(e),id:'review-only',name:'review-only',properties:[{set:'Review',name:'QuantityEligible',type:'boolean',value:false,unit:''}]});
  const target=model.walls[0].id,other=model.walls[1].id;
  const raw=async p=>{const project=normalizeBuildingProject(p);return {project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'normal',items:bindings},{conditionId:'alternative',items:structuredClone(bindings)}]};};
  const opts={currency:'CNY',requiredDisciplines:['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']};
  const packets=(p,m)=>{const key=buildingProjectKey(p);const wall=(id,rate)=>({id,name:'wall',objectIds:[id],scopeCode:'wall-net-volume',quantitySource:'netVolume',unit:'m3',unitRate:rate,currency:'CNY',kind:'material',factor:1,discipline:'architecture',priceSource:rate===null?'':'synthetic rate',priceDate:rate===null?null:'2027-01-01',measurementBasis:'native geometry',sourceProjectKey:key});const packet=(sourceId,items)=>({sourceId,projectId:p.id,projectRevision:p.revision,projectKey:key,items});return [packet('architecture',[wall(target,100),wall(other,null)]),packet('coordination',[{...m.budgetInput.items[0],id:'duplicate-pipe'}])];};
  const a=await raw(model),digest=await hashJSON(a),am=await buildNativeMepQuantityBudget(a),ap=packets(a.project,am),ar=await collectCombinedNativeBudget(a,am,ap,opts);
  const next=structuredClone(a.project);next.revision++;next.walls.find(x=>x.id===target).thickness-=.05;next.bim.elements.find(x=>x.id==='native-0-0').geometry.end[0]+=2;
  const b=await raw(next),bm=await buildNativeMepQuantityBudget(b),bp=packets(b.project,bm),br=await collectCombinedNativeBudget(b,bm,bp,opts);
  const wall=a.project.walls.find(x=>x.id===target),netArea=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1)*wall.height-a.project.openings.filter(o=>o.wallId===target).reduce((s,o)=>s+o.width*o.height,0);
  approx(br.knownCost-ar.knownCost,-.05*netArea*100+40);
  assert.equal(br.rows.length,n*5+2);assert.equal(br.duplicateCount,1);assert.equal(br.totalCost,null);assert.equal(br.complete,false);assert.equal(br.rows.filter(r=>r.cost===null).length,n+1);assert.equal(br.mepInventory.length,n*5+2);
  const byId=new Map(ar.rows.map(r=>[r.scopeIdentity,r]));let unchanged=0;
  for(const row of br.rows){const old=byId.get(row.scopeIdentity);if(row.objectIds[0]===target){approx(row.baseQuantity-old.baseQuantity,-.05*netArea);}else if(row.objectIds[0]==='native-0-0'){approx(row.baseQuantity-old.baseQuantity,2);approx(row.cost-old.cost,40);}else{assert.equal(row.baseQuantity,old.baseQuantity);assert.equal(row.cost,old.cost);unchanged++;}}
  assert.deepEqual(await collectCombinedNativeBudget(b,bm,[...bp].reverse(),opts),br);
  await assert.rejects(collectCombinedNativeBudget(b,am,bp,opts));await assert.rejects(collectCombinedNativeBudget(b,bm,ap,opts));
  const tamper=structuredClone(bm);tamper.budget.knownCost=0;await assert.rejects(collectCombinedNativeBudget(b,tamper,bp,opts));
  const bad=async fn=>{const p=structuredClone(bp);fn(p);await assert.rejects(collectCombinedNativeBudget(b,bm,p,opts));};
  await bad(p=>p[1].items[0].scopeCode='alias');await bad(p=>p[1].items[0].objectIds=['review-only']);await bad(p=>p[1].items[0].objectIds=['unassigned']);await bad(p=>p[1].items[0].unitRate=99);await bad(p=>p[0].items[0].priceSource='');await bad(p=>p[0].items[0].priceDate=null);await bad(p=>p[1].items[0].discipline='fire');
  assert.equal(await hashJSON(a),digest);
  const summary={use,levels:n,rows:br.rows.length,inventory:br.mepInventory.length,duplicates:br.duplicateCount,unknown:br.rows.filter(r=>r.cost===null).length,knownBefore:ar.knownCost,knownAfter:br.knownCost,delta:br.knownCost-ar.knownCost,unchanged,negativeChecks:10};
  if(out)await writeFile(`${out}/${use}.json`,JSON.stringify({summary,before:ar,after:br},null,2));console.log(JSON.stringify(summary));
}
