/** One version-bound preparation and static candidate run, reusing the existing BIM and solver interfaces. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,id,text,finite,unique,hashJSON,csv} from '../production-data.js';
import {prepareBimFrameModel} from './bim-frame-model-input.js';
import {prepareBimPlateModel} from './bim-plate-model-input.js';
import {prepareBimWallModel} from './bim-wall-model-input.js';
import {runBimBoundMultiSurfaceWalls,validateBimBoundUnilateralPatternWalls} from './bim-bound-multi-surface-walls.js';
import {runBimBoundFrameFootings,validateBimBoundUnilateralPatternFrameFootings} from './bim-bound-frame-footings.js';
const fail=m=>{throw new RangeError(m)};
export async function runPreparedBimBuilding(raw){return prepareBimBuilding(raw,false);}
/** Explicit reviewed static contact candidate; never substitutes for the default full-contact or modal route. */
export async function runPreparedBimBuildingUnilateral(raw){return prepareBimBuilding(raw,true);}
/** Geometry and assembly only; never a standalone equilibrium receipt. */
export async function prepareBimBuildingUnilateralPattern(raw){return prepareBimBuilding(raw,true,true);}
async function prepareBimBuilding(raw,unilateral,patternOnly=false){
 // Freeze the validated caller input before the first asynchronous digest.
 raw=structuredClone(checkJSON(raw));plain(raw,['project','expectedProjectSHA256','frame','plates','walls','footings','partialScopeSource',...(unilateral?['unilateralContactSource']:[])],'building preparation');
 const contactSource=unilateral?text(raw.unilateralContactSource,'explicit unilateral contact review source',4000):null;
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)fail('Stale BIM building preparation');
 const bound={project,expectedProjectSHA256:projectSHA256},objects=listBimObjects(project),lookup=new Map(objects.map(o=>[o.id,o]));
 const gaps=[],prepared=[],plateModels=[],wallModels=[],footingModels=[],plateSources=[],wallSources=[],footingSources=[];
 const note=(category,objectId,error)=>gaps.push({category,objectId,message:String(error?.message??error)});
 const plates=rows(raw.plates,'plate assignments',30),walls=rows(raw.walls,'wall assignments',60),feet=rows(raw.footings,'footing assignments',80);
 unique([...plates,...walls,...feet].map(v=>id(v.id)),'surface/footing analysis IDs');
 const frameInput=plain(raw.frame,['modelId','name','basis','memberAssignments','nodeConditions','materials','sections','loadCases','combinations','assumptions'],'frame preparation parameters');
 unique([...rows(frameInput.memberAssignments,'frame assignments',400),...plates,...walls,...feet].map(v=>id(v.objectId)),'assigned BIM object IDs');
 let frame=null;
 try{frame=await prepareBimFrameModel({...frameInput,...bound});if(!frame.model)note('frame',null,'Frame model requires correction');else prepared.push(...frame.bindings.map(b=>({category:'frame',objectId:b.objectId,analysisId:b.memberId})));}catch(e){note('frame',null,e);for(const gap of e.nodeConditionGaps??[])note('frame-node-condition',gap.objectId,gap.message);for(const gap of e.nodeTopologyGaps??[])note('frame-node-topology',gap.objectId,gap.message);for(const gap of e.memberConditionGaps??[])note('frame-member-condition',gap.objectId,gap.message);}
 for(const [category,items,prepare,models,sources] of [['slab',plates,prepareBimPlateModel,plateModels,plateSources],['wall',walls,prepareBimWallModel,wallModels,wallSources]])for(const item of items){
  try{
   plain(item,['id','objectId','source','connections','parameters'],'surface assignment');
   const source=text(item.source,'explicit structural role source',3000),connections=rows(item.connections,'explicit surface connections',200);
   for(const c of connections){plain(c,['surfaceNodeId','frameNodeId','source'],'explicit connection');id(c.surfaceNodeId);id(c.frameNodeId);text(c.source,'connection source',3000);}
   const parameters=plain(item.parameters,category==='slab'?['gridX','gridY','EPa','nu','shearCorrection','foundationModulusNPerM3','sources','nodeConditions','cellLoads']:['subdivisionsU','subdivisionsV','EPa','nu','sources','openingSources','nodes'],'surface parameters');
   const p=await prepare({...parameters,objectId:item.objectId,...bound});
   models.push({id:item.id,objectId:item.objectId,model:p.model,connections:structuredClone(connections),...(category==='slab'?{elevationM:p.elevationM,elevationSource:source}:{})});
   sources.push(category==='slab'?{plateId:item.id,source}:{wallId:item.id,source});
   prepared.push({category,objectId:item.objectId,analysisId:item.id,modelSHA256:p.modelSHA256,areaM2:p.areaM2,volumeM3:p.volumeM3,...(category==='wall'&&p.openingObjectIds.length?{openingObjectIds:p.openingObjectIds}:{})});
  }catch(e){note(category,item.objectId,e);for(const gap of e.wallOpeningGaps??[])note('wall-opening',gap.objectId,gap.message);}
 }
 for(const v of feet){try{
  plain(v,['id','objectId','nodeId','subgradeModulusNPerM3','source','referencePlane','geometrySource'],'footing assignment');
  const o=lookup.get(v.objectId),g=o?.geometry;
  if(!o||o.source!=='bim'||o.phase==='demolished'||o.category!=='foundation'||g?.kind!=='box'||Math.abs(g.rotation/90-Math.round(g.rotation/90))>1e-12||v.referencePlane!=='top')fail('Explicit axial BIM footing and top reference plane required');
  const b=o.bounds,lengthM=b.max[0]-b.min[0],widthM=b.max[1]-b.min[1],centerM=[(b.max[0]+b.min[0])/2,(b.max[1]+b.min[1])/2,b.max[2]];
  footingModels.push({id:v.id,objectId:v.objectId,nodeId:id(v.nodeId),centerM,lengthM,widthM,subgradeModulusNPerM3:finite(v.subgradeModulusNPerM3,'explicit soil modulus',1e3,1e12),source:text(v.source,'explicit soil/support source',4000)});
  footingSources.push({footingId:v.id,referencePlane:v.referencePlane,source:text(v.geometrySource,'footing geometry source',3000)});
  prepared.push({category:'foundation',objectId:v.objectId,analysisId:v.id,lengthM,widthM,centerM});
 }catch(e){note('foundation',v.objectId,e);}}
 const covered=new Set(prepared.map(v=>v.objectId)),unmapped=objects.filter(o=>o.phase!=='demolished'&&['beam','column','wall','slab','foundation','roof'].includes(o.category)&&!covered.has(o.id)).map(o=>({objectId:o.id,category:o.category,levelId:o.levelId,source:o.source}));
 const partialScopeSource=raw.partialScopeSource===undefined?null:text(raw.partialScopeSource,'explicit partial candidate scope',4000);
 if(unmapped.length&&!partialScopeSource)note('coverage',null,'Unmapped BIM objects require explicit partial candidate scope; no complete-building claim');
 if(unilateral&&!footingModels.length)note('foundation',null,'Explicit footings required for unilateral contact review');
 let staticRequest=null,result=null;
 if(!gaps.length&&frame?.model){
  const model={frame:frame.model,plates:plateModels,walls:wallModels,footings:footingModels};
  staticRequest={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedModelSHA256:await hashJSON(model),expectedSourceModelSHA256:projectSHA256,expectedSourceRevision:project.revision};
  try{const q={project,staticRequest,plateSources,footingSources,...(unilateral?{unilateralContactSource:contactSource}:{})};result=wallModels.length?await (patternOnly?validateBimBoundUnilateralPatternWalls:runBimBoundMultiSurfaceWalls)({...q,wallSources}):await (patternOnly?validateBimBoundUnilateralPatternFrameFootings:runBimBoundFrameFootings)(q);}catch(e){note('coupled-solve',null,e);for(const gap of e.surfaceConnectionGaps??[])note('surface-connection',gap.objectId,gap.message);}
 }
 return {format:'tensorarchitect-prepared-bim-building-result',schemaVersion:1,inputSHA256:await hashJSON(raw),projectSHA256,sourceRevision:project.revision,status:result?(patternOnly?'validated-load-pattern-no-equilibrium':unilateral?'candidate-unilateral-solved':'candidate-solved'):'blocked',...(unilateral?{unilateralContactSource:contactSource}:{}),prepared,unmapped,gaps,partialScopeSource,frameIssues:frame?.issues??[],staticRequest,result,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
export function preparedBimBuildingGapCSV(r){return csv([['projectSHA256','sourceRevision','category','objectId','status','message'],...r.unmapped.map(v=>[r.projectSHA256,r.sourceRevision,v.category,v.objectId,'unmapped',v.source]),...r.gaps.map(v=>[r.projectSHA256,r.sourceRevision,v.category,v.objectId,'blocked',v.message])]);}
