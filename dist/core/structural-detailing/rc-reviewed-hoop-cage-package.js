/** Fresh reviewed BIM/RC/hoop result -> explicit partial cage geometry and reference package.
 * No adoption, fabricated hooks, normative design or IFC receiving. */
import {runReviewedFloorCoupledHoopsFromConditions} from '../structural/reviewed-floor-coupled.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {assembleReviewedClosedCage} from './rc-reviewed-coupled-cage.js';
import {renderScreenedCageReference} from './rc-reviewed-screened-cage-drawing.js';
import {checkJSON,plain,rows,id,unique,finite,hashJSON,sha256,csv,utf8,validateFileNames} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>near(v,b[i]));
const axis=(s,axes)=>axes[s[1]==='y'?1:2].map(v=>s[0]==='+'?v:-v);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** Match explicit circular trial bars to the exact analyzed equal-area patches.
 * This is NOT a circular-fiber section reanalysis; no independent overrides. */
export function matchReviewedCircularPatches(section,bars){
 rows(bars,'explicit circular bars',128);
 if(!Array.isArray(section.patches)||!section.patches.length||bars.length!==section.patches.length)fail('Complete analyzed patch mapping required');
 unique(bars.map(b=>id(b.id)),'circular bar IDs');
 return bars.map(b=>{
  plain(b,['id','xMm','yMm','diameterMm'],'explicit circular bar');
  const p=section.patches.find(v=>v.id===b.id),d=finite(b.diameterMm,'bar diameter',1,100);
  if(!p||!near(p.widthMm,p.depthMm)||!near(b.xMm,p.xMm)||!near(b.yMm,p.yMm)||!near(Math.PI*d*d/4,p.widthMm*p.depthMm))fail('Circular bar differs from equal-area analyzed patch '+b.id);
  return {id:b.id,xMm:b.xMm,yMm:b.yMm,diameterMm:d};
 });
}

