/** Explicit, revision-bound handoff of reviewed floor topology to existing frame tools.
 * This is a restricted frame stage, not a whole-building or regulatory acceptance.
 */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {previewStructuralWorkflow} from '../project-structural-workflow.js';
import {buildStructuralModelFromBim} from '../structural-design.js';
import {normalizeFrame3D,runFrame3DLoadCombinations,exportFrame3DCalculationHTML} from '../structural-frame3d.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from './floor-connectivity-audit.js';

const fail=message=>{throw new TypeError(message);};
const isSource=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000;
const copy=v=>structuredClone(v);

/** Only used with a freshly recomputed audit, never a caller-supplied verdict. */
function prepare(audit, engineering) {
  plain(engineering,['expectedAuditSHA256','modelId','name','basis','memberProperties','materials','sections','loadCases','combinations','zeroPrescribedSource'],'frame handoff conditions');
  if(!audit.topologyReviewClear||audit.issues.length||!audit.members.length)fail('Unresolved floor topology');
  if(audit.nodes.length>80)fail('Existing frame solver node capacity exceeded; no automatic partition');
  if(!isSource(engineering.zeroPrescribedSource))fail('Explicit zero prescribed displacement basis required');
  if(!Array.isArray(engineering.memberProperties)||engineering.memberProperties.length!==audit.members.length)fail('Exact member properties required');
  for(const key of ['materials','sections','loadCases','combinations'])if(!Array.isArray(engineering[key]))fail('Explicit '+key+' required');
  if(!engineering.materials.length||!engineering.sections.length||!engineering.loadCases.length)fail('Missing engineering conditions');
  const properties=new Map();
  for(const p of engineering.memberProperties){
    plain(p,['objectId','materialId','sectionId','source'],'member property assignment');
    if(properties.has(p.objectId)||!isSource(p.source)||!isSource(p.materialId)||!isSource(p.sectionId))fail('Invalid or duplicate member properties');
    properties.set(p.objectId,p);
  }
  const nodes=audit.nodes.map(n=>{
    if(!Array.isArray(n.restraints)||n.restraints.length!==6||!n.restraints.every(v=>typeof v==='boolean')||!isSource(n.supportSource))fail('Explicit free or restrained DOFs required at '+n.id);
    return {id:n.id,position:copy(n.position),restraints:copy(n.restraints),prescribed:[0,0,0,0,0,0]};
  });
  const memberAssignments=audit.members.map(m=>{
    const p=properties.get(m.objectId);
    if(!p)fail('Missing properties for '+m.objectId);
    return {id:m.id,objectId:m.objectId,from:m.from,to:m.to,materialId:p.materialId,sectionId:p.sectionId,localY:copy(m.localY)};
  });
  return {modelId:engineering.modelId,name:engineering.name??engineering.modelId,basis:copy(engineering.basis),toleranceM:audit.toleranceM,nodes,memberAssignments,materials:copy(engineering.materials),sections:copy(engineering.sections),loadCases:copy(engineering.loadCases),combinations:copy(engineering.combinations),assumptions:['Explicit reviewed rigid frame joints; zero prescribed displacement basis: '+engineering.zeroPrescribedSource,'Restricted frame stage. Omitted walls, slabs, foundations and other objects are not approved exclusions.']};
}

/** Split only verified, explicitly accepted rigid interior joints. The existing
 * BIM builder has already validated each complete source axis. Preserve its
 * orientation and uniform local load intensity on every child; no snapping.
 */
