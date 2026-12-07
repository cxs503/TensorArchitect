/** Scaled symmetric positive definite solve, used only for bounded analysis systems. */
import {deriveStairGeometry} from './building-stairs.js';
export function solvePositiveDefinite(matrix,rhs,{pivotTolerance=1e-12}={}){
  const n=rhs.length;if(!n)return [];
  if(matrix.length!==n||matrix.some(r=>r.length!==n)||rhs.some(v=>!Number.isFinite(v)))throw new RangeError('线性系统尺寸或数值无效');
  const scale=matrix.map((row,i)=>{const d=row[i];if(!Number.isFinite(d)||d<=0)throw new RangeError('分析矩阵存在零刚度或未约束自由度');return Math.sqrt(d);});
  const l=Array.from({length:n},()=>new Float64Array(n));
  for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
    if(!Number.isFinite(matrix[i][j]))throw new RangeError('分析矩阵含非有限数');
    let value=matrix[i][j]/scale[i]/scale[j];for(let k=0;k<j;k++)value-=l[i][k]*l[j][k];
    if(i===j){if(value<=pivotTolerance)throw new RangeError('分析矩阵奇异或病态：存在机构、浮动网络或约束不足');l[i][j]=Math.sqrt(value);}else l[i][j]=value/l[j][j];
  }
  const y=new Float64Array(n),x=new Float64Array(n);
  for(let i=0;i<n;i++){let v=rhs[i]/scale[i];for(let j=0;j<i;j++)v-=l[i][j]*y[j];y[i]=v/l[i][i];}
  for(let i=n-1;i>=0;i--){let v=y[i];for(let j=i+1;j<n;j++)v-=l[j][i]*x[j];x[i]=v/l[i][i];}
  return Array.from(x,(v,i)=>v/scale[i]);
}
export const maxAbs=values=>values.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
export function stableEngineeringHash(value){const text=JSON.stringify(value);let h=0xcbf29ce484222325n;for(const c of text)h=BigInt.asUintN(64,(h^BigInt(c.codePointAt(0)))*0x100000001b3n);return 'fnv1a64:'+h.toString(16).padStart(16,'0');}
/** Change detector for the referenced physical inputs, not a cryptographic authenticity signature. */
export function engineeringGeometryFingerprint(project,objectIds){
  const stairs=deriveStairGeometry(project),derived=[...project.levels.filter(l=>!project.bim?.suppressedDerivedIds?.includes('slab-'+l.id)).map(l=>({id:'slab-'+l.id,levelId:l.id,category:'slab',openings:stairs.openings.filter(o=>o.slabId==='slab-'+l.id)})),...stairs.stairs.flatMap(s=>[{...s,levelId:s.fromLevelId},...s.flights,...s.landings])];
  const objects=[...['spaces','walls','openings'].flatMap(k=>project[k]??[]),...(project.bim?.elements??[]),...['walls','openings','rooms','slabs'].flatMap(k=>project.bim?.authoring?.[k]??[]),...derived],lookup=new Map(objects.map(o=>[o.id,o]));
  const rows=[...new Set(objectIds.filter(Boolean))].sort().map(id=>{
    const object=lookup.get(id);if(!object)return {id,missing:true};
    const host=object.wallId?lookup.get(object.wallId):null,level=project.levels?.find(l=>l.id===(object.levelId??host?.levelId)),building=project.buildings?.find(b=>b.id===level?.buildingId),assignment=project.bim?.assignments?.find(a=>a.objectId===id),type=project.bim?.types?.find(t=>t.id===(assignment?.typeId??object.typeId)),material=project.bim?.materials?.find(m=>m.id===(assignment?.materialId??object.materialId??type?.materialId));
    const physical=o=>o?o.geometry?{id:o.id,category:o.category,levelId:o.levelId,geometry:o.geometry,typeId:o.typeId??null,materialId:o.materialId??null,phase:o.phase??'new'}:o.startNodeId?{...o,endpointCoordinates:[o.startNodeId,o.endNodeId].map(id=>{const n=project.bim?.authoring?.nodes?.find(v=>v.id===id);return n?[n.x,n.y]:null;})}:o:null;
    return {id,object:physical(object),host:physical(host),level:level?{id:level.id,buildingId:level.buildingId,elevation:level.elevation,height:level.height,slabThickness:level.slabThickness}:null,building:building?{id:building.id,x:building.x,y:building.y,width:building.width,depth:building.depth}:null,type:type?{id:type.id,materialId:type.materialId,properties:type.properties,parameters:type.parameters??null,construction:type.construction??null}:null,material:material?{id:material.id,density:material.density}:null,assignment:assignment?{typeId:assignment.typeId,materialId:assignment.materialId,properties:assignment.properties,phase:assignment.phase}:null};
  });return stableEngineeringHash(rows);
}
export function engineeringModelAssociation(project,model,kind){
  const objectIds=[...new Set((kind==='mep'?model.edges:model.members).map(e=>e.objectId).filter(Boolean))],currentHash=objectIds.length?engineeringGeometryFingerprint(project,objectIds):null;
  const currentAnalysisHash=engineeringAnalyticalGeometryFingerprint(model,kind),status=!objectIds.length?'independent-analysis':!model.sourceGeometryHash?'unverified-association':model.sourceGeometryHash!==currentHash?'stale':!model.sourceAnalysisHash?'unverified-association':model.sourceAnalysisHash!==currentAnalysisHash?'analytical-overrides':'current';
  return {status,objectIds,sourceRevision:model.sourceRevision,currentRevision:project.revision,sourceGeometryHash:model.sourceGeometryHash??null,currentGeometryHash:currentHash,sourceAnalysisHash:model.sourceAnalysisHash??null,currentAnalysisHash};
}
export function engineeringAnalyticalGeometryFingerprint(model,kind){
  const sort=rows=>rows.sort((a,b)=>a.id.localeCompare(b.id));
  return stableEngineeringHash(kind==='mep'?{nodes:sort(model.nodes.map(n=>({id:n.id,position:n.position,sourceObjectIds:n.sourceObjectIds??[]}))),edges:sort(model.edges.map(e=>({id:e.id,from:e.from,to:e.to,objectId:e.objectId??null,length:e.length,shape:e.shape,diameter:e.diameter??null,width:e.width??null,height:e.height??null})))}:{plane:model.plane,nodes:sort(model.nodes.map(n=>({id:n.id,x:n.x,y:n.y}))),members:sort(model.members.map(m=>({id:m.id,from:m.from,to:m.to,objectId:m.objectId??null,sectionId:m.sectionId}))),sections:sort(model.sections.map(s=>({id:s.id,A:s.A,I:s.I,depth:s.depth??null})))});
}
