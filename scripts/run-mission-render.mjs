/** Execute an actual Blender render of a version-bound canonical project. */
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildingMesh,serializeBuildingProject} from '../dist/core/building-io.js';
const root=path.resolve(import.meta.dirname,'..');
const digest=value=>createHash('sha256').update(value).digest('hex');
export async function renderMissionRequest(request,output,{blender=process.env.BLENDER_BIN||'blender',threads=4,timeoutMs=600000}={}){
  if(request.format!=='tensorarchitect-executor-request'||request.schemaVersion!==1||request.kind!=='render'||typeof request.jobId!=='string'||request.jobId.length>200)throw new Error('Invalid executor request');
  const projectText=serializeBuildingProject(request.project),sourceHash=digest(projectText),project=JSON.parse(projectText);
  if(sourceHash!==request.sourceHash||project.revision!==request.sourceRevision)throw new Error('The submitted source version does not match its canonical content');
  const width=request.render?.width??1280,height=request.render?.height??800,samples=request.render?.samples??64;
  if(!Number.isInteger(width)||width<320||width>1920||!Number.isInteger(height)||height<200||height>1200||!Number.isInteger(samples)||samples<8||samples>256)throw new Error('Render budget is out of range');
  if(!Number.isInteger(threads)||threads<1||threads>16)throw new Error('Thread budget is out of range');
  fs.mkdirSync(output,{recursive:true});
  const sourcePath=path.join(output,'project.tensorarchitect-building.json'),meshPath=path.join(output,'geometry.mesh.json');
  fs.writeFileSync(sourcePath,projectText);
  const meshText=JSON.stringify(buildingMesh(project));fs.writeFileSync(meshPath,meshText);
  const spec={...request,project:undefined,projectPath:sourcePath,meshPath,meshHash:digest(meshText),width,height,samples,threads};
  const specPath=path.join(output,'render-input.json');fs.writeFileSync(specPath,JSON.stringify(spec,null,2)+'\n');
  const logfile=fs.openSync(path.join(output,'blender.log'),'w');
  try{await new Promise((resolve,reject)=>{
    const child=spawn(blender,['-b','-t',String(threads),'--python-exit-code','1','--python',path.join(root,'scripts/blender/render_mission.py'),'--','--input',specPath,'--output',output],{stdio:['ignore',logfile,logfile],shell:false});
    const timer=setTimeout(()=>{child.kill('SIGTERM');reject(new Error('Blender execution exceeded the wall-time budget'));},timeoutMs);
    child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Blender failed; see blender.log'));});
  });}finally{fs.closeSync(logfile);}
  const execution=JSON.parse(fs.readFileSync(path.join(output,'render-evidence.json'),'utf8'));
  if(execution.sourceHash!==sourceHash||execution.sourceRevision!==project.revision||execution.engine!=='Blender')throw new Error('Blender output evidence is inconsistent');
  const files=[['render.jpg','image/jpeg','建筑方案真实渲染'],['render-evidence.json','application/json','Blender 执行证据']];
  const artifacts=files.map(([filename,mime,name])=>{const data=fs.readFileSync(path.join(output,filename));return {filename,mime,name,sha256:digest(data),base64:data.toString('base64')};});
  return {status:'completed',jobId:request.jobId,sourceHash,sourceRevision:project.revision,execution,artifacts,engineeringApproved:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.join(root,'scripts/run-mission-render.mjs')){
  const [input,output]=process.argv.slice(2);if(!input||!output)throw new Error('Usage: node scripts/run-mission-render.mjs REQUEST.json OUTPUT_DIRECTORY');
  const result=await renderMissionRequest(JSON.parse(fs.readFileSync(input,'utf8')),path.resolve(output));
  fs.writeFileSync(path.join(output,'executor-response.json'),JSON.stringify(result)+'\n');
  console.log(JSON.stringify({status:result.status,sourceHash:result.sourceHash,sourceRevision:result.sourceRevision,execution:result.execution,artifacts:result.artifacts.map(({base64,...rest})=>rest)}));
}