function subdivide(model,receiving,decision) {
  const contacts=receiving.interiorContacts;
  if(!contacts.length&&decision===undefined)return {model,segmentMap:null};
  plain(decision,['expectedReceivingSHA256','joints'],'interior connection review');
  if(decision.expectedReceivingSHA256!==receiving.receivingSHA256)fail('Stale interior connection review');
  if(!Array.isArray(decision.joints)||decision.joints.length!==contacts.length)fail('Every interior contact requires explicit rigid subdivision review');
  const key=(memberId,nodeId)=>JSON.stringify([memberId,nodeId]);
  const pending=new Map(contacts.map(c=>[key(c.targetMemberId,c.nodeId),c]));
  const byMember=new Map();
  for(const j of decision.joints){
    plain(j,['targetMemberId','nodeId','source'],'rigid subdivision joint');
    const k=key(j.targetMemberId,j.nodeId),c=pending.get(k);
    if(!c||!isSource(j.source))fail('Unknown, duplicate or unreviewed interior contact');
    if(c.gapM!==0)fail('Interior contact is off-axis; explicit geometry revision required');
    pending.delete(k);
    if(!byMember.has(j.targetMemberId))byMember.set(j.targetMemberId,[]);
    byMember.get(j.targetMemberId).push({...c,source:j.source});
  }
  if(pending.size)fail('Unresolved interior contact');
  const members=[],segmentMap=[],ids=new Set(model.members.map(m=>m.id)),nodes=new Map(model.nodes.map(n=>[n.id,n]));
  const children=new Map();
  for(const m of model.members){
    const joints=byMember.get(m.id);
    if(!joints){members.push(m);continue;}
    joints.sort((a,b)=>a.stationM-b.stationM);
    const a=nodes.get(m.from).position,b=nodes.get(m.to).position,L=Math.hypot(...b.map((v,i)=>v-a[i]));
    const points=[{nodeId:m.from,stationM:0},...joints,{nodeId:m.to,stationM:L}];
    const segments=[];
    for(let i=1;i<points.length;i++){
      const from=points[i-1],to=points[i],id=m.id+':S'+i;
      if(ids.has(id)||id.length>160||to.stationM-from.stationM<1e-6)fail('Invalid or colliding child member');
      ids.add(id);members.push({...m,id,from:from.nodeId,to:to.nodeId});
      segments.push({memberId:id,from:from.nodeId,to:to.nodeId,startStationM:from.stationM,endStationM:to.stationM});
    }
    children.set(m.id,segments);segmentMap.push({sourceMemberId:m.id,objectId:m.objectId,sourceLengthM:L,segments,joints:joints.map(j=>({nodeId:j.nodeId,stationM:j.stationM,source:j.source}))});
  }
  if(children.size!==byMember.size)fail('Reviewed source member missing from BIM-built model');
  const loadCases=model.loadCases.map(c=>({...c,memberLoads:c.memberLoads.flatMap(l=>children.has(l.memberId)?children.get(l.memberId).map(s=>({...l,memberId:s.memberId})): [l])}));
  const next=normalizeFrame3D({...model,members,loadCases});
  return {model:next,segmentMap};
}


/** Exact component extrema for the existing prismatic, uniform-local-load frame
 * model. Use the complete vector at each critical station, not a mixed envelope.
 * Check against the solver's own extrema and recovered sample vectors.
 */
function recoverCriticalStations(a,s,near) {
  const keys=['N','Vy','Vz','T','My','Mz'], L=s.endStationM-s.startStationM;
  const e=a.localEndForces, q=a.uniformLoad?.forcePerLength, t=a.uniformLoad?.torsionPerLength;
  const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
  if(!vector(e,12)||!vector(q,3)||!Number.isFinite(t)||!vector(a.localAxes?.flat(),9)||!Array.isArray(a.localAxes)||a.localAxes.length!==3||!a.localAxes.every(v=>vector(v,3)))fail('Invalid critical station recovery inputs');
  const evaluate=x=>({N:-e[0]-q[0]*x,Vy:e[1]+q[1]*x,Vz:e[2]+q[2]*x,T:-e[3]-t*x,My:-e[4]-e[2]*x-q[2]*x*x/2,Mz:-e[5]+e[1]*x+q[1]*x*x/2});
  const at=[0,L];
  for(const [v,i] of [[e[1],1],[e[2],2]])if(q[i]!==0){const x=-v/q[i];if(x>0&&x<L)at.push(x);}
  const rows=[...new Set(at)].sort((x,y)=>x-y).map(x=>({stationM:s.startStationM+x,childStationM:x,side:x===0?'child-start':x===L?'child-end':'interior',resultants:evaluate(x)}));
  if(rows.some(row=>keys.some(k=>!Number.isFinite(row.resultants[k]))))fail('Non-finite critical station result');
  for(const p of a.samples){
    const v=evaluate(p.x);
    if(keys.some(k=>!near(v[k],p[k])))fail('Section-force sample contradicts uniform load recovery');
  }
  for(const k of keys){
    const values=rows.map(row=>row.resultants[k]);
    for(const [kind,value] of [['min',Math.min(...values)],['max',Math.max(...values)]]){
      const control=a.sectionForceExtrema?.[k]?.[kind];
      if(!control||!near(control.value,value)||!rows.some(row=>near(row.childStationM,control.x)&&near(row.resultants[k],value)))fail('Section-force extrema contradict uniform load recovery');
    }
  }
  return rows;
}

