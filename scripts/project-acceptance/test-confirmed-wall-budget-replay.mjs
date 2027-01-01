import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {buildingProjectKey,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {collectNativeBudget} from './confirmed-wall-budget-replay.mjs';
const [input,output]=process.argv.slice(2);assert.ok(input&&output);await mkdir(output);
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const dir of await readdir(input,{withFileTypes:true})){
  if(!dir.isDirectory())continue;
  const read=async name=>JSON.parse(await readFile(join(input,dir.name,name),'utf8'));
  const q=normalizeBuildingProject(await read('candidate.json')),r=await read('receipt.json');
  assert.equal(buildingProjectKey(q),r.candidateModelKey);assert.equal(q.revision,r.candidateRevision);
  const p=structuredClone(q);p.revision=r.sourceRevision;p.walls.find(w=>w.id===r.objectId).thickness=r.oldThickness;
  assert.equal(buildingProjectKey(p),r.sourceModelKey);
  const window=p.openings.find(o=>o.kind==='window'),other=p.walls.find(w=>w.id!==r.objectId);assert.ok(window&&other);
  const options={currency:'CNY',requiredDisciplines:['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']};
  function packets(model){
    const key=buildingProjectKey(model);
    const item=(id,objectId,scopeCode,unit,quantitySource,unitRate,discipline)=>({id,name:scopeCode,objectIds:[objectId],scopeCode,unit,quantitySource,unitRate,discipline,currency:'CNY',factor:1,kind:'material',priceSource:unitRate===null?'':'explicit synthetic rate, not market price',priceDate:unitRate===null?null:'2027-01-01',measurementBasis:'native geometry',sourceProjectKey:key});
    const wall=item('wall',r.objectId,'wall-net-volume','m3','netVolume',100,'architecture');
    const packet=(sourceId,items)=>({sourceId,projectId:model.id,projectRevision:model.revision,projectKey:key,items});
    return [packet('architect',[wall,item('window',window.id,'window-area','m2','area',20,'architecture')]),packet('coordination',[{...wall,id:'wall-reference'},item('other',other.id,'wall-net-volume','m3','netVolume',null,'general')])];
  }
  const a=collectNativeBudget(p,packets(p),options),b=collectNativeBudget(q,packets(q),options);
  assert.equal(a.duplicateCount,1);assert.equal(b.duplicateCount,1);assert.equal(b.rows.length,3);assert.deepEqual(collectNativeBudget(q,packets(q).reverse(),options),b);
  const wall=rows=>rows.find(x=>x.objectIds[0]===r.objectId),aw=wall(a.rows),bw=wall(b.rows);
  approx(aw.baseQuantity,r.beforeQuantity.netVolume);approx(bw.baseQuantity,r.afterQuantity.netVolume);
  approx(bw.cost-aw.cost,100*(r.afterQuantity.netVolume-r.beforeQuantity.netVolume));approx(b.knownCost-a.knownCost,bw.cost-aw.cost);
  for(const row of a.rows.filter(x=>x!==aw)){const next=b.rows.find(x=>x.scopeIdentity===row.scopeIdentity);assert.equal(next.cost,row.cost);assert.equal(next.baseQuantity,row.baseQuantity);}
  assert.equal(b.rows.find(x=>x.objectIds[0]===other.id).cost,null);assert.equal(b.totalCost,null);assert.equal(b.complete,false);assert.equal(b.readyForConstruction,false);
  const bad=(fn)=>{const k=packets(q);fn(k);assert.throws(()=>collectNativeBudget(q,k,options));};
  assert.throws(()=>collectNativeBudget(q,packets(p),options));
  bad(k=>k[0].items[0].sourceProjectKey=r.sourceModelKey);bad(k=>k[1].items[0].unitRate=101);bad(k=>k[1].items[0].discipline='structure');bad(k=>k[1].items[0].unit='m2');bad(k=>k[1].items[0].measurementBasis='other');bad(k=>k[1].items[0].scopeCode='');bad(k=>k[1].items[0].objectIds.push(other.id));bad(k=>k[1].items[0].quantitySource='manual');bad(k=>k[1].sourceId=k[0].sourceId);bad(k=>k[1].items.push(k[1].items[0]));
  const result={variant:dir.name,before:a,after:b,knownDelta:b.knownCost-a.knownCost,negativeChecks:11};
  await writeFile(join(output,dir.name+'.json'),JSON.stringify(result));console.log(JSON.stringify({variant:dir.name,rows:b.rows.length,dedup:b.duplicateCount,unknown:b.rows.filter(x=>x.cost===null).length,knownBefore:a.knownCost,knownAfter:b.knownCost,delta:result.knownDelta,negativeChecks:11}));
}