export async function buildReviewedFloorCoupledCagePackage(workspace,review,conditions,geometrySources,members,hoopReview,cageReview){
 for(const v of [workspace,review,conditions,geometrySources,members,hoopReview,cageReview])checkJSON(v);
 [workspace,review,conditions,geometrySources,members,hoopReview,cageReview]=[workspace,review,conditions,geometrySources,members,hoopReview,cageReview].map(v=>structuredClone(v));
 plain(cageReview,['expectedReceiptSHA256','assignments'],'explicit cage review');
 if(!digest(cageReview.expectedReceiptSHA256))fail('Explicit reviewed hoop receipt required');
 const h=await runReviewedFloorCoupledHoopsFromConditions(workspace,review,conditions,geometrySources,members,hoopReview);
 if(h.receiptSHA256!==cageReview.expectedReceiptSHA256||await hashJSON(h.receipt)!==h.receiptSHA256)fail('Stale reviewed hoop receipt');
 const replay=h.rc.replay,frame=h.rc.coupled.combinations.results[0].request.model.frame;
 const assigned=new Map(),coverage=[],files=[];let totalBytes=0;
 for(const a of rows(cageReview.assignments,'cage assignments',256)){
  plain(a,['memberId','objectId','sectionSHA256','bars','geometry','minimumLinkGapMm'],'explicit cage assignment');
  const memberId=id(a.memberId),m=replay.members.find(v=>v.memberId===memberId);
  if(!m||a.objectId!==m.objectId||a.sectionSHA256!==m.sectionSHA256||assigned.has(memberId))fail('Unknown, stale or duplicate cage host/section '+memberId);
  assigned.set(memberId,a);
 }
 const add=async(name,content)=>{
  const bytes=utf8.encode(content).length;
  totalBytes+=bytes;if(totalBytes>64*1024*1024)fail('Cage package byte budget exceeded');
  files.push({name,content,bytes,sha256:await sha256(content)});
 };
 for(const [i,m] of replay.members.entries()){
  const a=assigned.get(m.memberId),hoop=h.hoops.members.find(v=>v.memberId===m.memberId);
  const row={memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,status:'missing-explicit-cage-assignment',barCount:0,hoopCount:0,nominalMassKg:null,fileNames:[]};coverage.push(row);
  if(!a)continue;
  if(!hoop||hoop.status!=='conditional-nominal-candidate'){row.status='blocked-hoop';continue;}
  const sm=members.find(v=>v.memberId===m.memberId),hm=hoopReview.members.find(v=>v.memberId===m.memberId),fm=frame.members.find(v=>v.id===m.memberId);
  if(!sm||!hm||!fm||await hashJSON(sm.section)!==m.sectionSHA256)fail('Cage mapping identity mismatch');
  const trial=hoop.screened.trials.find(v=>v.id===hoop.screened.selectedCandidateId);
  if(!trial)fail('Missing selected hoop trial');
  const p=sm.section,from=frame.nodes.find(v=>v.id===fm.from),to=frame.nodes.find(v=>v.id===fm.to);
  const axes=m.actions[0].localAxes;
  if(!m.actions.every(v=>equal(v.localAxes,axes)))fail('Inconsistent solved axes');
  const sectionX=axis(m.sectionAxes.x,axes),sectionY=axis(m.sectionAxes.y,axes);
  const geometry=plain(a.geometry,['angularSampling','sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'explicit bar geometry');
  const bars=matchReviewedCircularPatches(p,a.bars);
  let g,c;
  try{
   g=createRcLongitudinalBarSolids({...geometry,hostId:m.objectId,originMm:from.position.map(v=>1000*v),endMm:to.position.map(v=>1000*v),sectionX,widthMm:p.widthMm,heightMm:p.depthMm,bars});
   if(!same(g.axes.z,axes[0])||!same(g.axes.x,sectionX)||!same(g.axes.y,sectionY))fail('Section handedness differs from explicit solved axes');
   const s=hm.stations;
   c=assembleReviewedClosedCage(g,{...hm.geometry,minimumBarGapMm:finite(a.minimumLinkGapMm,'link clearance',0,1000),clearanceSource:geometry.clearanceSource,stations:{endCoverUm:s.endCoverUm,minimumClearGapUm:s.minimumClearGapUm,firstCenterUm:s.firstCenterUm,lastCenterUm:s.lastCenterUm,spacingSource:s.source,zones:[{id:'full-span',startUm:s.firstCenterUm,endUm:s.lastCenterUm,maxPitchUm:trial.maximumPitchUm,source:trial.source}]}});
  }catch(e){row.status='blocked-geometry';row.reason=String(e?.message??e);continue;}
  if(c.status!=='nominal-cage-geometry-candidate'){row.status=c.status;row.reason=c.reason;continue;}
  if(!equal(c.layout.stationsUm,hoop.rings.map(v=>v.stationUm))||c.schedule.length!==hoop.rings.length||!near(c.hoopMassKg,hoop.totalNominalMassKg))fail('Generated cage differs from selected hoop stations or quantity');
  const geometryRecord={units:'mm',longitudinal:g,transverse:c,engineeringApproved:false,readyForConstruction:false};
  const binding={hoopReceiptSHA256:h.receiptSHA256,memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,assignmentSHA256:await hashJSON(a),geometrySHA256:await hashJSON(geometryRecord),actionSHA256:hoop.actionSHA256};
  const bindingSHA256=await hashJSON(binding),drawings=renderScreenedCageReference(g,c,'BINDING SHA256 '+bindingSHA256);
  const schedule=csv([['id','kind','stationMm','diameterMm','nominalLengthMm','nominalMassKg','bindingSHA256'],...g.solids.map(b=>[b.id,'straight','',b.diameterMm,b.lengthMm,b.massKg,bindingSHA256]),...c.schedule.map(b=>[b.id,'ideal-ring',b.stationMm,b.diameterMm,b.nominalLengthMm,b.nominalMassKg,bindingSHA256])]);
  const calc={binding,bindingSHA256,section:p,actionContext:{replaySHA256:h.rc.replaySHA256,sectionAxes:m.sectionAxes},actions:m.actions,hoopScreen:hoop.screened,nominalLongitudinalMassKg:g.totalMassKg,nominalHoopMassKg:c.hoopMassKg,engineeringApproved:false,readyForConstruction:false};
  const prefix='members/member-'+String(i+1).padStart(4,'0')+'/';
  for(const [name,content] of [['section.dxf',drawings.sectionDxf],['elevation.dxf',drawings.elevationDxf],['geometry.json',JSON.stringify(geometryRecord)+'\n'],['calculation.json',JSON.stringify(calc,null,2)+'\n'],['schedule.csv',schedule]]){
   await add(prefix+name,content);row.fileNames.push(prefix+name);
  }
  Object.assign(row,{status:'nominal-cage-reference',barCount:g.solids.length,hoopCount:c.rings.length,nominalMassKg:g.totalMassKg+c.hoopMassKg,bindingSHA256});
 }
 const report={format:'tensorarchitect-reviewed-floor-coupled-cage-package',schemaVersion:1,projectId:h.rc.projectId,sourceRevision:h.rc.sourceRevision,projectSHA256:h.rc.projectSHA256,hoopReceiptSHA256:h.receiptSHA256,combinationResultSHA256:h.receipt.combinationResultSHA256,assignmentSHA256:await hashJSON(cageReview.assignments),coverage,nominalMassKg:coverage.reduce((n,v)=>n+(v.nominalMassKg??0),0),reviewOnly:true,engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Only explicit candidate straight bars and ideal closed rings, equal-area square-patch centroid mapping; not circular-fiber capacity or approved reinforcement.','Missing or blocked hosts are not zero demand. No slab, wall, foundation or node reinforcement, anchorage, code checks, IFC or independent CAD edit/save receiving.']};
 await add('coverage.json',JSON.stringify(report,null,2)+'\n');
 await add('coverage.csv',csv([['memberId','objectId','status','barCount','hoopCount','nominalMassKg','bindingSHA256'],...coverage.map(v=>[v.memberId,v.objectId,v.status,v.barCount,v.hoopCount,v.nominalMassKg,v.bindingSHA256??''])]));
 await add('actions.csv',h.actionsCSV);await add('nominal-hoops.csv',h.hoopsCSV);
 validateFileNames(files);
 const manifest={hoopReceiptSHA256:h.receiptSHA256,reportSHA256:await hashJSON(report),files:files.map(({name,sha256,bytes})=>({name,sha256,bytes})),engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
 return {report,manifest,manifestSHA256:await hashJSON(manifest),files};
}
