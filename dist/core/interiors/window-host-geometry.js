/** Resolve untyped fixed-host apertures through the existing BIM geometry contract.
 * Preserve raw anchors in the source project; effective offset is a start distance in m.
 * Typed/demolished apertures remain outside this finish-revision adapter's scope.
 */
import {authoringOpeningDimensions,authoringWallDimensions} from '../bim-authoring.js';
export function resolvedUntypedHostOpenings(project,wall){
  const b=project.bim,hosted=b.authoring.openings.filter(o=>o.wallId===wall.id);
  const assignments=b.assignments??[];
  const context=b.types===undefined?{...project,bim:{...b,types:[]}}:project;
  return hosted.map(o=>{
    if(!['start','end','ratio'].includes(o.anchor)||o.typeId||o.phase==='demolished'||assignments.some(a=>a.objectId===o.id&&(a.typeId||a.phase==='demolished'))||
      ![o.offset,o.width,o.height,o.sill].every(Number.isFinite)||o.offset<0||(o.anchor==='ratio'&&o.offset>1)||o.width<=0||o.height<=0||o.sill<0)
      throw new RangeError('Window host: invalid or unsupported aperture '+o.id);
    const d=authoringOpeningDimensions(o,wall,context);
    return {...o,offset:d.offset,width:d.width,height:d.height,sill:d.sill};
  });
}

/** Same layer order as the BIM drawing producer (negative to positive normal).
 * A declared type must resolve to explicit construction and material records.
 * No layer, installation detail or material price is inferred. */
export function resolvedFinishHostWall(project,wall){
  const b=project.bim,assignments=(b.assignments??[]).filter(a=>a.objectId===wall.id);
  const need=(ok)=>{if(!ok)throw new RangeError('Window host: invalid or unsupported typed or demolished host');};
  if(wall.heightMode!=='fixed')throw new RangeError('Window host: fixed wall required');
  need(wall.phase!=='demolished'&&assignments.length<=1&&assignments[0]?.phase!=='demolished');
  const typeId=assignments[0]?.typeId??wall.typeId;
  if(!typeId)return {...wall,constructionLayers:[]};
  const types=(b.types??[]).filter(t=>t.id===typeId),type=types[0],layers=type?.construction?.layers;
  need(types.length===1&&type.category==='wall'&&Array.isArray(layers)&&layers.length>0&&layers.length<=24);
  for(const l of layers)need(l&&typeof l.name==='string'&&l.name.trim()&&typeof l.materialId==='string'&&l.materialId.trim()&&
    (b.materials??[]).filter(m=>m.id===l.materialId).length===1&&Number.isFinite(l.thickness)&&l.thickness>=.001&&l.thickness<=1.5&&
    ['structure','substrate','insulation','finish','membrane'].includes(l.function));
  const d=authoringWallDimensions(wall,project);
  need(Number.isFinite(d.thickness)&&d.thickness>=.05&&d.thickness<=1.5);
  let v=-d.thickness/2;
  const constructionLayers=layers.map((l,index)=>{const v0M=v;v+=l.thickness;return {typeId,index,name:l.name,materialId:l.materialId,function:l.function,thickness:l.thickness,v0M,v1M:v};});
  return {...wall,thickness:d.thickness,height:d.height,constructionLayers};
}

/** Explicit selected-host inputs consumed by the synchronous sheet writer.
 * The archive binds the full model digest; this also prevents mixing local
 * geometry and prior quantities when a caller reuses a numeric revision. */
export function finishHostSheetSource(wall,hosted,n0,n1,level,building){
  return {wallId:wall.id,levelId:level.id,buildingId:building.id,
    buildingXYM:[building.x,building.y],levelElevationM:level.elevation,
    startNode:{id:n0.id,xyM:[n0.x,n0.y]},endNode:{id:n1.id,xyM:[n1.x,n1.y]},
    heightM:wall.height,thicknessM:wall.thickness,
    openings:hosted.map(o=>({id:o.id,kind:o.kind,offsetM:o.offset,widthM:o.width,heightM:o.height,sillM:o.sill}))};
}
