/** Native BIM selected finish delivery. No reviewed-CAD admission or approval implied. */
import {checkJSON,hashJSON,sha256,csv,json,validateFileNames} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {createBimDrawingSet} from '../bim-drawings.js';
import {measureAuthoredIndependentRoomPairs} from './authored-multilevel-finish.js';
import {buildFinishDrawingLinks} from './finish-drawing-links.js';
import {buildFinishHorizontalDrawings} from './finish-horizontal-drawings.js';
import {buildFinishWallElevations,buildFinishRevealDevelopments} from './finish-wall-elevations.js';
import {buildFinishMaterialSchedule,buildFinishRevealMaterialSections,buildFinishWallMaterialSections} from './finish-material-schedule.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
export async function deliverAuthoredFinishes(input,options,materialInput=null){
  checkJSON(input);checkJSON(options);input=structuredClone(input);options=structuredClone(options);
  checkJSON(materialInput);materialInput=structuredClone(materialInput);
  need(materialInput===null||(Object.keys(materialInput).sort().join(' ')==='specification wallSections'&&Array.isArray(materialInput.wallSections)),'Explicit material specification and wall section requests required');
  const result=await measureAuthoredIndependentRoomPairs(input,options),model=normalizeBuildingProject(input);
  const a=model.bim.authoring,sourceBindingsSHA256=await hashJSON(a);
  const roomInputs=new Map(options.pairs.flatMap(p=>p.rooms.map(r=>[r.spaceId,r])));
  const rows=result.lines.map((r,index)=>({...r,index,wallId:r.wallId??null,side:r.side??null,edge:r.edge??null,
    finishSource:['floor','ceiling'].includes(r.role)?roomInputs.get(r.spaceId)[r.role].finishSource:null,
    priceStatus:r.rate===null?(r.areaM2===0?'zero-quantity-unquoted':'unpriced'):'quoted',
    sourceObjectIds:[r.spaceId,...(r.wallId?[r.wallId,...a.openings.filter(o=>o.wallId===r.wallId).map(o=>o.id)]:[])]}));
  const {projectId,projectRevision,projectSHA256,optionsSHA256,currency,selectedLevels,selectedRooms,knownSubtotal,selectedScopeTotal}=result;
  const unselectedRoomIds=a.rooms.filter(r=>!selectedRooms.includes(r.id)).map(r=>r.id);
  const schedule={schema:'authored-finish-schedule/v1',sourceKind:'native-authored-bim',projectId,projectRevision,projectSHA256,optionsSHA256,sourceBindingsSHA256,currency,selectedLevels,selectedRooms,unselectedRoomIds,rows,knownSubtotal,selectedScopeTotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
  const drawings=createBimDrawingSet(model,{allowEmptyViews:true}),indexFile=drawings.files.find(f=>f.name==='BIM-drawings-index.json');
  const drawingLinks=buildFinishDrawingLinks(schedule,drawings.index,await sha256(indexFile.content));
  need(drawingLinks.rows.every(r=>r.roomRegister),'Missing selected room drawing register');
  const h=buildFinishHorizontalDrawings(result,schedule),w=buildFinishWallElevations(result,schedule),r=buildFinishRevealDevelopments(result,schedule);
  const cell=v=>typeof v==='string'&&/^[\s\uFEFF]*[=+@-]/u.test(v)?"'"+v:v;
  const fields=['index','levelId','spaceId','wallId','role','side','edge','unit','areaM2','measurementSource','finishSource','priceStatus','amount'];
  const files=[...drawings.files,...h.files,...w.files,...r.files,{name:'finish-schedule.json',content:json(schedule)},{name:'finish-schedule.csv',content:csv([['projectSHA256','currency',...fields,'unitRate','rateSource','rateRegion','rateDate','sourceObjectIds','projectRevision','optionsSHA256','sourceBindingsSHA256'],...rows.map(row=>[projectSHA256,currency,...fields.map(k=>row[k]),row.rate?.value??null,row.rate?.source??null,row.rate?.region??null,row.rate?.date??null,JSON.stringify(row.sourceObjectIds),projectRevision,optionsSHA256,sourceBindingsSHA256].map(cell))])},{name:'finish-drawing-links.json',content:json(drawingLinks)}];
  let materialDelivery=null;
  if(materialInput!==null){
    const delivery={schedule,horizontalDrawings:h.index,wallElevations:w.index,revealDevelopments:r.index,files};
    const material=buildFinishMaterialSchedule(delivery,materialInput.specification);
    const revealSections=buildFinishRevealMaterialSections(delivery,material.index);
    const wallSections=buildFinishWallMaterialSections(delivery,material.index,materialInput.wallSections);
    materialDelivery={materialInputSHA256:await hashJSON(materialInput),schedule:material.index,revealSections:revealSections.index,wallSections:wallSections.index};
    files.push(...material.files,...revealSections.files,...wallSections.files);
  }
  const receipt={schema:'authored-finish-delivery/v1',projectId,projectRevision,projectSHA256,optionsSHA256,sourceBindingsSHA256,selectedRooms,unselectedRoomIds,knownSubtotal,selectedScopeTotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,...(materialDelivery?{materialInputSHA256:materialDelivery.materialInputSHA256}:{}),files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
  files.push({name:'authored-finish-delivery.json',content:json(receipt)});validateFileNames(files);
  return {schedule,drawingLinks,horizontalDrawings:h.index,wallElevations:w.index,revealDevelopments:r.index,receipt,files,...(materialDelivery?{materialDelivery}:{})};
}
export async function receiveAuthoredFinishes(input,options,issuedFiles,materialInput=null){
  checkJSON(issuedFiles);validateFileNames(issuedFiles);issuedFiles=structuredClone(issuedFiles);
  const expected=await deliverAuthoredFinishes(input,options,materialInput);
  need(issuedFiles.length===expected.files.length,'Finish file set mismatch');
  const received=new Map(issuedFiles.map(f=>[f.name,f.content]));
  for(const f of expected.files)need(received.get(f.name)===f.content,'Finish replay mismatch: '+f.name);
  return expected.receipt;
}
