import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [dist,root,folder,previous]=process.argv.slice(2);
const imp=n=>import(pathToFileURL(path.resolve(dist,'core',n+'.js')));
const {createBimProject}=await imp('bim-model');
const {emptyAuthoringData}=await imp('bim-authoring');
const {applyAuthoringCommands}=await imp('bim-authoring-commands');
const {normalizeBuildingProject}=await imp('building-project');
const {measureBimQuantities}=await imp('bim-measurement');
const {createBimDrawingView,exportBimDrawingSVG,exportBimDrawingDXF}=await imp('bim-drawings');
const {exportBIMIFC}=await imp('bim-exchange');
const load=async f=>JSON.parse(await fs.readFile(f));
const dossier=await load(path.join(folder,'dossier.json'));
const refs=await load(path.join(root,'reference.json'));
const approvedSet=dossier.documents.some(d=>d.originalName==='aug04-S202.pdf');
const late=dossier.documents.some(d=>d.originalName==='nov22-S202.pdf');
const issued=dossier.documents.some(d=>d.originalName==='nov07-S202.dwg');
const dims=issued?refs.pdf[approvedSet?'aug04':late?'nov22':'nov07']:refs.earlierSchedule;
const low=issued?dims.lowerIn:dims.W4In;
const high=issued?dims.upperIn:dims.W5In;
const sourceFile=approvedSet?'aug04-S202.pdf':late?'nov22-S202.pdf':issued?'nov07-S202.dwg':'nov02-schedule.pdf';
const document=dossier.documents.find(d=>d.originalName===sourceFile);
assert.equal(document.sha256,approvedSet?refs.pdf.aug04.sourceSHA256:late?refs.pdf.nov22.sourceSHA256:issued?refs.dwgSHA256:refs.earlierSchedule.sourceSHA256);
const rows=[['W4','地下墙 W4',low,0],['W5','上层墙 W5',high,1]];
let model;
if(previous){
  model=await load(path.join(previous,'model.json'));
  assert.equal(model.id,dossier.id);
}else{
  model=createBimProject({id:dossier.id,name:'CTR 坡道墙｜单位墙面复核'});
  model.spaces=[];model.walls=[];model.openings=[];model.program=[];model.bim.authoring=emptyAuthoringData();model.levels=model.levels.slice(0,1);
  model.levels[0].name='归一化取样截面'; model.bim.suppressedDerivedIds=['slab-L01'];
  model=normalizeBuildingProject(model);
}
const commands=[];
for(const [id,name,thickness,index] of rows){
  const x=index*2+thickness*.0254/2;
  for(const [end,y] of [['A',0],['B',1]]){
    const nodeId=id+'-'+end;
    commands.push(previous?{op:'update',collection:'nodes',id:nodeId,changes:{x}}:
      {op:'add',collection:'nodes',value:{id:nodeId,name:nodeId,buildingId:'B01',x,y}});
  }
  const changes={name:name+' · '+(approvedSet?'2020.07.15':late?'11.22':issued?'11.07':'11.02'),thickness:thickness*.0254};
  commands.push(previous?{op:'update',collection:'walls',id,changes}:
    {op:'add',collection:'walls',value:{id,...changes,levelId:'L01',startNodeId:id+'-A',endNodeId:id+'-B',heightMode:'fixed',height:1}});
}
model=applyAuthoringCommands(model,commands,{expectedRevision:model.revision});
const measured=measureBimQuantities(model);
assert.equal(measured.rows.filter(r=>r.physical).length,2);
for(const [id,,inch] of rows){
 const r=measured.rows.find(r=>r.id===id); assert.ok(Math.abs(r.measuredNetVolume-inch*.0254)<1e-9);
}
const view={kind:'section',levelId:'L01',axis:'y',position:model.buildings[0].y+.5,scale:10,objectIds:rows.map(r=>r[0]),title:'CTR 坡道墙取样剖面 · '+(approvedSet?'2020-07-15':late?'2019-11-22':issued?'2019-11-07':'2019-11-02')};
const outputs=new Map(Object.entries({
 'model.json':JSON.stringify(model,null,2),'takeoff.json':JSON.stringify(measured,null,2),
 'section-view.json':JSON.stringify(createBimDrawingView(model,view),null,2),
 'section.svg':exportBimDrawingSVG(model,view),'section.dxf':exportBimDrawingDXF(model,view),'model.ifc':exportBIMIFC(model)
}));
const files=[];
for(const [name,data] of outputs){
 await fs.writeFile(path.join(folder,name),data);files.push({name,bytes:Buffer.byteLength(data),sha256:createHash('sha256').update(data).digest('hex')});
}
await fs.writeFile(path.join(folder,'stage.json'),JSON.stringify({projectId:dossier.id,dossierSourceRevision:dossier.sourceRevision,
 modelRevision:model.revision,projectKey:measured.projectKey,reportKey:measured.reportKey,inputs:dossier.documents.map(d=>({id:d.id,name:d.originalName,sha256:d.sha256})),
 thicknessSource:document.id,normalization:'Each of W4 and W5 is a 1 m by 1 m sample. Samples are displayed side by side. The full wall height, openings, reinforcement and length have not been modelled.',
 geometryUnit:'m',structuralCapacityVerified:false,professionalReceipt:false,files},null,2));
