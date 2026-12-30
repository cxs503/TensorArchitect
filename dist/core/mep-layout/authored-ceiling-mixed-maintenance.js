/** One version-bound selected maintenance review across existing native receivers.
 * Same-level inventory is an audit of modeled objects, not a physical obstruction survey. */
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON,sha256,json,validateFileNames} from '../production-data.js';
import {resolveAuthoredCeilingLevelReview,reviewAuthoredCeilingMaintenance} from './authored-ceiling-terminal.js';
import {reviewAuthoredCeilingRoundMaintenance} from './authored-ceiling-round-maintenance.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
export async function reviewAuthoredCeilingMixedMaintenance(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['expected','locator','project','selection','zone','obstacles'],'mixed maintenance review');
 const {expected,locator,project,selection,zone,obstacles}=input;
 const shared={expected,locator,project,selection};
 const location=await resolveAuthoredCeilingLevelReview(shared);
 need(location.issueId==='unbound-level-equipment','explicit unbound equipment selection required');
 plain(zone,['id','minLocalM','maxLocalM','requiredClearanceM','source'],'maintenance zone');
 id(zone.id,'zone');text(zone.source,'zone source');finite(zone.requiredClearanceM,'required clearance',0,100);
 const level=project.levels.find(l=>l.id===location.levelId),building=project.buildings.find(b=>b.id===location.buildingId);
 const extents=[building.width,building.depth,level.height];extents.forEach((v,i)=>finite(v,'level extent',.2,i===2?20:1000));
 for(const p of [zone.minLocalM,zone.maxLocalM]){
  need(Array.isArray(p)&&p.length===3,'zone XYZ required');p.forEach((v,i)=>finite(v,'local zone coordinate',0,extents[i]));
 }
 need(zone.minLocalM.every((v,i)=>zone.maxLocalM[i]-v>=1e-6),'invalid zone extent');
 const specs=rows(obstacles,'selected obstacles',200);need(specs.length>0,'explicit obstacle selection required');
 const ids=specs.map(s=>id(s?.objectId,'obstacle'));unique(ids,'selected obstacles');
 const elements=rows(project.bim.elements,'model elements',3600);
 unique(elements.map(e=>id(e.id,'model object')),'model objects');
 const inventory=elements.filter(e=>e.levelId===location.levelId&&e.id!==location.objectId&&['new','existing'].includes(e.phase));
 const indexed=new Map(elements.map(e=>[e.id,e])),selected=new Set(ids),crossLevelSelections=[];
 const segments=[],pipes=[],unreviewed=[];
 for(const s of specs){
  plain(s,['objectId','geometrySource','wrappingM','wrappingSource','crossLevel'],'selected obstacle');
  const e=indexed.get(s.objectId);need(e&&e.id!==location.objectId&&['new','existing'].includes(e.phase),'live non-host obstacle required');
  const obstacleLevel=project.levels.find(l=>l.id===e.levelId),cross=e.levelId!==location.levelId;
  need(obstacleLevel?.buildingId===location.buildingId&&((!cross&&s.crossLevel===undefined)||(cross&&s.crossLevel===true)),'same-level obstacle or explicit same-building cross-level selection required');
  if(cross)crossLevelSelections.push({objectId:e.id,levelId:e.levelId,buildingId:obstacleLevel.buildingId,elevationOffsetM:obstacleLevel.elevation-level.elevation});
  const crossSpec=cross?{crossLevel:true}:{};
  const g=e.geometry;
  const rectangular=['duct','cabletray'].includes(e.category)&&g?.kind==='segment'&&g.section==='rectangle';
  const circular=e.category==='pipe'&&g?.kind==='segment'&&g.section==='circle';
  const supplied={objectId:e.id,category:e.category,geometrySource:s.geometrySource??null,wrappingM:s.wrappingM??null,wrappingSource:s.wrappingSource??null};
  const missing=['geometrySource','wrappingM','wrappingSource'].filter(k=>s[k]===undefined||s[k]===null||s[k]==='');
  if(supplied.geometrySource!==null&&supplied.geometrySource!=='')text(supplied.geometrySource,'geometry source');
  if(supplied.wrappingSource!==null&&supplied.wrappingSource!=='')text(supplied.wrappingSource,'wrapping source');
  if(supplied.wrappingM!==null&&supplied.wrappingM!=='')finite(supplied.wrappingM,'wrapping',0,10);
  if(missing.length||(!rectangular&&!circular)){
   unreviewed.push({...supplied,reason:missing.length?'missing-explicit-obstacle-basis':'unsupported-obstacle-geometry',missing});continue;
  }
  if(rectangular)segments.push({segmentId:e.id,geometrySource:s.geometrySource,wrappingM:s.wrappingM,wrappingSource:s.wrappingSource,...crossSpec});
  else pipes.push({objectId:e.id,geometrySource:s.geometrySource,insulationM:s.wrappingM,insulationSource:s.wrappingSource,...crossSpec});
 }
 const checks=[],componentFiles=[];
 if(segments.length){
  const result=await reviewAuthoredCeilingMaintenance({...shared,zone,segments});
  componentFiles.push(...result.files);
  for(const c of result.report.checks)checks.push({objectId:c.segmentId,kernel:'rectangular',status:c.status,evidence:c});
 }
 if(pipes.length){
  const result=await reviewAuthoredCeilingRoundMaintenance({...shared,zone,pipes});
  componentFiles.push(...result.files);
  for(const c of result.report.checks)checks.push({objectId:c.objectId,kernel:'circular',status:c.status,evidence:c});
  for(const c of result.report.unreviewed)unreviewed.push({...c,kernel:'circular'});
 }
 const accounted=[...checks,...unreviewed].map(c=>c.objectId);unique(accounted,'accounted obstacles');
 need(accounted.length===ids.length&&accounted.every(x=>selected.has(x)),'incomplete native selected result');
 const unselectedModeledObjects=inventory.filter(e=>!selected.has(e.id)).map(e=>({objectId:e.id,category:e.category,geometryKind:e.geometry?.kind??null,reason:'not-selected-for-review'}));
 const report={projectId:location.projectId,projectRevision:location.projectRevision,projectSHA256:location.projectSHA256,ceilingInputsSHA256:location.inputsSHA256,locatorSHA256:location.locatorSHA256,maintenanceInputsSHA256:await hashJSON(input),units:'m',location,zone,checks,unreviewed,...(crossLevelSelections.length?{crossLevelSelections}:{}),unselectedModeledObjects,selectedCount:ids.length,reviewedCount:checks.length,modeledSameLevelCount:inventory.length,selectedScopeClear:unreviewed.length===0&&checks.length===ids.length&&checks.every(c=>c.status==='clear-for-declared-envelope'),modeledSameLevelInventoryReviewed:unselectedModeledObjects.length===0&&unreviewed.length===0,components:componentFiles.map(f=>({name:f.name,sha256:f.sha256})),completeAccessVerified:false,coverageDenominator:null,engineeringApproved:false,readyForConstruction:false,scope:(crossLevelSelections.length?'Explicit selected same-building rectangular and circular service envelopes, including cross-level selections':'Explicit selected same-level rectangular and circular service envelopes')+'; unsupported/missing/unselected modeled objects retained. Same-level modeled inventory does not establish the physical obstacle inventory, access route, other levels, manufacturer requirement or approval.'};
 const content=json(report);return {report,files:[...componentFiles,{name:'ceiling-mixed-maintenance-review.json',mime:'application/json',content,sha256:await sha256(content)}]};
}