/** Receiving-only section force vectors at actual solver sample stations.
 * Keep both sides of each interior joint: concentrated loads can cause jumps.
 * No componentwise combination envelope is a simultaneous demand vector.
 * Called with the freshly solved model; this is not a regulatory design check.
 */
export function collectFloorSourceStationDemands(model,audit,segmentMap,calculation) {
  if(calculation.status!=='calculated'||!calculation.converged||JSON.stringify(calculation.input)!==JSON.stringify(model))fail('Unsolved or mismatched frame calculation');
  const unique=(rows,key,label)=>{
    const map=new Map(rows.map(row=>[row[key],row]));
    if(map.size!==rows.length)fail('Duplicate '+label);
    return map;
  };
  const nodes=unique(model.nodes,'id','node'),members=unique(model.members,'id','analysis member');
  const source=unique(audit.members,'id','source member'),splits=unique(segmentMap??[],'sourceMemberId','source split');
  const used=new Set(),near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b));
  const length=m=>Math.hypot(...nodes.get(m.to).position.map((v,i)=>v-nodes.get(m.from).position[i]));
  const objects=[];
  for(const m of source.values()){
    const L=length(m),split=splits.get(m.id);
    const segments=split?split.segments:[{memberId:m.id,from:m.from,to:m.to,startStationM:0,endStationM:L}];
    if(!segments.length||(split&&(split.objectId!==m.objectId||!near(split.sourceLengthM,L)||segments.length<2)))fail('Invalid source split');
    let station=0,from=m.from;
    for(const s of segments){
      const a=members.get(s.memberId);
      if(!a||used.has(a.id)||a.objectId!==m.objectId||a.from!==from||s.from!==a.from||s.to!==a.to||!near(s.startStationM,station)||!(s.endStationM>s.startStationM)||!near(s.endStationM-s.startStationM,length(a)))fail('Invalid source station partition');
      used.add(a.id);station=s.endStationM;from=s.to;
    }
    if(from!==m.to||!near(station,L))fail('Incomplete source station partition');
    objects.push({sourceMemberId:m.id,objectId:m.objectId,levelId:m.levelId,category:m.category,sourceLengthM:L,segments:segments.map(s=>({...s}))});
  }
  if(used.size!==members.size||[...splits.keys()].some(id=>!source.has(id)))fail('Unmapped analysis or source member');
  const keys=['N','Vy','Vz','T','My','Mz'];
  const cases=[];
  for(const [kind,expected,actual] of [['load-case',model.loadCases,calculation.loadCases],['combination',model.combinations,calculation.combinations]]){
    if(expected.length!==actual.length)fail('Incomplete case coverage');
    for(let i=0;i<expected.length;i++){
      const result=actual[i];
      if(result.selection.id!==expected[i].id||result.selection.kind!==kind||!result.converged||result.status!=='solved')fail('Unsolved or mismatched case');
      const rows=unique(result.members,'id','result member');
      if(rows.size!==members.size)fail('Incomplete member result coverage');
      cases.push({kind,id:expected[i].id,objects:objects.map(o=>({sourceMemberId:o.sourceMemberId,objectId:o.objectId,segments:o.segments.map(s=>{
        const a=rows.get(s.memberId),L=s.endStationM-s.startStationM;
        if(!a||a.objectId!==o.objectId||a.from!==s.from||a.to!==s.to||!near(a.length,L)||!Array.isArray(a.samples)||a.samples.length<2)fail('Mismatched result member');
        let previous=-Infinity;
        const samples=a.samples.map((p,j)=>{
          if(!Number.isFinite(p.x)||p.x<=previous||p.x<0||p.x>L+1e-9*Math.max(1,L)||keys.some(k=>!Number.isFinite(p[k])))fail('Invalid section-force sample');
          previous=p.x;
          return {stationM:s.startStationM+p.x,childStationM:p.x,side:j===0?'child-start':j===a.samples.length-1?'child-end':'interior',resultants:Object.fromEntries(keys.map(k=>[k,p[k]]))};
        });
        if(!near(samples[0].childStationM,0)||!near(previous,L))fail('Missing end station');
        return {memberId:s.memberId,localAxes:a.localAxes.map(v=>v.slice()),samples,criticalStations:recoverCriticalStations(a,s,near)};
      })}))});
    }
  }
  return {format:'tensorarchitect-floor-source-station-demands',schemaVersion:1,sourceRevision:model.sourceRevision,inputHash:calculation.inputHash,objects,cases,units:{station:'m',N:'N',Vy:'N',Vz:'N',T:'N*m',My:'N*m',Mz:'N*m'},engineeringApproved:false,readyForConstruction:false,limitations:['Sampled and exact component-critical simultaneous section resultants for uniform local loading in child axes; both sides at a shared station are retained. Not a continuous interaction-capacity or code verification.','Restricted frame stage only; walls, plates and foundation not included.']};
}

