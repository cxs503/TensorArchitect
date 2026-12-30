/** Read-only explicit circular pipe maintenance review. No access certification. */
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON,sha256,json} from '../production-data.js';
import {resolveAuthoredCeilingLevelReview} from './authored-ceiling-terminal.js';
import {checkPipeClearances} from './pipe-clearance.js';
import {horizontalCylinderZoneRelation} from './horizontal-pipe-zone.js';

const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
export async function reviewAuthoredCeilingRoundMaintenance(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['expected','locator','project','selection','zone','pipes'],'round maintenance review');
 const {expected,locator,project,selection,zone,pipes}=input;
 const location=await resolveAuthoredCeilingLevelReview({expected,locator,project,selection});
 need(location.issueId==='unbound-level-equipment','explicit unbound equipment selection required');
 plain(zone,['id','minLocalM','maxLocalM','requiredClearanceM','source'],'maintenance zone');
 id(zone.id,'zone');text(zone.source,'zone source');finite(zone.requiredClearanceM,'required clearance',0,100);
 const level=project.levels.find(l=>l.id===location.levelId),building=project.buildings.find(b=>b.id===location.buildingId);
 const size=[building.width,building.depth,level.height];size.forEach(x=>finite(x,'level extent',.2,1000));
 for(const p of [zone.minLocalM,zone.maxLocalM]){
  need(Array.isArray(p)&&p.length===3,'zone XYZ required');p.forEach((x,i)=>finite(x,'local zone coordinate',0,size[i]));
 }
 need(zone.minLocalM.every((x,i)=>zone.maxLocalM[i]-x>=1e-6),'invalid zone extent');
 const specs=rows(pipes,'selected obstacles',200);need(specs.length>0,'explicit obstacle selection required');
 unique(specs.map(s=>id(s.objectId,'obstacle')),'selected obstacles');
 const supported=[],unreviewed=[];
 for(const s of specs){
  plain(s,['objectId','geometrySource','insulationM','insulationSource','crossLevel'],'selected obstacle');
  const {crossLevel,...spec}=s;
  text(s.geometrySource,'geometry source');text(s.insulationSource,'insulation source');finite(s.insulationM,'insulation',0,10);
  const es=project.bim.elements.filter(e=>e.id===s.objectId);
  need(es.length===1&&['new','existing'].includes(es[0].phase)&&es[0].id!==location.objectId,'unique live non-host obstacle required');
  const obstacleLevel=project.levels.find(l=>l.id===es[0].levelId);
  need(obstacleLevel?.buildingId===location.buildingId&&((es[0].levelId===location.levelId&&crossLevel===undefined)||(es[0].levelId!==location.levelId&&crossLevel===true)),'same-level obstacle or explicit same-building cross-level selection required');
  const e=es[0],g=e.geometry;
  if(e.category!=='pipe'||g?.kind!=='segment'||g.section!=='circle'){
   unreviewed.push({objectId:e.id,category:e.category,reason:'unsupported-circular-straight-pipe-geometry',geometrySource:s.geometrySource,insulationM:s.insulationM,insulationSource:s.insulationSource});continue;
  }
  supported.push(spec);
 }
 const checks=[];
 if(supported.length){
  const result=await checkPipeClearances({project,expectedProjectSHA256:expected.projectSHA256,pipes:supported,zones:[{...zone,kind:'maintenance',hostId:location.objectId,levelId:location.levelId}],pipePairs:[]});
  for(const p of result.pipes){
   const g=project.bim.elements.find(e=>e.id===p.objectId).geometry;
   const capsule=result.checks.find(c=>c.objectIds[0]===p.objectId);
   need(capsule,'native clearance result missing');
   if(Math.abs(g.start[2]-g.end[2])>1e-8){
    // A flat-ended circular cylinder is a subset of the closed capsule
    // with the same axis and outer radius. Strictly positive clearance of
    // the larger envelope proves clearance; the converse is not valid.
    if(capsule.status==='clear-for-declared-envelope'){
     checks.push({objectId:p.objectId,systemId:p.systemId,geometrySource:p.geometrySource,insulationM:p.insulationM,insulationSource:p.insulationSource,diameterM:p.diameterM,bareRelation:null,wrappedRelation:null,capsule,classificationMethod:'capsule-containment-clearance-proof',status:'clear-for-declared-envelope'});
    }else{
     unreviewed.push({objectId:p.objectId,category:'pipe',reason:'nonhorizontal-finite-envelope-unsupported',geometrySource:p.geometrySource,insulationM:p.insulationM,insulationSource:p.insulationSource,capsule});
    }
    continue;
   }
   const dz=project.levels.find(l=>l.id===p.levelId).elevation-level.elevation;
   const toHost=p=>[p[0],p[1],p[2]+dz];
   const relation=d=>horizontalCylinderZoneRelation(toHost(g.start),toHost(g.end),d,zone.minLocalM,zone.maxLocalM);
   const bareRelation=relation(p.diameterM),wrappedRelation=relation(p.diameterM+2*p.insulationM);
   const status=bareRelation.relation==='overlap'?'bare-envelope-conflict':bareRelation.relation==='boundary-review'?'bare-boundary-review':wrappedRelation.relation==='overlap'?'insulation-envelope-conflict':wrappedRelation.relation==='boundary-review'?'insulation-boundary-review':capsule.status==='clear-for-declared-envelope'?'clear-for-declared-envelope':'conservative-clearance-review';
   checks.push({objectId:p.objectId,systemId:p.systemId,geometrySource:p.geometrySource,insulationM:p.insulationM,insulationSource:p.insulationSource,diameterM:p.diameterM,bareRelation,wrappedRelation,capsule,status});
  }
 }
 const report={projectId:location.projectId,projectRevision:location.projectRevision,projectSHA256:location.projectSHA256,ceilingInputsSHA256:location.inputsSHA256,locatorSHA256:location.locatorSHA256,maintenanceInputsSHA256:await hashJSON(input),units:'m',location,zone,checks,unreviewed,selectedCount:specs.length,reviewedCount:checks.length,selectedScopeClear:unreviewed.length===0&&checks.length===specs.length&&checks.every(c=>c.status==='clear-for-declared-envelope'),completeAccessVerified:false,coverageDenominator:null,engineeringApproved:false,readyForConstruction:false,scope:(specs.some(s=>s.crossLevel===true)?'Selected same-building (explicit cross-level) ':'Selected same-level ')+(checks.some(c=>c.classificationMethod==='capsule-containment-clearance-proof')?'circular plumbing envelopes and explicit maintenance box. Horizontal finite envelopes are classified directly; nonhorizontal straight pipes are only cleared by strictly positive conservative capsule clearance. No finite-cylinder interference inference for other orientations, complete obstacle inventory, path, manufacturer approval or construction acceptance.':'horizontal flat-ended circular plumbing outer envelopes and explicit maintenance box. Capsule clearance is conservative, not proof of finite-cylinder interference. No complete obstacle inventory, path, manufacturer approval or construction acceptance.')};
 const content=json(report);
 return {report,files:[{name:'ceiling-round-maintenance-review.json',mime:'application/json',content,sha256:await sha256(content)}]};
}
