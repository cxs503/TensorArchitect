/** Material-only takeoff for uniform layers on reviewed rectangular room finishes.
 * SI metres and cubic metres. Layers ordered from finish face into substrate.
 * No area-price addition, inferred build-up, installed model or code approval. */
import {checkJSON,hashJSON,plain,rows,finite,id,text,unique} from '../production-data.js';
import {measureRoomHorizontalFinishes,measureAuthoredPolygonHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
const SIDES=['floor','ceiling'], EPS=1e-9;
function rate(raw){
  if(raw===null)return null;
  plain(raw,['valuePerM3','source','region','date'],'material rate');
  const date=text(raw.date,'price date');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new RangeError('invalid price date');
  return {valuePerM3:finite(raw.valuePerM3,'material price per m3',0,1e9),source:text(raw.source,'price source'),region:text(raw.region,'price region'),date};
}
function surface(raw){
  plain(raw,['offsetM','elevationSource','exclusions','measurementSource','finishSource','layers'],'finish assembly');
  const {layers,...geometry}=raw;
  if(layers===null)return {geometry:{...geometry,rate:null},layers:null};
  const list=rows(layers,'explicit material layers',20).map(l=>{
    plain(l,['id','materialId','thicknessM','wasteFraction','source','rate'],'material layer');
    return {id:id(l.id,'layer ID'),materialId:id(l.materialId,'material ID'),thicknessM:finite(l.thicknessM,'layer thickness m',1e-6,2),wasteFraction:l.wasteFraction===null?null:finite(l.wasteFraction,'additional procurement fraction',0,1),source:text(l.source,'layer source'),rate:rate(l.rate)};
  });
  if(!list.length)throw new RangeError('at least one explicit layer per finish face required');
  unique(list.map(l=>l.id),'layer ID per face');
  return {geometry:{...geometry,rate:null},layers:list};
}
export function measureHorizontalFinishMaterialTakeoff(project,options){
  return measureMaterialTakeoff(project,options,false);
}
export function measureAuthoredPolygonHorizontalFinishMaterialTakeoff(project,options){
  return measureMaterialTakeoff(project,options,true);
}
async function measureMaterialTakeoff(project,options,polygon){
  checkJSON(project);checkJSON(options);project=structuredClone(project);options=structuredClone(options);
  plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'finish material options');
  const selections=rows(options.selections,'selected assemblies',100).map(s=>{
    plain(s,['spaceId','floor','ceiling','requiredClearHeightM','clearHeightSource'],'room assembly');
    return {...s,floor:surface(s.floor),ceiling:surface(s.ceiling)};
  });
  const measure=polygon?measureAuthoredPolygonHorizontalFinishes:measureRoomHorizontalFinishes;
  const measured=await measure(project,{...options,selections:selections.map(s=>({...s,floor:s.floor.geometry,ceiling:s.ceiling.geometry}))});
  const lines=[],assemblies=[],missingAssemblies=[];
  for(let i=0;i<measured.rooms.length;i++){
    const room=measured.rooms[i],spec=selections[i],level=project.levels.find(l=>l.id===room.levelId);
    for(const side of SIDES){
      const face=room[side],direction=side==='floor'?-1:1;
      let depth=0;
      const assembly={spaceId:room.spaceId,levelId:room.levelId,buildingId:room.buildingId,surface:side,netAreaM2:face.netAreaM2,faceElevationM:face.elevationM,measurementSource:face.measurementSource,finishSource:face.finishSource,layerIds:[]};
      if(spec[side].layers===null){
        missingAssemblies.push({spaceId:room.spaceId,levelId:room.levelId,surface:side});
        continue;
      }
      for(const layer of spec[side].layers){
        const near=face.offsetM+direction*depth;depth+=layer.thicknessM;const far=face.offsetM+direction*depth;
        const lo=Math.min(near,far),hi=Math.max(near,far);
        const limit=polygon?room.measurementReceipt.clearHeightLimitM:level.height;
        if(lo< -EPS||hi>limit+EPS)throw new RangeError('layer build-up outside supported level envelope: '+room.spaceId+' '+side);
        const installedVolumeM3=face.netAreaM2*layer.thicknessM,procurementVolumeM3=layer.wasteFraction===null?null:installedVolumeM3*(1+layer.wasteFraction);
        const amount=layer.rate===null||procurementVolumeM3===null?null:procurementVolumeM3*layer.rate.valuePerM3;
        lines.push({...layer,spaceId:room.spaceId,levelId:room.levelId,buildingId:room.buildingId,surface:side,areaM2:face.netAreaM2,unit:'m3',localZMinM:lo,localZMaxM:hi,worldZMinM:level.elevation+lo,worldZMaxM:level.elevation+hi,installedVolumeM3,procurementVolumeM3,amount});
        assembly.layerIds.push(layer.id);
      }
      assemblies.push({...assembly,totalThicknessM:depth});
    }
  }
  const unpriced=lines.filter(l=>l.amount===null).map(l=>({spaceId:l.spaceId,levelId:l.levelId,surface:l.surface,layerId:l.id,materialId:l.materialId,unit:l.unit,procurementVolumeM3:l.procurementVolumeM3}));
  const knownSubtotal=lines.reduce((sum,l)=>sum+(l.amount??0),0);
  return {projectId:measured.projectId,projectRevision:measured.projectRevision,projectSHA256:measured.projectSHA256,optionsSHA256:await hashJSON(options),currency:measured.currency,units:'m',geometry:measured.rooms,assemblies,missingAssemblies,lines,unpriced,knownSubtotal,selectedMaterialTotal:unpriced.length||missingAssemblies.length?null:knownSubtotal,wholeProjectBudget:null,unselectedBaseSpaces:polygon?project.spaces.map(s=>s.id):measured.unselectedBaseSpaces,...(polygon?{geometryMode:'authored-polygon'}:{}),engineeringApproved:false,readyForConstruction:false,scope:'Material-only uniform layers sharing each selected finish face net footprint and exclusions. Thickness extends inward from the finished face: downward for floor, upward for ceiling. No labour, packaging rounding, area price, tax, structural slab/soffit or installed-material intersection verification. Not a complete finish assembly approval or bill of quantities.'};
}
