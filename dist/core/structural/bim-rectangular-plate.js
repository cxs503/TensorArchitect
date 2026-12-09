/** Explicit object-to-analysis adapter. This is not approval of the source geometry or project conditions. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,id,text,hashJSON,clone} from '../production-data.js';
import {solveRectangularMindlinPlate} from './rectangular-mindlin-plate.js';

const fail=message=>{throw new RangeError(message);};
const near=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(1e-12,Math.abs(a),Math.abs(b));
const diff=(a,b)=>a.map((v,i)=>v-b[i]);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const norm=a=>Math.hypot(...a);

/** Geometry-only inspection of an object from listBimObjects(normalizedProject).
 * Shared by the read-only preview and the actual solver adapter. No loads or
 * materials are inferred, and the solver still checks model identity and source.
 */
export function inspectRectangularPlateObject(project,object){
  if(!object||!['slab','foundation'].includes(object.category)||object.phase==='demolished'||!['bim','authoring'].includes(object.source))
    fail('仅支持显式建模且未拆除的楼板或基础；不接受派生板、其他类别或参考占位');
  const type=project.bim.types.find(t=>t.id===object.typeId);
  if(type?.construction?.layers?.length||object.materialLayers?.length)fail('多层构造总厚度不可直接当均质结构板厚');
  const g=object.geometry,level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
  let corner,u,v,a,b,t,z;
  if(g?.kind==='box'){
    const r=g.rotation*Math.PI/180;corner=[g.x,g.y];u=[Math.cos(r),Math.sin(r)];v=[-u[1],u[0]];a=g.width;b=g.depth;t=g.height;z=g.z;
  }else if(g?.kind==='extrusion'){
    if(g.holes.length||g.profile.length!==4)fail('板必须为无洞四角矩形；不得用外包矩形填充洞口或异形板');
    let [p0,p1,p2,p3]=g.profile;
    const cross=(x,y)=>x[0]*y[1]-x[1]*y[0];
    if(cross(diff(p1,p0),diff(p3,p0))<0)[p1,p3]=[p3,p1];
    const e=diff(p1,p0),f=diff(p3,p0);a=norm(e);b=norm(f);
    if(!(a>0&&b>0)||Math.abs(dot(e,f))>1e-8*a*b||norm(diff(diff(p2,p1),f))>1e-8*Math.min(a,b)||norm(diff(diff(p2,p3),e))>1e-8*Math.min(a,b))fail('板四角不是实际矩形');
    corner=p0;u=e.map(x=>x/a);v=f.map(x=>x/b);t=g.height;z=g.z;
  }else fail('不支持此板几何；只接受显式长方体或无洞矩形拉伸');
  if(!near(object.quantities.netVolume,a*b*t)||!near(object.quantities.area,a*b))fail('实体几何和分析板量不一致');
  return {g,level,building,corner,u,v,a,b,t,z};
}

export async function createBimRectangularPlateModel(raw){
  checkJSON(raw);
  plain(raw,['project','objectId','expectedProjectSHA256','geometrySource','material','mesh','loading','foundation','edgeRestraints'],'BIM板分析输入');
  const project=normalizeBuildingProject(raw.project),objectId=id(raw.objectId,'板对象ID');
  const projectSHA256=await hashJSON(project);
  if(raw.expectedProjectSHA256!==projectSHA256)fail('当前BIM内容SHA-256不匹配；必须明确复核并重新绑定');
  const geometrySource=text(raw.geometrySource,'几何及结构用途依据',3000);
  const object=listBimObjects(project).find(o=>o.id===objectId);
  const {g,level,building,corner,u,v,a,b,t,z}=inspectRectangularPlateObject(project,object);
  plain(raw.material,['EPa','nu','shearCorrection','source','shearCorrectionSource'],'显式均质材料');
  plain(raw.mesh,['subdivisionsX','subdivisionsY'],'板网格');
  plain(raw.loading,['pressurePa','source'],'显式总均布压力');
  plain(raw.foundation,['modulusNPerM3','source'],'显式地基条件');
  const model={format:'tensorarchitect-rectangular-mindlin-plate',schemaVersion:1,lengthM:a,widthM:b,thicknessM:t,
    EPa:raw.material.EPa,nu:raw.material.nu,shearCorrection:raw.material.shearCorrection,subdivisionsX:raw.mesh.subdivisionsX,subdivisionsY:raw.mesh.subdivisionsY,
    pressurePa:raw.loading.pressurePa,foundationModulusNPerM3:raw.foundation.modulusNPerM3,edgeRestraints:clone(raw.edgeRestraints),
    sources:{geometry:geometrySource+'; object='+objectId+'; projectSHA256='+projectSHA256,material:text(raw.material.source,'材料依据',4000),pressure:text(raw.loading.source,'荷载依据',4000),foundation:text(raw.foundation.source,'地基依据',4000),shearCorrection:text(raw.material.shearCorrectionSource,'剪切修正依据',4000)}};
  const origin=[building.x+corner[0],building.y+corner[1],level.elevation+z+t/2];
  return {model,association:{kind:'explicit-rectangular-solid-mid-surface',objectId,objectCategory:object.category,sourceProjectKey:buildingProjectKey(project),sourceRevision:project.revision,projectSHA256,objectSHA256:await hashJSON({id:objectId,category:object.category,geometry:g,phase:object.phase,level,building}),geometrySource,
    frame:{origin,u:[...u,0],v:[...v,0],positivePressureDirection:[0,0,-1]},areaM2:a*b,volumeM3:a*b*t,
    geometrySourceVerified:false,engineeringConditionsVerified:false,completeStructureDesign:false}};
}

export async function runBimRectangularPlateAnalysis(raw){
  const {model,association}=await createBimRectangularPlateModel(raw),analysis=solveRectangularMindlinPlate(model),{origin,u,v}=association.frame;
  const nodes=analysis.nodes.map(n=>({id:n.id,objectId:association.objectId,position:origin.map((o,i)=>o+u[i]*n.xM+v[i]*n.yM),deflectedPosition:origin.map((o,i)=>o+u[i]*n.xM+v[i]*n.yM-(i===2?n.deflectionM:0))}));
  return {format:'tensorarchitect-bim-rectangular-plate-analysis',schemaVersion:1,status:'calculated',model,modelSHA256:await hashJSON(model),association:{...association,nodes,elements:analysis.elements.map(e=>({id:e.id,objectId:association.objectId,nodeIds:e.nodeIds}))},analysis,
    engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
    limitations:[...analysis.limitations,'A selected geometric solid and supplied evidence text do not establish structural use, material, load, support or geotechnical approval. No adjacent structure interaction or original CAD verification.']};
}
