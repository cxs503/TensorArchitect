/** A supplied conforming Q4 mesh must reproduce the selected native BIM solid,
 * including every oriented outer/hole edge. No material or support inference. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,id,text,hashJSON,clone} from '../production-data.js';
import {assembleMeshMindlinPlate,solveMeshMindlinPlate} from './mesh-mindlin-plate.js';

const fail=m=>{throw new RangeError(m)}, sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1],cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const area=r=>r.reduce((s,p,i)=>s+cross(p,r[(i+1)%r.length]),0)/2;
// Absolute 10 nm geometric match; scale-aware area and volume comparison.
const EPS=1e-8, close=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(1e-8,Math.abs(a),Math.abs(b));
function verifyBoundary(analysis,rings){
 const nodes=new Map(analysis.nodes.map(n=>[n.id,[n.xM,n.yM]])),edges=new Map();
 for(const e of analysis.elements)for(let i=0;i<4;i++){
  const a=e.nodeIds[i],b=e.nodeIds[(i+1)%4],key=JSON.stringify([a,b].sort());
  if(edges.has(key)){const old=edges.get(key);if(old.count!==1||old.a!==b||old.b!==a)fail('非共形网格边');old.count++;}else edges.set(key,{a,b,count:1});
 }
 const source=rings.flatMap((ring,ringIndex)=>ring.map((a,index)=>{const b=ring[(index+1)%ring.length],v=sub(b,a);return {ringIndex,index,a,v,len:Math.hypot(...v),intervals:[]};}));
 let count=0,maxDistanceM=0;
 for(const e of edges.values())if(e.count===1){
  count++;const p=nodes.get(e.a),q=nodes.get(e.b),hits=[];
  for(const s of source){const a=sub(p,s.a),b=sub(q,s.a),da=Math.abs(cross(a,s.v))/s.len,db=Math.abs(cross(b,s.v))/s.len,t0=dot(a,s.v)/s.len**2,t1=dot(b,s.v)/s.len**2;
   if(da<=EPS&&db<=EPS&&t0>=-EPS/s.len&&t1<=1+EPS/s.len&&(t1-t0)*s.len>EPS)hits.push({s,t0,t1,d:Math.max(da,db)});}
  if(hits.length!==1)fail('网格边界未唯一匹配原实体有向外边或洞口边');
  const {s,t0,t1,d}=hits[0];s.intervals.push([t0,t1]);maxDistanceM=Math.max(maxDistanceM,d);
 }
 for(const s of source){let cursor=0;for(const [a,b] of s.intervals.sort((x,y)=>x[0]-y[0])){if(Math.abs(a-cursor)*s.len>EPS)fail('原实体边界网格覆盖缺口或重叠');cursor=b;}if(Math.abs(cursor-1)*s.len>EPS)fail('原实体边界未完整覆盖');}
 return {sourceBoundaryEdgeCount:source.length,meshBoundaryEdgeCount:count,openingCount:rings.length-1,maxBoundaryDistanceM:maxDistanceM,absoluteToleranceM:EPS};
}
async function prepareBimMeshPlate(raw){
 checkJSON(raw);plain(raw,['project','objectId','expectedProjectSHA256','geometrySource','model'],'BIM网格板分析输入');
 const project=normalizeBuildingProject(raw.project),objectId=id(raw.objectId,'板对象ID'),projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)fail('当前BIM内容SHA-256不匹配；必须明确复核并重新绑定');
 const object=listBimObjects(project).find(o=>o.id===objectId),geometrySource=text(raw.geometrySource,'几何及结构用途依据',3000);
 if(!object||!['slab','foundation'].includes(object.category)||object.phase==='demolished'||!['bim','authoring'].includes(object.source))fail('仅支持显式建模且未拆除的楼板或基础；不接受派生板');
 const type=project.bim.types.find(t=>t.id===object.typeId);if(type?.construction?.layers?.length||object.materialLayers?.length)fail('多层构造总厚度不可直接当均质结构板厚');
 const g=object.geometry,level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
 if(g?.kind!=='extrusion')fail('此工具仅支持显式直线轮廓拉伸板；矩形长方体使用既有板工具');
 const corner=g.profile[0],rings=[g.profile,...g.holes].map(r=>r.map(p=>sub(p,corner))),netArea=rings.reduce((s,r)=>s+area(r),0);
 if(!(netArea>0)||!close(object.quantities.area,netArea)||!close(object.quantities.netVolume,netArea*g.height))fail('实体几何和板量不一致');
 const model=clone(raw.model);if(!model||!close(model.thicknessM,g.height)||typeof model.thicknessM!=='number')fail('网格板厚与当前BIM实体不一致');
 const origin=[building.x+corner[0],building.y+corner[1],level.elevation+g.z+g.height/2];
 const association={kind:'explicit-extruded-solid-conforming-mesh-mid-surface',objectId,objectCategory:object.category,sourceProjectKey:buildingProjectKey(project),sourceRevision:project.revision,projectSHA256,objectSHA256:await hashJSON({id:objectId,category:object.category,geometry:g,phase:object.phase,level,building}),geometrySource,frame:{origin,u:[1,0,0],v:[0,1,0],positivePressureDirection:[0,0,-1]},areaM2:netArea,volumeM3:netArea*g.height,geometrySourceVerified:false,engineeringConditionsVerified:false,completeStructureDesign:false};
 return {model,association,rings};
}
function verifyMesh(analysis,netArea,rings){
 if(!close(analysis.parameters.areaM2,netArea))fail('网格净面积与含洞实体不一致');
 return verifyBoundary(analysis,rings);
}
/** Verify geometry without solving an isolated (possibly unsupported) plate.
 * With explicit world elevation, check the midplane and translate world XY to
 * the existing local boundary convention. The original mesh is never changed. */
