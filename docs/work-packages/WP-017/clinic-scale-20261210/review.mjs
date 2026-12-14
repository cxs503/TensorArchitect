/** Issue one open technical query per source room and check receipt against both object identities. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {parseBuildingProject,serializeBuildingProject} from '../../../../dist/core/building-io.js';
import {exportBIMBCF,prepareBIMBCFImport} from '../../../../dist/core/bim-exchange.js';
import {federationObjectId} from '../../../../dist/core/bim-federation.js';
const [folder]=process.argv.slice(2);
const p=parseBuildingProject(await fs.readFile(path.join(folder,'selected.json'),'utf8'));
const evidence=JSON.parse(await fs.readFile(path.join(folder,'model-receipt.json')));
const rows=evidence.stages.find(s=>s.stage==='survey').rows;
const model=p.bim.federation.models[0];
const issues=rows.map(r=>{
  const source=model.elements.find(e=>e.guid===r.guid);
  assert.ok(source.mesh);
  return {id:'DENTAL-AREA-'+r.number,title:r.number+' 诊疗室面积口径核对',
    description:'建筑 IFC 的空间水平投影为 '+r.sourceFootprintM2.toFixed(4)+' m²，设计与移交 COBie 表净面积分别为 '+r.designCOBieNetM2+'、'+r.handoverCOBieNetM2+' m²。请建筑与资料负责人核对面积边界、扣除项及交付依据。源 GUID '+r.guid+'。',
    status:'open',priority:'normal',discipline:'architecture',elementIds:[r.objectId,federationObjectId(model.id,source.expressId)]};
});
const data=exportBIMBCF(p,{issues,author:'TensorArchitect · 建筑资料技术复核'});
await fs.writeFile(path.join(folder,'area-review.bcfzip'),data);
const result=await prepareBIMBCFImport(data,p);
assert.deepEqual(result.diagnostics,[]);
assert.equal(result.outcomes.length,7);
assert.ok(result.outcomes.every(o=>o.topicAction==='added'&&o.selectedObjectCount===2));
const native=serializeBuildingProject(result.project);
const restored=parseBuildingProject(native);
assert.equal(restored.bim.issues.length,7);
assert.ok(restored.bim.issues.every(i=>i.status==='open'&&i.elementIds.length===2));
const replay=await prepareBIMBCFImport(data,restored);
assert.equal(replay.commands.length,0);
await fs.writeFile(path.join(folder,'reviewed.json'),native);
await fs.writeFile(path.join(folder,'issue-receipt.json'),JSON.stringify({projectId:p.id,originalModelSHA256:model.sourceSHA256,
  received:result.outcomes,replayChanges:replay.commands.length,status:'open',professionalApproval:false},null,2)+'\n');
