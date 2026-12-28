import {checkJSON,csv,hashJSON,json,sha256,validateFileNames} from '../production-data.js';
import {createProductionSheets,productionSheetFiles} from '../production-drawings.js';
import {runCoordinatedPolygonFinishProduction} from './polygon-shared-finish.js';
import {createDesignArchive} from "../bim-exchange.js";
import {readStageDeliveryMembers,readStageDeliveryJSON,STAGE_ARCHIVE_MAX_BYTES} from "../project-intake-archive.js";

/** Recalculate a selected-room batch before issuing version-bound draft files. */
export async function deliverCoordinatedPolygonFinishes(input){
  checkJSON(input);input=structuredClone(input);
  const inputSHA256=await hashJSON(input),batch=await runCoordinatedPolygonFinishProduction(input);
  const association={projectId:batch.projectId,projectRevision:batch.projectRevision,projectSHA256:batch.projectSHA256,inputSHA256,currency:batch.currency};
  const files=[],sheets=[];
  const add=(name,mime,content)=>files.push({name,mime,content});
  const levelByRoom=new Map(batch.levels.flatMap(l=>l.selectedRoomIds.map(id=>[id,l])));
  for(const {spaceId,result} of batch.rooms){
    const level=levelByRoom.get(spaceId);
    if(!level)throw new RangeError('missing selected room level');
    const taskId='finish-'+await hashJSON([level.buildingId,level.levelId,spaceId]);
    const drawings=createProductionSheets(result,{projectName:input.project.name,discipline:'interiors',taskId,revision:batch.projectRevision,inputSHA256});
    for(const s of drawings)sheets.push({sheetId:s.id,title:s.title,spaceId,levelId:level.levelId,buildingId:level.buildingId,sourceReferences:s.sourceReferences,scaleLabel:s.scaleLabel,dxf:'drawings/'+s.id+'.dxf',svg:'drawings/'+s.id+'.svg'});
    files.push(...productionSheetFiles(drawings));
    for(const t of result.tables){
      const key=t.columns.map(c=>c.key);
      add('tables/'+taskId+'-'+t.id+'.csv','text/csv',csv([key,...t.rows.map(r=>key.map(k=>r[k]??null))]));
    }
  }
  const columns=['buildingId','levelId','selectedRoomIds','unselectedRoomIds','knownSubtotal','selectedTotal','currency'];
  add('level-budget.csv','text/csv',csv([columns,...batch.levels.map(l=>[l.buildingId,l.levelId,JSON.stringify(l.selectedRoomIds),JSON.stringify(l.unselectedRoomIds),l.knownSubtotal,l.selectedTotal,batch.currency])]));
  add('room-budget.csv','text/csv',csv([['buildingId','levelId','spaceId','knownSubtotal','total','currency'],...batch.budgets.map(b=>[levelByRoom.get(b.spaceId).buildingId,levelByRoom.get(b.spaceId).levelId,b.spaceId,b.knownSubtotal,b.total,batch.currency])]));
  add('production-result.json','application/json',json(batch));
  validateFileNames(files);
  const manifest={association,scope:batch.scope,levels:batch.levels,knownSubtotal:batch.knownSubtotal,selectedTotal:batch.total,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,sheets,files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sha256:await sha256(f.content)})))};
  add('manifest.json','application/json',json(manifest));
  return {manifest,files:validateFileNames(files)};
}


/** Issue an actual portable draft ZIP; retain the digest independently of the archive. */
export async function archiveCoordinatedPolygonFinishes(input){
  const {manifest,files}=await deliverCoordinatedPolygonFinishes(input);
  const bytes=createDesignArchive(files);
  return {bytes,archiveSHA256:await sha256(bytes),association:manifest.association,manifest};
}

/** Read-only receipt for a trusted issued digest and expected current input association. */
export async function receiveCoordinatedPolygonFinishArchive(bytes,{expectedArchiveSHA256,expectedAssociation}){
  if(!(bytes instanceof Uint8Array)||bytes.length>STAGE_ARCHIVE_MAX_BYTES||bytes.length<22)throw new RangeError('invalid finish archive size');
  bytes=bytes.slice();checkJSON(expectedAssociation);expectedAssociation=structuredClone(expectedAssociation);
  const archiveSHA256=await sha256(bytes);
  if(!/^[a-f0-9]{64}$/.test(expectedArchiveSHA256)||archiveSHA256!==expectedArchiveSHA256)throw new RangeError('finish archive digest mismatch');
  const members=await readStageDeliveryMembers(bytes);
  const manifest=readStageDeliveryJSON(members.get('manifest.json'),'manifest.json');
  if(await hashJSON(manifest.association)!==await hashJSON(expectedAssociation))throw new RangeError('finish archive association mismatch');
  if(manifest.engineeringApproved!==false||manifest.readyForConstruction!==false||manifest.wholeProjectBudget!==null)throw new RangeError('finish archive must remain selected draft');
  if(!Array.isArray(manifest.files)||manifest.files.length+1!==members.size)throw new RangeError('finish archive member count mismatch');
  validateFileNames([...manifest.files,{name:'manifest.json'}]);
  for(const f of manifest.files){
    if(!members.has(f.name)||!(/^[a-f0-9]{64}$/.test(f.sha256))||await sha256(members.get(f.name))!==f.sha256)throw new RangeError('finish archive member digest mismatch: '+f.name);
  }
  return {archiveSHA256,manifest,verifiedFileCount:members.size,engineeringApproved:false,readyForConstruction:false};
}
