import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
const [root,project]=process.argv.slice(2);
const {readNativeDwgStoredZip}=await import(path.resolve(project,'dist/core/native-dwg-import.js'));
const hash=val=>createHash('sha256').update(val).digest('hex');
function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
const summary=[];
for(const edition of ['r3','r4','received']){
 const p=path.join(root,edition),z=readNativeDwgStoredZip(fs.readFileSync(path.join(p,'production.zip')));
 const json=n=>JSON.parse(Buffer.from(z.get(n).bytes).toString());
 const cad=json('cad-batches/index.json'),ws=json('design-production.json'),report=json('production-report.json'),manifest=json('manifest.json'),sheets=json('drawing-index.json');
 const actual=hash(canonical(ws));assert.equal(actual,cad.sourceWorkspaceSHA256);assert.equal(actual,report.workspaceSHA256);assert.equal(actual,manifest.workspaceSHA256);assert.equal(hash(canonical(sheets)),cad.sourceDrawingIndexSHA256);
 assert.equal(hash(z.get(cad.batches[0].name).bytes),cad.batches[0].sha256);assert.equal(ws.project.id,'dossier-7410ec16-5b0a-4904-9190-a80394fcdedb');
 const task=report.tasks[0];assert.equal(task.association,'current-reference');assert.equal(task.status,'calculated');const spec=ws.tasks.find(t=>t.id===task.id);
 const joined={toolId:spec.toolId,input:task.input,basis:spec.basis,parameterRecords:task.usedParameters.map(p=>ws.parameters.find(t=>t.id===p.id)),upstream:task.upstream,projectKey:report.projectKey,objectIds:spec.objectIds,spaceIds:spec.spaceIds};
 assert.equal(hash(canonical(joined)),task.inputSHA256);
 for(const s of sheets)assert.equal(s.sourceInputSHA256,task.inputSHA256);
 summary.push({edition,modelRevision:ws.project.revision,projectId:ws.project.id,currentModelDigest:task.result.results.materialTakeoff.projectSHA256,workspaceSHA256:actual,drawingIndexSHA256:cad.sourceDrawingIndexSHA256,sourceInputSHA256:task.inputSHA256,automaticCADBatchSHA256:cad.batches[0].sha256,sheets:sheets.length});
}
assert.notEqual(summary[0].currentModelDigest,summary[1].currentModelDigest);
assert.equal(summary[1].currentModelDigest,summary[2].currentModelDigest);
fs.writeFileSync(path.join(root,'origins.json'),JSON.stringify(summary,null,2));
