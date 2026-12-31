/** Replay reviewed source bytes into native BIM, then measure only explicitly admitted room pairs.
 * Pure candidate delivery: no production storage, approval, or inferred coverage. */
import {deliverReviewedFloors} from '../source-adapters/reviewed-floor-delivery.js';
import {measureAuthoredIndependentRoomPairs} from './authored-multilevel-finish.js';
import {checkJSON,hashJSON,sha256,validateFileNames,csv} from '../production-data.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
const json=x=>JSON.stringify(x,null,2)+'\n';
import {buildFinishDrawingLinks,verifyFinishDrawingFileSet} from './finish-drawing-links.js';
import {buildFinishHorizontalDrawings,verifyFinishHorizontalFileSet} from './finish-horizontal-drawings.js';
import {buildFinishWallElevations,buildFinishRevealDevelopments} from './finish-wall-elevations.js';
import {buildFinishMaterialSchedule,buildFinishRevealMaterialSections,buildFinishWallMaterialSections} from './finish-material-schedule.js';
export async function deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText=null){
  checkJSON(options); options=structuredClone(options);
  need(Array.isArray(inputs)&&inputs.every(i=>i?.sourceBytes instanceof Uint8Array&&typeof i.reportText==='string'),'Exact source bytes and report text required');
  const frozen=inputs.map(i=>({sourceBytes:new Uint8Array(i.sourceBytes),reportText:i.reportText}));
  const delivered=await deliverReviewedFloors(projectText,admissionText,admissionSHA256,frozen,previousMapText);
  const {model,manifest}=delivered, digest=await hashJSON(model);
  need(options.expectedProjectSHA256===digest&&options.expectedRevision===model.revision,'Stale replayed model');
  const mapped=new Map(manifest.mapping.map(m=>[m.objectId,m]));
  const get=(id,category,level)=>{const m=mapped.get(id);need(m&&m.category===category&&(!level||m.levelId===level),'Object is outside admitted scope: '+id);return m;};
  need(Array.isArray(options.pairs),'Explicit selected room pairs required');
  // Only two explicitly selected opposite faces from distinct pairs may use
  // the existing cross-pair reveal coordination. Never infer the second claim.
  const claims=new Map();
  for(const pair of options.pairs){
    need(Array.isArray(pair.rooms),'Explicit selected rooms required');
    for(const room of pair.rooms){
      need(Array.isArray(room.selections),'Explicit wall selections required');
      for(const selection of room.selections){
        const list=claims.get(selection.wallId)??[];
        list.push({roomId:room.spaceId,pairId:pair.openingId,side:selection.side});
        claims.set(selection.wallId,list);
      }
    }
  }
  const hasExactRoomBindings=(record,selected)=>record.reviewBindings?.length===2&&
    selected.every(c=>record.reviewBindings.filter(b=>b.roomId===c.roomId&&b.levelId===record.levelId).length===1);
  const hostOpening=new Map();
  const hostKey=(roomId,wallId)=>JSON.stringify([roomId,wallId]);
  for(const pair of options.pairs){
    const door=get(pair.openingId,'door');
    for(const room of pair.rooms){
      get(room.spaceId,'space',door.levelId);
      need(door.reviewBindings?.some(b=>b.roomId===room.spaceId),'Door not explicitly reviewed from selected room');
      for(const selection of room.selections){
        const w=get(selection.wallId,'wall',door.levelId);
        need(w.reviewBindings?.some(b=>b.roomId===room.spaceId),'Wall not explicitly reviewed from selected room');
        const hosted=model.bim.authoring.openings.filter(o=>o.wallId===w.objectId);
        const kind=model.bim.authoring.walls.find(v=>v.id===w.objectId)?.kind;
        const exteriorHost=kind==='external'&&w.reviewBindings.length===1;
        const selected=claims.get(w.objectId);
        const crossHost=kind==='internal'&&selected.length===2&&selected[0].roomId!==selected[1].roomId&&
          selected[0].pairId!==selected[1].pairId&&selected.every(c=>['left','right'].includes(c.side))&&
          selected[0].side!==selected[1].side&&hasExactRoomBindings(w,selected);
        // Preserve the single pair shared-door limit. The existing geometric
        // meter independently gates complete opposite-face and reveal coverage.
        need(hosted.length<=100&&(hosted.length<=1||crossHost||(exteriorHost&&hosted.every(o=>o.kind==='window'))),'Additional opening requires a separately reviewed measurement scope');
        const admittedOpenings=[];
        for(const o of hosted){
          const admitted=get(o.id,o.kind,door.levelId);
          const exterior=o.kind==='window'&&exteriorHost&&admitted.reviewBindings?.length===1;
          const crossOpening=crossHost&&hasExactRoomBindings(admitted,selected);
          need((o.id===pair.openingId||exterior||crossOpening)&&admitted.hostId===w.objectId&&admitted.reviewBindings?.some(b=>b.roomId===room.spaceId),'Additional opening requires a separately reviewed measurement scope');
          admittedOpenings.push(admitted);
        }
        hostOpening.set(hostKey(room.spaceId,w.objectId),admittedOpenings);
        for(const reveal of selection.revealDetails??[]){need(admittedOpenings.some(o=>o.objectId===reveal.openingId),'Reveal lacks matching admitted host and room');}
      }
    }
  }
  const result=await measureAuthoredIndependentRoomPairs(model,options);
  need(result.projectSHA256===digest&&result.projectRevision===model.revision,'Finish result identity mismatch');
  const links=result.lines.map((line,index)=>{
    const room=get(line.spaceId,'space',line.levelId),wall=line.wallId?get(line.wallId,'wall',line.levelId):null;
    const openings=wall?hostOpening.get(hostKey(room.objectId,wall.objectId))??[]:[];
    if(line.role==='reveal'&&line.areaM2>0)need(openings.length,'Reveal quantity lacks matching host');
    // Aggregate wall-side quantities depend on every admitted opening;
    // per-opening deductions and reveal patches are in measurement details.
    const openingIds=openings.map(o=>o.objectId);
    return {index,spaceId:room.objectId,wallId:wall?.objectId??null,openingId:openingIds.length===1?openingIds[0]:null,...(openingIds.length>1?{openingIds}:{}),levelId:line.levelId,role:line.role,sourceObjectIds:[room,wall,...openings].filter(Boolean).map(m=>m.objectId)};
  });
  // Export the already measured substrate rows, not another geometry engine.
  // Wall-side pricing/measurement does not establish a material specification.
  const optionsByRoom=new Map(options.pairs.flatMap(p=>p.rooms.map(r=>[r.spaceId,r])));
  const scheduleRows=result.lines.map((line,index)=>{
    const link=links[index],room=optionsByRoom.get(line.spaceId);
    const finishSource=['floor','ceiling'].includes(line.role)?room[line.role].finishSource:null;
    return {...link,side:line.side??null,edge:line.edge??null,unit:line.unit,areaM2:line.areaM2,
      measurementSource:line.measurementSource,finishSource,rate:line.rate,amount:line.amount,
      priceStatus:line.rate===null?(line.areaM2===0?'zero-quantity-unquoted':'unpriced'):'quoted'};
  });
  const schedule={schema:'reviewed-floor-finish-schedule/v1',projectId:model.id,projectRevision:model.revision,projectSHA256:digest,
    optionsSHA256:result.optionsSHA256,admissionSHA256,sourceBindingsSHA256:await hashJSON(manifest.mapping),
    currency:result.currency,selectedRooms:result.selectedRooms,rows:scheduleRows,knownSubtotal:result.knownSubtotal,
    selectedScopeTotal:result.selectedScopeTotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,
    scope:'Selected substrate measurements only; missing material specification remains unknown. No installed finish or whole-building acceptance.'};
  // Protect spreadsheet clients from formula interpretation of free-text sources.
  const cell=v=>typeof v==='string'&&/^[\s\uFEFF]*[=+@-]/u.test(v)?"'"+v:v;
  const headers=['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256','index','levelId','spaceId','wallId','side','edge','role','sourceObjectIds','unit','areaM2','measurementSource','finishSource','currency','rate','rateSource','rateRegion','rateDate','amount','priceStatus'];
  const scheduleCSV=csv([headers,...scheduleRows.map(r=>[model.id,model.revision,digest,result.optionsSHA256,schedule.sourceBindingsSHA256,r.index,r.levelId,r.spaceId,r.wallId,r.side,r.edge,r.role,JSON.stringify(r.sourceObjectIds),r.unit,r.areaM2,r.measurementSource,r.finishSource,result.currency,r.rate?.value,r.rate?.source,r.rate?.region,r.rate?.date,r.amount,r.priceStatus].map(cell))]);
  const drawingIndexFile=delivered.files.find(f=>f.name==='BIM-drawings-index.json');
  need(typeof drawingIndexFile?.content==='string','Existing BIM drawing index required');
  const drawingIndex=checkJSON(JSON.parse(drawingIndexFile.content));
  const drawingLinks=buildFinishDrawingLinks(schedule,drawingIndex,await sha256(drawingIndexFile.content));
  const existingNames=new Set(delivered.files.map(f=>f.name));
  need(drawingIndex.sheets.every(s=>existingNames.has(s.svg)&&existingNames.has(s.dxf)),'Indexed drawing file missing');
  const horizontalDrawings=buildFinishHorizontalDrawings(result,schedule);
  const wallElevations=buildFinishWallElevations(result,schedule);
  const revealDevelopments=buildFinishRevealDevelopments(result,schedule);
  const files=[...delivered.files,...horizontalDrawings.files,...wallElevations.files,...revealDevelopments.files,{name:'finish-drawing-links.json',content:json(drawingLinks)},{name:'finish-measurement.json',content:json(result)},{name:'finish-source-links.json',content:json(links)},
    {name:'finish-schedule.json',content:json(schedule)},{name:'finish-schedule.csv',content:scheduleCSV}];
  const receipt={projectId:model.id,projectRevision:model.revision,projectSHA256:digest,modelFileSHA256:manifest.modelSHA256,admissionSHA256,...(manifest.revisionOfSourceMapSHA256?{revisionOfSourceMapSHA256:manifest.revisionOfSourceMapSHA256}:{}),optionsSHA256:result.optionsSHA256,selectedLevels:result.selectedLevels,selectedRooms:result.selectedRooms,admittedObjects:manifest.mapping.length,linkedRows:links.length,coverageDenominator:null,knownSubtotal:result.knownSubtotal,selectedScopeTotal:result.selectedScopeTotal,wholeProjectBudget:null,engineeringApproved:false,persisted:false,readyForConstruction:false,files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
  files.push({name:'finish-handoff.json',content:json(receipt)});validateFileNames(files);
  return {model,result,links,receipt,files,schedule,drawingLinks,horizontalDrawings:horizontalDrawings.index,wallElevations:wallElevations.index,revealDevelopments:revealDevelopments.index};
}

/** Reconstruct the schedule from independently supplied reviewed source bytes and options.
 * This is a scoped file receipt, not a signature or acceptance of material selection. */
export async function receiveReviewedFloorFinishSchedule(projectText,admissionText,admissionSHA256,inputs,options,issuedFiles,previousMapText=null){
  need(Array.isArray(issuedFiles)&&issuedFiles.length===2&&issuedFiles.every(f=>typeof f?.content==='string'),'Exact JSON and CSV schedule text required');
  issuedFiles=structuredClone(issuedFiles);validateFileNames(issuedFiles);
  const expected=await deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText);
  for(const name of ['finish-schedule.json','finish-schedule.csv']){
    need(issuedFiles.find(f=>f.name===name)?.content===expected.files.find(f=>f.name===name).content,'Schedule replay mismatch: '+name);
  }
  return {schedule:expected.schedule,projectSHA256:expected.schedule.projectSHA256,optionsSHA256:expected.schedule.optionsSHA256,engineeringApproved:false};
}