/** Rebuild preview from current workspace, not from a supplied preview or audit.
 * The engineering packet must bind the actual audit digest, including its sources.
 */
export async function runReviewedFloorFrame(workspace, review, engineering) {
  checkJSON(review);checkJSON(engineering);
  plain(review,['objectIds','auditInput','interiorReview'],'floor handoff review');
  const preview=await previewStructuralWorkflow(workspace,{objectIds:review.objectIds});
  if(!preview.canApply)fail('No applicable current frame preview');
  const audit=await verifyAndAuditFloorConnectivity(preview,review.auditInput,preview.project.sha256);
  if(preview.candidates.length!==review.objectIds.length)fail('Selected frame objects not fully supported');
  const auditSHA256=await hashJSON(audit);
  if(engineering.expectedAuditSHA256!==auditSHA256)fail('Stale engineering conditions: audit digest mismatch');
  const input=prepare(audit,engineering);
  const receiving=await buildFloorConnectionReceiving(preview,review.auditInput,preview.project.sha256);
  if(receiving.interiorContacts.length&&review.interiorReview===undefined)fail('Unresolved interior contact: explicit review required');
  const built=await buildStructuralModelFromBim({...input,project:workspace.project});
  if(!built.results.model||built.status==='requires-correction'||built.results.project.sha256!==preview.project.sha256)fail('Existing BIM axis builder rejected frame');
  const {model,segmentMap}=subdivide(built.results.model,receiving,review.interiorReview);
  const calculation=runFrame3DLoadCombinations(model);
  const calculationHTML=calculation.status==='calculated'?exportFrame3DCalculationHTML(model):null;
  const sourceStationDemands=calculation.status==='calculated'?collectFloorSourceStationDemands(model,audit,segmentMap,calculation):null;
  return {format:'tensorarchitect-reviewed-floor-frame-result',schemaVersion:1,projectId:audit.projectId,sourceRevision:audit.sourceRevision,projectSHA256:audit.projectSHA256,previewSHA256:audit.previewSHA256,auditSHA256,engineeringSHA256:await hashJSON(engineering),analysisSHA256:segmentMap?await hashJSON(model):built.results.analysisSHA256,sourceAnalysisSHA256:built.results.analysisSHA256,receivingSHA256:receiving.receivingSHA256,interiorReviewSHA256:review.interiorReview?await hashJSON(review.interiorReview):null,segmentMap,sourceStationDemands,audit,model,buildCoverage:built.results.coverage,buildIssues:built.issues,memberPropertySources:copy(engineering.memberProperties),calculation,calculationHTML,stageCalculated:calculation.status==='calculated',wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
}