export async function inspectBimMeshPlateGeometry(raw,{worldElevationM}={}){
 const {model,association,rings}=await prepareBimMeshPlate(raw),origin=association.frame.origin;
 if(worldElevationM!==undefined){
  if(typeof worldElevationM!=='number'||!Number.isFinite(worldElevationM)||Math.abs(worldElevationM-origin[2])>EPS)fail('分析板标高与当前BIM中面不一致');
  // Validate the supplied model before coordinate arithmetic (no coercion).
  assembleMeshMindlinPlate(model);
  for(const n of model.nodes){n.xM-=origin[0];n.yM-=origin[1];}
 }
 const a=assembleMeshMindlinPlate(model),mesh={parameters:{areaM2:a.area},nodes:a.nodes,elements:a.elements.map(e=>({id:e.id,nodeIds:e.ids.map(i=>a.nodes[i].id)}))};
 return {...association,boundary:verifyMesh(mesh,association.areaM2,rings),nodes:mesh.nodes.map(n=>({id:n.id,objectId:association.objectId,position:[origin[0]+n.xM,origin[1]+n.yM,origin[2]]})),elements:mesh.elements.map(e=>({...e,objectId:association.objectId})),geometryMatched:true,modelSHA256:await hashJSON(raw.model)};
}
export async function runBimMeshPlateAnalysis(raw){
 const {model,association,rings}=await prepareBimMeshPlate(raw),origin=association.frame.origin,objectId=association.objectId;
 const analysis=solveMeshMindlinPlate(model);
 association.boundary=verifyMesh(analysis,association.areaM2,rings);
 association.nodes=analysis.nodes.map(n=>({id:n.id,objectId,position:[origin[0]+n.xM,origin[1]+n.yM,origin[2]],deflectedPosition:[origin[0]+n.xM,origin[1]+n.yM,origin[2]-n.deflectionM]}));
 association.elements=analysis.elements.map(e=>({id:e.id,objectId,nodeIds:e.nodeIds}));
 return {model,analysis,association,modelSHA256:await hashJSON(model),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