/** Exact schedule plus drawing membership receipt; does not replace native CAD acceptance. */
export async function receiveReviewedFloorFinishDrawingLinks(projectText,admissionText,admissionSHA256,inputs,options,issuedFiles,previousMapText=null){
  need(Array.isArray(issuedFiles)&&issuedFiles.length===3&&issuedFiles.every(f=>typeof f?.content==='string'),'Exact schedule and drawing link text required');
  issuedFiles=structuredClone(issuedFiles);validateFileNames(issuedFiles);
  const expected=await deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText);
  for(const name of ['finish-schedule.json','finish-schedule.csv','finish-drawing-links.json']){
    need(issuedFiles.find(f=>f.name===name)?.content===expected.files.find(f=>f.name===name).content,'Drawing link replay mismatch: '+name);
  }
  return {schedule:expected.schedule,drawingLinks:expected.drawingLinks,projectSHA256:expected.schedule.projectSHA256,engineeringApproved:false};
}

/** Scoped native drawing text receipt. Replay reviewed inputs, then compare the
 * exact index, schedule, object links and every referenced SVG/DXF file.
 * Not a substitute for edit/save/print in a target CAD client. */
export async function receiveReviewedFloorFinishDrawingFiles(projectText,admissionText,admissionSHA256,inputs,options,issuedFiles,previousMapText=null){
  need(Array.isArray(issuedFiles)&&issuedFiles.every(f=>typeof f?.content==='string'),'Exact drawing delivery text required');
  issuedFiles=structuredClone(issuedFiles);validateFileNames(issuedFiles);
  const expected=await deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText);
  const verifiedFiles=verifyFinishDrawingFileSet(expected.drawingLinks,expected.files,issuedFiles);
  return {projectSHA256:expected.schedule.projectSHA256,projectRevision:expected.schedule.projectRevision,verifiedFiles,engineeringApproved:false,readyForConstruction:false};
}

