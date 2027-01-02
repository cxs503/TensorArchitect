/** WP-012: preview a selected terminal as a native BIM occurrence, not installation approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {applyBimCommands} from '../bim-model.js';
import {checkJSON,clone,plain,id,text,finite,hashJSON} from '../production-data.js';
import {buildRoomOpeningDelivery,verifyRoomOpeningDelivery} from './room-opening-delivery.js';

export async function previewRoomTerminalTypeChange(raw,receipt,mapping){
 checkJSON(raw);checkJSON(receipt);checkJSON(mapping);
 raw=clone(raw);receipt=clone(receipt);mapping=clone(mapping);
 plain(mapping,['confirmed','source','spaceId','objectId','candidateId','candidateSHA256','typeId','typeSHA256','dimensionsM','nextSourceRevision'],'terminal type mapping');
 if(mapping.confirmed!==true)throw new RangeError('unconfirmed terminal type mapping');
 const source=text(mapping.source,'mapping source'),spaceId=id(mapping.spaceId),objectId=id(mapping.objectId),typeId=id(mapping.typeId);
 const nextSourceRevision=text(mapping.nextSourceRevision,'next source revision',500);
 if(nextSourceRevision===raw.sourceRevision)throw new RangeError('new source revision required');
 const before=await verifyRoomOpeningDelivery(raw,receipt),p=normalizeBuildingProject(raw.project);
 const row=before.rooms.find(r=>r.spaceId===spaceId),terminal=row?.thermalTerminal,selection=terminal?.capacitySelection;
 const inputRoom=raw.rooms.find(r=>r.spaceId===spaceId),candidate=inputRoom?.thermalTerminal?.capacityCandidates?.find(c=>c.id===mapping.candidateId);
 if(terminal?.status!=='candidate-room-duty'||terminal.placement?.objectId!==objectId||selection?.selectedId!==mapping.candidateId||!candidate||await hashJSON(candidate)!==mapping.candidateSHA256)throw new RangeError('stale or foreign selected candidate');
 const type=p.bim.types.find(t=>t.id===typeId),element=p.bim.elements.find(e=>e.id===objectId);
 if(!type||type.category!=='equipment'||await hashJSON(type)!==mapping.typeSHA256)throw new RangeError('stale or invalid target equipment type');
 if(!element||element.category!=='equipment'||element.geometry.kind!=='box'||element.phase!=='new'||element.materialId!=null||element.properties?.length)throw new RangeError('unsupported equipment occurrence');
 const dims=plain(mapping.dimensionsM,['width','depth','height'],'equipment box dimensions');
 const geometry={...element.geometry,width:finite(dims.width,'width m',.001,100),depth:finite(dims.depth,'depth m',.001,100),height:finite(dims.height,'height m',.001,100)};
 const project=applyBimCommands(p,[{op:'update',collection:'elements',id:objectId,changes:{typeId,geometry}}],{expectedRevision:p.revision});
 // Retain asserted opening fields: BIM normalization must not turn missing source coordinates into evidence.
 project.bim.authoring.openings=clone(raw.project.bim.authoring.openings);
 const next={...raw,project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),sourceRevision:nextSourceRevision};
 // Prior mounting, clearance and penetration evidence belongs to the previous occurrence geometry.
 delete inputRoom.thermalTerminal.coordination;
 const result=await buildRoomOpeningDelivery(next),updated=result.rooms.find(r=>r.spaceId===spaceId)?.thermalTerminal;
 if(updated?.status!=='candidate-room-duty'||updated.placement?.objectId!==objectId||updated.capacitySelection?.selectedId!==mapping.candidateId)throw new RangeError('replacement fails current room placement or duty');
 return {schema:'tensorarchitect.room-terminal-type-change/1',source,spaceId,objectId,candidateId:mapping.candidateId,candidateSHA256:mapping.candidateSHA256,previousProjectSHA256:before.association.projectSHA256,previousTypeId:element.typeId??null,currentTypePin:{typeId,typeSHA256:mapping.typeSHA256},input:next,result,coordinationNeedsRenewal:true,engineeringApproved:false,readyForConstruction:false};
}
