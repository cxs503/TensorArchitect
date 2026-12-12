/** Local, explicit reviewed-floor handoff. No production service or database writes. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {previewReviewedFloorHandoff,applyReviewedFloorHandoff} from '../../dist/core/project-tasks/reviewed-floor-handoff.js';
import {sha256} from '../../dist/core/production-data.js';
const [mode,workspacePath,projectPath,admissionPath,bindingsPath,...rest]=process.argv.slice(2);
if(!['preview','apply'].includes(mode)||!bindingsPath)throw new Error('Usage: preview WORKSPACE PROJECT ADMISSION BINDINGS DXF REPORT ...; apply WORKSPACE PROJECT ADMISSION BINDINGS PREVIEW_SHA OUTPUT_DIR DXF REPORT ...');
const [expected,out,...pairs]=mode==='apply'?rest:[null,null,...rest];
if(!pairs.length||pairs.length%2)throw new Error('DXF and review report pairs required');
const read=p=>fs.readFile(p,'utf8'),workspace=JSON.parse(await read(workspacePath)),admissionText=await read(admissionPath),inputs=[];
for(let i=0;i<pairs.length;i+=2)inputs.push({sourceBytes:await fs.readFile(pairs[i]),reportText:await read(pairs[i+1])});
const request={projectText:await read(projectPath),admissionText,admissionSHA256:await sha256(admissionText),bindings:JSON.parse(await read(bindingsPath)),inputs};
const result=mode==='preview'?await previewReviewedFloorHandoff(workspace,request):await applyReviewedFloorHandoff(workspace,request,expected);
if(mode==='apply'){
 const destination=path.resolve(out);await fs.mkdir(destination,{recursive:false});
 try{for(const f of result.files){const target=path.join(destination,f.name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,f.content,{flag:'wx'});}}
 catch(error){await fs.rm(destination,{recursive:true,force:true});throw error;}
}
console.log(JSON.stringify({previewSHA256:result.previewSHA256,receipt:result.receipt}));