/** Replay the original reviewed CAD; receive horizontal substrate DXF, index,
 * and both measured schedules. The older coordination receipt is unchanged. */
export async function receiveReviewedFloorFinishHorizontalFiles(projectText,admissionText,admissionSHA256,inputs,options,issuedFiles,previousMapText=null){
  need(Array.isArray(issuedFiles)&&issuedFiles.every(f=>typeof f?.content==='string'),'Exact horizontal drawing delivery text required');
  issuedFiles=structuredClone(issuedFiles);validateFileNames(issuedFiles);
  const expected=await deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText);
  const verifiedFiles=verifyFinishHorizontalFileSet(expected.horizontalDrawings,expected.files,issuedFiles);
  return {projectSHA256:expected.schedule.projectSHA256,projectRevision:expected.schedule.projectRevision,optionsSHA256:expected.schedule.optionsSHA256,sourceBindingsSHA256:expected.schedule.sourceBindingsSHA256,verifiedFiles,engineeringApproved:false,readyForConstruction:false};
}

/** Opt-in material design schedule; existing workbench archive bytes remain unchanged.
 * Material selection must be explicitly supplied for the exact measured revision. */
export async function deliverReviewedFloorFinishMaterials(projectText,admissionText,admissionSHA256,inputs,options,specification,previousMapText=null){
  checkJSON(specification);specification=structuredClone(specification);
  const delivery=await deliverReviewedFloorFinishes(projectText,admissionText,admissionSHA256,inputs,options,previousMapText);
  const material=buildFinishMaterialSchedule(delivery,specification);
  const sections=buildFinishRevealMaterialSections(delivery,material.index);
  const wallSections=Object.hasOwn(specification,'wallSections')?buildFinishWallMaterialSections(delivery,material.index,specification.wallSections):null;
  const materialFiles=[...material.files,...sections.files,...(wallSections?.files??[])];
  const specificationSHA256=await hashJSON(specification);
  const receipt={...delivery.receipt,materialSpecificationSHA256:specificationSHA256,files:[...delivery.receipt.files,...await Promise.all(materialFiles.map(async f=>({name:f.name,sha256:await sha256(f.content)})))]};
  const files=[...delivery.files.filter(f=>f.name!=='finish-handoff.json'),...materialFiles,{name:'finish-handoff.json',content:json(receipt)}];
  validateFileNames(files);
  return {...delivery,files,receipt,materialSchedule:material.index,revealMaterialSections:sections.index,...(wallSections?{wallMaterialSections:wallSections.index}:{})};
}
