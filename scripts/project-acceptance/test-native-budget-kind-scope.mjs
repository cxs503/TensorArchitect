import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createBimProject,listBimObjects} from '../../dist/core/bim-model.js';
import {buildingProjectKey,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {exportConstructionBudgetCSV} from '../../dist/core/construction-cost.js';
import {collectNativeBudget} from './confirmed-wall-budget-replay.mjs';
const out=process.argv[2];if(out)await mkdir(out,{recursive:true});
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const [use,n,w,d] of [['residential',2,28,18],['office',4,36,24]]){
  const p=createBimProject({id:'kind-'+use,name:'Synthetic '+use,floorCount:n,width:w,depth:d});p.brief.use=use;
  const source=normalizeBuildingProject(p),original=JSON.stringify(source),target=source.walls[0];
  const opts={currency:'CNY',requiredDisciplines:['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']};
  function packets(model){
    const key=buildingProjectKey(model),objects=listBimObjects(model);
    const row=(object,scopeCode,kind,discipline,quantitySource,unit,unitRate)=>({id:object+'-'+kind,name:scopeCode,objectIds:[object],scopeCode,kind,discipline,quantitySource,unit,unitRate,currency:'CNY',factor:1,priceSource:unitRate===null?'':'explicit synthetic rate',priceDate:unitRate===null?null:'2027-01-01',measurementBasis:'native geometry',sourceProjectKey:key});
    const wallRows=[],structure=[],finish=[];
    for(const [i,level] of model.levels.entries()){
      const wall=model.walls.find(o=>o.levelId===level.id),room=model.spaces.find(o=>o.levelId===level.id),slab=objects.find(o=>o.levelId===level.id&&['slab','roof'].includes(o.category));assert.ok(wall&&room&&slab);
      wallRows.push(row(wall.id,'wall-body','material','architecture','netVolume','m3',100),row(wall.id,'wall-body','labor','architecture','netVolume','m3',40));
      structure.push(row(slab.id,'slab-body','material','structure','netVolume','m3',120));
      finish.push(row(room.id,'floor-finish','material','architecture','area','m2',i===n-1?null:20));
    }
    const packet=(sourceId,items)=>({sourceId,projectId:model.id,projectRevision:model.revision,projectKey:key,items});
    return [packet('architecture',wallRows),packet('structure',structure),packet('finishes',finish),packet('coordination',[{...wallRows[0],id:'ref-material'},{...wallRows[1],id:'ref-labor'}])];
  }
  const ap=packets(source),a=collectNativeBudget(source,ap,opts);
  const next=structuredClone(source);next.revision++;next.walls.find(o=>o.id===target.id).thickness-=.05;const revised=normalizeBuildingProject(next),bp=packets(revised),b=collectNativeBudget(revised,bp,opts);
  for(const report of [a,b]){
    assert.equal(report.scopeIdentityVersion,2);assert.equal(report.rows.length,4*n);assert.equal(report.duplicateCount,2);assert.equal(report.totalCost,null);assert.equal(report.complete,false);assert.equal(report.rows.filter(r=>r.cost===null).length,1);
    assert.equal(new Set(report.rows.map(r=>r.scopeIdentity)).size,4*n);assert.ok(report.rows.every(r=>r.scopeIdentity===JSON.stringify([r.objectIds[0],r.kind,r.scopeCode])));
    const csv=exportConstructionBudgetCSV(report);assert.ok(csv.includes('费用范围代码')&&csv.includes(report.projectKey));
  }
  const area=Math.hypot(target.x2-target.x1,target.y2-target.y1)*target.height-source.openings.filter(o=>o.wallId===target.id).reduce((s,o)=>s+o.width*o.height,0);
  const old=new Map(a.rows.map(r=>[r.scopeIdentity,r]));let unchanged=0,changed=0;
  for(const r of b.rows){const q=old.get(r.scopeIdentity);if(r.objectIds[0]===target.id){approx(q.baseQuantity,area*target.thickness);approx(r.baseQuantity-q.baseQuantity,-.05*area);approx(r.cost-q.cost,-.05*area*r.unitRate);assert.equal(r.provenance.length,2);changed++;}else{assert.equal(r.baseQuantity,q.baseQuantity);assert.equal(r.cost,q.cost);unchanged++;}}
  for(const r of b.rows.filter(x=>x.scopeCode==='floor-finish')){const space=revised.spaces.find(o=>o.id===r.objectIds[0]);approx(r.baseQuantity,space.width*space.depth);}
  approx(b.knownCost-a.knownCost,-.05*area*140);assert.equal(changed,2);assert.equal(unchanged,4*n-2);
  assert.deepEqual(collectNativeBudget(revised,[...bp].reverse(),opts),b);
  assert.throws(()=>collectNativeBudget(revised,ap,opts));
  const bad=fn=>{const k=structuredClone(bp);fn(k);assert.throws(()=>collectNativeBudget(revised,k,opts));};
  bad(k=>k[3].items[0].unitRate=101);bad(k=>k[3].items[0].discipline='structure');bad(k=>k[3].items[0].scopeCode='');bad(k=>k[3].items[0].sourceProjectKey=buildingProjectKey(source));bad(k=>k[3].items.push(k[3].items[0]));
  assert.equal(JSON.stringify(source),original);
  const summary={use,levels:n,objects:3*n,rows:b.rows.length,duplicates:b.duplicateCount,changed,unchanged,unknown:1,knownBefore:a.knownCost,knownAfter:b.knownCost,delta:b.knownCost-a.knownCost,negativeChecks:6};
  if(out){await writeFile(`${out}/${use}.json`,JSON.stringify({summary,before:a,after:b},null,2));await writeFile(`${out}/${use}.csv`,exportConstructionBudgetCSV(b));}console.log(JSON.stringify(summary));
}