/** Reopen a previously emitted maintenance package using the active task's
 * trusted input, not input reconstructed from the uploaded result. Exact native
 * replay is required; SHA-256 alone cannot authenticate a rehashed forgery. */
export async function receiveAuthoredCeilingMixedMaintenance(raw){
 checkJSON(raw,{maxBytes:32*1024*1024});
 plain(raw,['trustedInput','files'],'mixed maintenance receipt');
 checkJSON(raw.trustedInput);checkJSON(raw.files);
 const {trustedInput,files}=structuredClone(raw);
 const received=rows(files,'maintenance receipt files',3);
 need(received.length>0,'maintenance receipt files required');
 for(const f of received){
  plain(f,['name','mime','content','sha256'],'maintenance receipt file');
  need(typeof f.name==='string'&&f.mime==='application/json'&&typeof f.content==='string'&&typeof f.sha256==='string'&&/^[a-f0-9]{64}$/.test(f.sha256),'invalid maintenance receipt file');
 }
 validateFileNames(received);
 for(const f of received)need(await sha256(f.content)===f.sha256,'maintenance receipt digest mismatch');
 const replay=await reviewAuthoredCeilingMixedMaintenance(trustedInput);
 const byName=new Map(received.map(f=>[f.name,f]));
 need(received.length===replay.files.length,'maintenance receipt file coverage mismatch');
 for(const f of replay.files){
  const actual=byName.get(f.name);
  need(actual&&actual.mime===f.mime&&actual.sha256===f.sha256&&actual.content===f.content,'maintenance receipt native replay mismatch: '+f.name);
 }
 const report=replay.report;
 const receipt={projectId:report.projectId,projectRevision:report.projectRevision,projectSHA256:report.projectSHA256,maintenanceInputsSHA256:report.maintenanceInputsSHA256,locatorSHA256:report.locatorSHA256,files:replay.files.map(f=>({name:f.name,sha256:f.sha256})),nativeReplayVerified:true,selectedScopeClear:report.selectedScopeClear,completeAccessVerified:false,engineeringApproved:false,readyForConstruction:false};
 return {receipt,report,receiptSHA256:await hashJSON(receipt)};
}
