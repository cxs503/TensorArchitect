/** Build both independent review stages using the same native room identities. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createBimProject,listBimObjects,applyBimCommands} from '../../../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../../../dist/core/bim-authoring-commands.js';
import {serializeBuildingProject,parseBuildingProject} from '../../../../dist/core/building-io.js';
import {buildingProjectKey,normalizeBuildingProject} from '../../../../dist/core/building-project.js';
import {resolveBuildingProfile,getBuildingType,evaluateTypeRequirements} from '../../../../dist/core/building-types.js';
import {createBimDrawingView,exportBimDrawingSVG,exportBimDrawingDXF} from '../../../../dist/core/bim-drawings.js';
import {exportBIMIFC} from '../../../../dist/core/bim-exchange.js';

const [file,out,projectId]=process.argv.slice(2);
assert.ok(projectId);
const source=JSON.parse(await fs.readFile(file,'utf8'));
const typeId='healthcare.medical-dental-clinic';
let p=createBimProject({id:projectId,name:'Medical-Dental Clinic · 七间普通牙科诊疗室'});
p.program=[];p.walls=[];p.spaces=[];p.openings=[];
p.bim.authoring=emptyAuthoringData();
p.levels=p.levels.slice(0,1);
const level=p.levels[0],building=p.buildings[0];
building.name='综合门诊 · 二层核对范围';building.width=40;building.depth=16;
level.name='Second Floor · 局部相对标高';level.height=2.80+level.slabThickness;
p.bim.suppressedDerivedIds=['slab-'+level.id];
p.designProfile=resolveBuildingProfile({typeId,inputs:{clinicalRooms:7,location:'Medical-Dental Clinic · Second Floor · 建筑 IFC 与两阶段 COBie Space 表'}});
p=normalizeBuildingProject(p);
const rooms=source.rooms, ids=rooms.map(r=>'CLINIC-'+r.number);
const receipt={projectId,typeId,sourceToNativeTranslation:[building.x+50,building.y-40,-4.57],sources:source.sources,stages:[]};
for(const stage of ['envelope','survey']){
  const folder=path.join(out,stage);await fs.mkdir(folder,{recursive:true});
  const commands=rooms.map((r,i)=>{
    const points=r.profile.map(([x,y])=>[x+50,y-40]);
    const xs=points.map(q=>q[0]),ys=points.map(q=>q[1]),west=Math.min(...xs),east=Math.max(...xs),south=Math.min(...ys),north=Math.max(...ys);
    const box=[[west,south],[east,south],[east,north],[west,north]];
    return stage==='envelope'?{op:'add',collection:'rooms',value:{id:ids[i],name:r.number+' '+r.description,levelId:level.id,profile:box}}:
      {op:'update',collection:'rooms',id:ids[i],changes:{profile:points}};
  });
  p=applyAuthoringCommands(p,commands,{expectedRevision:p.revision});
  if(stage==='envelope'){
    const assignments=rooms.map((r,i)=>({op:'add',collection:'assignments',value:{objectId:ids[i],properties:[
      {set:'ClinicSource',name:'SourceIFCGUID',type:'text',value:r.guid},
      {set:'ClinicSource',name:'ArchitecturalIFCSHA256',type:'text',value:source.sources['Clinic_Architectural.ifc']},
      {set:'ClinicSource',name:'DesignCOBieNetArea',type:'number',value:r.design.NetArea,unit:'m²'},
      {set:'ClinicSource',name:'HandoverCOBieNetArea',type:'number',value:r.handover.NetArea,unit:'m²'}
    ]}}));
    p=applyBimCommands(p,assignments,{expectedRevision:p.revision});
  }
  const native=serializeBuildingProject(p),reopened=parseBuildingProject(native);
  assert.equal(buildingProjectKey(reopened),buildingProjectKey(p));
  const objects=listBimObjects(reopened);
  assert.equal(objects.length,7);
  const rows=rooms.map((r,i)=>{
    const object=objects.find(o=>o.id===ids[i]);
    if(stage==='survey')assert.ok(Math.abs(object.quantities.area-r.areaM2)<1e-6);
    return {objectId:object.id,number:r.number,guid:r.guid,nativeAreaM2:object.quantities.area,
      sourceFootprintM2:r.areaM2,designCOBieNetM2:r.design.NetArea,handoverCOBieNetM2:r.handover.NetArea,
      nativeMinusHandoverM2:object.quantities.area-r.handover.NetArea};
  });
  const view={kind:'plan',levelId:level.id,objectIds:ids,scale:100,title:'Medical-Dental Clinic · '+(stage==='survey'?'IFC 空间轮廓核对':'初核矩形包络')};
  const drawing=createBimDrawingView(reopened,view);
  assert.equal(drawing.primitives.filter(q=>q.role==='space-label').length,7);
  const edgeCount=drawing.primitives.filter(q=>q.role==='space-boundary').length;
  assert.equal(edgeCount,stage==='survey'?rooms.reduce((s,r)=>s+r.profile.length,0):28);
  const checks=evaluateTypeRequirements(p.designProfile,p).checks;
  for(const t of getBuildingType(typeId).specialistTasks)assert.equal(checks.find(c=>c.id===typeId+'.task.'+t.id)?.status,'pending');
  const revision=p.revision,key=buildingProjectKey(p);
  const csv=[['ModelRevision','ModelKey',...Object.keys(rows[0])],...rows.map(row=>[revision,key,...Object.values(row)])].map(row=>row.join(',')).join('\r\n')+'\r\n';
  for(const [name,contents] of Object.entries({'model.json':native,'model.ifc':exportBIMIFC(reopened),'plan.svg':exportBimDrawingSVG(reopened,view),'plan.dxf':exportBimDrawingDXF(reopened,view),'areas.csv':csv,'tasks.json':JSON.stringify(checks.filter(c=>c.id.includes('.task.')),null,2)}))await fs.writeFile(path.join(folder,name),contents);
  receipt.stages.push({stage,revision,key,edgeCount,totalAreaM2:rows.reduce((sum,r)=>sum+r.nativeAreaM2,0),rows});
}
assert.notEqual(receipt.stages[0].key,receipt.stages[1].key);
await fs.writeFile(path.join(out,'model-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
