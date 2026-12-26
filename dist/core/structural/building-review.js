/** Current building inventory + optional, explicitly reviewed, coupled static calculation.
 * Keep all live objects in the denominator, even with a partial frame selection.
 * No geometry-based support, room assignment, load or section defaults.
 */
import {listBimObjects} from '../bim-model.js';
import {PRODUCTION_FORMAT,createDesignProduction,normalizeDesignProduction} from '../design-production.js';
import {previewStructuralWorkflow,buildStructuralObjectMap,buildStructuralObjectConnectivityReview} from '../project-structural-workflow.js';
import {checkJSON,plain,hashJSON,rows,text,choice,csv} from '../production-data.js';
import {isSolverExcludedSourceCandidate} from '../structural-design.js';
import {runReviewedFloorCoupledFromConditions} from './reviewed-floor-coupled.js';
import {buildCrossLevelTransfer} from './cross-level-transfer.js';
import {reviewBuildingModal} from './building-modal-review.js';
import {checkSlabPenetrations} from '../mep-layout/slab-penetration.js';
import {checkRectangularPenetrations} from '../mep-layout/rectangular-penetration.js';
import {reviewGlobalWrench,summarizeStoreyCutReview} from './global-wrench-review.js';
import {replayRcMultiSurfaceFrame,rcMultiSurfaceActionsCSV} from '../structural-detailing/rc-multi-surface-frame-replay.js';
import {selectRcMultiSurfaceHoops,rcMultiSurfaceHoopCSV} from '../structural-detailing/rc-multi-surface-hoop-candidate.js';

const fail=message=>{throw new RangeError(message)};
const byId=items=>new Map(items.map(o=>[o.id,o]));
const live=o=>o.phase!=='demolished';
const frame=o=>o.category==='column'||o.category==='beam';
const sum=values=>values.reduce((s,v)=>s+v,0);
const dependents=['wall-mesh','lintel-and-jambs','load-transfer','coupled-combinations','member-checks','drawings-and-quantities'];

// Independent global Z force check: integrate uniform Q4 pressures using the two
// diagonals, never the solver's quadrature or assembled load vector. Count a
// shared DOF reaction once, including soil already in frame reactions.
function caseReview({id,request,result},joint){
  const m=request.model;
  const loads=m.frame.loadCases[0].nodalLoads.map(l=>l.forces[2]);
  for(const w of m.walls)for(const n of w.model.nodes)loads.push(n.force[1]);
  for(const p of m.plates){
    const points=byId(p.model.nodes);
    for(const e of p.model.elements){
      const [a,b,c,d]=e.nodeIds.map(i=>points.get(i));
      const area=((c.xM-a.xM)*(d.yM-b.yM)-(c.yM-a.yM)*(d.xM-b.xM))/2;
      loads.push(-area*e.pressurePa);
    }
  }
  const reactions=result.frameNodes.map(n=>n.reaction[2]);
  const parts=byId([...m.plates,...m.walls]);
  for(const s of result.surfaces){
    const tied=new Set(s.connections.map(c=>c.surfaceNodeId));
    const original=byId(parts.get(s.id).model.nodes),z=s.type==='plate'?0:1;
    for(const n of s.nodes)if(!tied.has(n.id)&&original.get(n.id).fixed[z]){
      reactions.push((z===0?-1:1)*n.localResidual[z]);
    }
  }
  const appliedZN=sum(loads),reactionZN=sum(reactions),verticalErrorN=appliedZN+reactionZN;
  const scale=Math.max(1e-30,sum(loads.map(Math.abs))+sum(reactions.map(Math.abs)));
  const relativeVerticalError=Math.abs(verticalErrorN)/scale;
  if(!Number.isFinite(relativeVerticalError)||relativeVerticalError>1e-8)fail('Independent vertical balance failed for '+id);
  return {id,modelSHA256:result.modelSHA256,appliedZN,reactionZN,verticalErrorN,relativeVerticalError,
    peakFrameTranslationM:Math.max(...result.frameNodes.map(n=>Math.hypot(...n.displacement.slice(0,3)))),
    minFootingCornerPressurePa:result.footings.length?Math.min(...result.footings.flatMap(f=>f.pressurePa)):null,
    independentGlobalWrench:reviewGlobalWrench(m,result),
    storeyCutReview:summarizeStoreyCutReview(id,result,joint),
    execution:result.execution};
}

/** Complete live-object coverage, without treating missing RC mappings as zero steel.
 * Existing replay only demonstrates simultaneous discrete sectional equilibrium. */
export function summarizeBuildingRcCoverage(structuralObjects,replay){
  const selected=new Map(),omitted=new Set(replay.omittedMemberIds);
  for(const m of replay.members){
    if(selected.has(m.memberId)||omitted.has(m.memberId))fail('Ambiguous RC member coverage');
    selected.set(m.memberId,m);
  }
  const seen=new Set(),covered=structuralObjects.filter(live).map(o=>{
    const row={objectId:o.objectId,levelId:o.levelId,category:o.category,analysisId:o.analysisId};
    if(!frame(o))return {...row,status:'outside-frame-rc-scope',actionCount:0};
    if(!o.analysisId)return {...row,status:'unrepresented-frame-object',actionCount:0};
    if(seen.has(o.analysisId))fail('Duplicate BIM frame binding in RC book');
    seen.add(o.analysisId);
    const m=selected.get(o.analysisId);
    if(!m){
      if(!omitted.has(o.analysisId))fail('Unknown frame analysis ID in RC book');
      return {...row,status:'missing-section-mapping',actionCount:0};
    }
    if(m.objectId!==o.objectId||m.materialId===undefined||m.sectionId===undefined)fail('RC book member identity mismatch');
    if(!m.actions.length)fail('Missing RC actions');
    return {...row,sectionId:m.sectionId,materialId:m.materialId,sectionSHA256:m.sectionSHA256,
      status:m.actions.every(a=>a.sectionalCheck.converged===true)?'discrete-equilibrium-witnesses':'section-equilibrium-not-demonstrated',
      actionCount:m.actions.length};
  });
  if(seen.size!==selected.size+omitted.size||[...selected.keys(),...omitted].some(k=>!seen.has(k)))fail('RC replay inventory differs from current BIM');
  return covered;
}

export async function buildBuildingRcBook(coupled,structuralObjects,review){
  plain(review,['expectedCombinationResultSHA256','members','hoopReview'],'Building RC review');
  if(!coupled||review.expectedCombinationResultSHA256!==coupled.combinationResultSHA256)fail('Stale or absent building RC combination result');
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,
    combinationRequest:coupled.combinationRequest,expectedCombinationInputSHA256:coupled.combinationInputSHA256,
    expectedCombinationResultSHA256:coupled.combinationResultSHA256,members:review.members};
  const replay=await replayRcMultiSurfaceFrame(replayRequest);
  if(replay.sourceRevision!==coupled.sourceRevision||replay.sourceModelSHA256!==coupled.projectSHA256||
      replay.combinationInputSHA256!==coupled.combinationInputSHA256||replay.combinationResultSHA256!==coupled.combinationResultSHA256)
    fail('Building RC replay source mismatch');
  const coverage=summarizeBuildingRcCoverage(structuralObjects,replay);
  const actionsCSV=rcMultiSurfaceActionsCSV(replay);
  const coverageCSV=csv([['objectId','levelId','category','analysisId','status','actionCount','sectionId','materialId','sectionSHA256'],
    ...coverage.map(o=>[o.objectId,o.levelId,o.category,o.analysisId,o.status,o.actionCount,o.sectionId,o.materialId,o.sectionSHA256])]);
  const replaySHA256=await hashJSON(replay);
  let hoopOutput={};
  if(Object.hasOwn(review,'hoopReview')){
    const q=plain(review.hoopReview,['expectedReplaySHA256','members','coverageMode'],'Building hoop review');
    if(q.expectedReplaySHA256!==replaySHA256)fail('Stale building hoop replay result');
    const hoopCandidate=await selectRcMultiSurfaceHoops({format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,
      replayRequest,expectedReplaySHA256:replaySHA256,members:q.members,
      ...(Object.hasOwn(q,'coverageMode')?{coverageMode:q.coverageMode}:{})});
    const selected=new Map(hoopCandidate.members.map(m=>[m.memberId,m]));
    const hoopCoverage=coverage.map(o=>{
      const m=['beam','column'].includes(o.category)?selected.get(o.analysisId):null;
      if(m&&m.objectId!==o.objectId)fail('Hoop coverage host mismatch');
      return {objectId:o.objectId,levelId:o.levelId,category:o.category,analysisId:o.analysisId,
        status:m?m.status:o.status,ringCount:m?m.rings.length:null,
        nominalMassKg:m&&m.status==='conditional-nominal-candidate'?m.totalNominalMassKg:null};
    });
    hoopOutput={hoopCandidate,hoopCSV:rcMultiSurfaceHoopCSV(hoopCandidate),hoopCoverage,
      hoopCoverageCSV:csv([['objectId','levelId','category','analysisId','status','ringCount','nominalMassKg'],
        ...hoopCoverage.map(o=>[o.objectId,o.levelId,o.category,o.analysisId,o.status,o.ringCount,o.nominalMassKg])])};
  }
  const payload={sourceRevision:replay.sourceRevision,projectSHA256:replay.sourceModelSHA256,
    combinationResultSHA256:replay.combinationResultSHA256,replayRequestSHA256:await hashJSON(replayRequest),
    replaySHA256,replay,coverage,actionsCSV,coverageCSV,...hoopOutput,
    engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false,quantityRelease:false};
  return {...payload,rcBookSHA256:await hashJSON(payload)};
}

/** Optional coordination evidence; screening and modeled clearance never admit
 * a structural penetration or create an analysis connection. Geometry replay
 * reuses the existing MEP slab kernels against this exact project. */
export async function reviewServiceOpenings(project,objects,projectSHA256,requests){
  if(await hashJSON(project)!==projectSHA256)fail('Stale service opening project');
  const model=byId(objects),seen=new Set(),result=[];
  const services=['pipe','duct','cabletray'],hosts=['beam','column','wall','slab','foundation','roof'];
  const boundsValid=b=>b&&Array.isArray(b.min)&&Array.isArray(b.max)&&b.min.length===3&&b.max.length===3&&
    b.min.every((v,i)=>Number.isFinite(v)&&Number.isFinite(b.max[i])&&v<=b.max[i]);
  for(const q of rows(requests,'service opening review',200)){
    plain(q,['projectSHA256','serviceId','hostId','routeSource','depthSource','sectionSource','hostSource','crossing'],'service opening');
    if(q.projectSHA256!==projectSHA256)fail('Stale service opening evidence');
    const s=model.get(q.serviceId),h=model.get(q.hostId);
    if(!s||!h||!live(s)||!live(h)||!services.includes(s.category)||!hosts.includes(h.category)||
       !s.buildingId||s.buildingId!==h.buildingId)fail('Invalid service opening service or host');
    const key=JSON.stringify([s.id,h.id]);if(seen.has(key))fail('Duplicate service opening');seen.add(key);
    const source=(v,label)=>v==null?null:text(v,label,4000);
    const routeSource=source(q.routeSource,'route source'),depthSource=source(q.depthSource,'depth source'),
      sectionSource=source(q.sectionSource,'section source'),hostSource=source(q.hostSource,'host source');
    const projectedOverlapM2=boundsValid(s.bounds)&&boundsValid(h.bounds)?
      [0,1].reduce((a,i)=>a*Math.max(0,Math.min(s.bounds.max[i],h.bounds.max[i])-Math.max(s.bounds.min[i],h.bounds.min[i])),1):null;
    const missing=[];
    if(!routeSource)missing.push('route-source');
    if(!depthSource)missing.push('route-depth-source');
    if(!sectionSource)missing.push('route-section-source');
    if(!hostSource)missing.push('host-association-source');
    if(isSolverExcludedSourceCandidate(s)||isSolverExcludedSourceCandidate(h))missing.push('source-candidate-excluded');
    if(h.category!=='slab'||s.source!=='bim'||h.source!=='bim')missing.push('unsupported-modeled-crossing');
    if(q.crossing==null)missing.push('explicit-crossing-conditions');
    else{
      const serviceKey=s.category==='pipe'?'pipeId':'segmentId';
      if(q.crossing[serviceKey]!==s.id||q.crossing.slabId!==h.id)fail('Service crossing ID mismatch');
      if(q.crossing.geometrySource!==routeSource)fail('Service crossing route source mismatch');
    }
    let modeledClearance=null,geometryFailure=null;
    if(!missing.length){
      const request={project,expectedProjectSHA256:projectSHA256,crossings:[q.crossing]};
      try{
        const checked=await (s.category==='pipe'?checkSlabPenetrations(request):checkRectangularPenetrations(request));
        modeledClearance={inputsSHA256:checked.inputsSHA256,scopeClear:checked.scopeClear,check:checked.checks[0]};
      }catch(e){
        // Invalid/unsupported geometry must never be promoted to a penetration.
        if(!(e instanceof RangeError||e instanceof TypeError))throw e;
        geometryFailure=e.message;
      }
    }
    result.push({serviceId:s.id,hostId:h.id,serviceLevelId:s.levelId,hostLevelId:h.levelId,
      projectSHA256,routeSource,depthSource,sectionSource,hostSource,
      projectionStatus:projectedOverlapM2===null?'unavailable':projectedOverlapM2>0?'bounds-overlap-candidate':'bounds-no-positive-area',
      projectedOverlapM2,hostAssociationStatus:hostSource?'declared-review-association':'unconfirmed',
      missing,modeledClearance,geometryFailure,physicalPenetrationAdmitted:false,loadTransferVerified:false,
      solverEligibilityChanged:false,engineeringApproved:false});
  }
  return result;
}

function roomInterfaces(objects,openings,links,projectSHA256){
  const rooms=objects.filter(o=>live(o)&&o.category==='space').map(o=>{
    const wallIds=[...new Set([...(o.boundary??[]),...(o.holeBoundaries??[]).flat()].map(e=>e.wallId))];
    return {roomId:o.id,levelId:o.levelId,boundaryWallIds:wallIds,
      boundaryOpeningIds:openings.filter(v=>live(v)&&wallIds.includes(v.hostId)).map(v=>v.objectId),
      associations:[],loadTransferVerified:false};
  });
  const current=byId(objects),seen=new Set();
  for(const l of rows(links,'room links',3600)){
    plain(l,['projectSHA256','roomId','objectId','source','status','role'],'room link');
    if(l.projectSHA256!==projectSHA256)fail('Stale room link');
    const room=rooms.find(r=>r.roomId===l.roomId),o=current.get(l.objectId);
    if(!room||!o||!live(o)||o.category==='space'||o.levelId!==room.levelId)fail('Missing or cross-level room association');
    const role=text(l.role,'room association role',160),key=JSON.stringify([l.roomId,l.objectId,role]);
    if(seen.has(key))fail('Duplicate room association');
    seen.add(key);
    room.associations.push({objectId:l.objectId,role,status:choice(l.status,['provisional','confirmed'],'association status'),
      source:text(l.source,'room association source',4000)});
  }
  return rooms;
}

function hostedOpenings(project,objects,geometry){
  const base=byId(project.openings),verified=new Set((geometry?.wallBindings??[]).flatMap(w=>w.openings.map(o=>o.objectId)));
  return objects.filter(o=>o.category==='window'||o.category==='door').map(o=>{
    const d=o.source==='base'?base.get(o.id):o.dimensions;
    return {objectId:o.id,source:o.source,phase:o.phase,levelId:o.levelId,category:o.category,hostId:o.hostId??d.wallId,
      offsetM:d.offset,sillM:d.sill,widthM:d.width,heightM:d.height,areaM2:d.width*d.height,
      meshMatched:verified.has(o.id),lintelVerified:false,reviewOnChange:live(o)?dependents.slice():[]};
  });
}

function floorRows(p,objects,review){
  return p.levels.map(level=>{
    const {id:levelId,buildingId,elevation,height}=level;
    const active=objects.filter(o=>live(o)&&o.levelId===levelId);
    const ordered=p.levels.filter(l=>l.buildingId===buildingId).sort((a,b)=>a.elevation-b.elevation);
    const next=ordered[ordered.indexOf(level)+1];
    const grids=(p.bim?.authoring?.grids??[]).filter(g=>g.buildingId===buildingId);
    const explicitPlates=active.filter(o=>o.category==='slab'&&o.source!=='base');
    const counts=Object.fromEntries(['beam','column','wall','slab','roof','foundation'].map(k=>[k,active.filter(o=>o.category===k).length]));
    const checks=[];
    if(!grids.length)checks.push('grid-source-unavailable');
    if(!review?.auditInput.expectedBeams.some(b=>b.levelId===levelId))checks.push('expected-beam-layout-unverified');
    if(!counts.beam)checks.push('no-live-beam-object');
    if(!explicitPlates.length)checks.push('no-explicit-floor-plate');
    const gap=next?next.elevation-elevation-height:null;
    if(gap!==null&&Math.abs(gap)>1e-8)checks.push(gap>0?'level-gap':'level-overlap');
    return {levelId,buildingId,elevationM:elevation,heightM:height,nextLevelId:next?.id??null,gapToNextM:gap,
      gridIds:grids.map(g=>g.id),liveCounts:counts,explicitSlabIds:explicitPlates.map(o=>o.objectId),
      unrepresentedObjectIds:active.filter(o=>!o.analysisId).map(o=>o.objectId),checks};
  });
}

function mappingChecks(o,analysisId,ends){
  if(!live(o))return [];
  if(analysisId)return o.category==='foundation'?['geotechnical-contact-and-capacity']:
    frame(o)?['member-design']:['physical-interface-and-design'];
  if(isSolverExcludedSourceCandidate(o))return ['source-candidate-excluded','structural-role-and-geometry'];
  if(frame(o)){
    const checks=['material-and-effective-section','load-transfer'];
    if(!ends.length)checks.push('supported-frame-axis-and-selection');
    if(!ends.length||ends.some(n=>!n.connectionSource))checks.push('joint-definition');
    if(!ends.length||ends.some(n=>!n.supportSource))checks.push('six-dof-declaration');
    return checks;
  }
  if(o.category==='foundation')return ['footing-reference-and-node','soil-and-contact-basis'];
  if(o.category==='roof')return ['roof-model-and-load-transfer'];
  return ['structural-role','material-and-mesh','openings-and-connections','surface-loading'];
}

async function structuralRows(p,inventory,preview,objects,openings,connectivity,supports,geometry){
  const bindings=new Map();
  if(geometry)for(const [key,field] of [['memberBindings','memberId'],['wallBindings','wallId'],['plateBindings','plateId'],['footingBindings','footingId']]){
    for(const b of geometry[key]){
      if(!b[field]||bindings.has(b.objectId))fail('Ambiguous structural binding '+b.objectId);
      bindings.set(b.objectId,b[field]);
    }
  }
  const candidates=new Map(preview.candidates.map(c=>[c.objectId,c]));
  const draft=new Map(preview.geometryDraft.memberAssignments.map(v=>[v.objectId,v]));
  const reviewed=new Map((connectivity?.objects??[]).map(v=>[v.objectId,v.ends]));
  const model=byId(objects),levels=byId(p.levels),buildings=byId(p.buildings),baseWalls=byId(p.walls);
  const sourceByNode=new Map((supports??[]).map(v=>[v.nodeId,v]));
  const rows=[];
  for(const entry of inventory.objects){
    const o=model.get(entry.objectId),level=levels.get(o.levelId),b=buildings.get(level.buildingId);
    const candidate=candidates.get(o.id),assignment=draft.get(o.id),analysisId=bindings.get(o.id)??null;
    const ends=assignment?['from','to'].map((end,i)=>{
      const n=reviewed.get(o.id)?.[i],support=sourceByNode.get(n?.nodeId);
      return {end,endpointId:assignment[end],positionM:i?candidate.axis.end:candidate.axis.start,
        nodeId:n?.connectionSource?n.nodeId:null,connectionSource:n?.connectionSource??null,
        supportSource:support?.source??null,restraints:support?.restraints??null};
    }):[];
    const hosted=openings.filter(v=>v.hostId===o.id);
    const originM=[b.x,b.y,level.elevation];
    // Legacy inventory digests alone omit the geometry of hosted wall openings.
    // Keep this local dependency digest independent of unrelated project edits.
    const dependencySHA256=await hashJSON({objectSHA256:entry.objectSHA256,originM,
      materialId:o.materialId,dimensions:o.dimensions??null,frame:o.frame??null,
      baseWall:baseWalls.get(o.id)??null,bounds:o.bounds,
      openings:hosted.map(({meshMatched,reviewOnChange,lintelVerified,...definition})=>definition)});
    rows.push({objectId:o.id,levelId:o.levelId,category:o.category,phase:o.phase,source:o.source,
      previewStatus:entry.analysisStatus,previewReason:entry.exclusionReason,
      materialId:o.materialId,sourceExcluded:isSolverExcludedSourceCandidate(o),dependencySHA256,
      originM,boundsM:o.bounds,axis:candidate?.axis??null,ends,analysisId,
      openingIds:hosted.map(v=>v.objectId),holesLocalM:o.geometry?.holes??null,
      transverseBores:o.geometry?.transverseBores??null,checks:mappingChecks(o,analysisId,ends)});
  }
  if(geometry){
    const expected=geometry.coverage.unrepresentedOrUnverifiedObjects.map(o=>o.objectId).sort();
    const omitted=rows.filter(o=>live(o)&&!o.analysisId).map(o=>o.objectId).sort();
    if(rows.filter(o=>live(o)&&o.analysisId).length!==bindings.size||
       JSON.stringify(expected)!==JSON.stringify(omitted))fail('Coupled coverage disagrees with BIM inventory');
  }
  return rows;
}

/** Accept an existing production workspace or a bare tensorarchitect-building.
 * Without a packet, this is an inventory. With review alone the existing
 * topology audit returns the digest needed by the reviewed conditions entry.
 * Partial/mixed calculation packets cannot produce solved status.
 */
export async function buildBuildingReview(input,packet={}){
  input=structuredClone(checkJSON(input));packet=structuredClone(checkJSON(packet));
  plain(packet,['review','conditions','geometrySources','roomLinks','crossLevel','rcReview','serviceOpeningReview','modalReview'],'building review packet');
  const workspace=input.format===PRODUCTION_FORMAT?normalizeDesignProduction(input):createDesignProduction({project:input});
  const p=workspace.project;
  if(!p)fail('Current BIM required');
  const objects=listBimObjects(p),review=packet.review;
  if(review!==undefined)plain(review,['objectIds','auditInput','expectedAuditSHA256'],'frame review');
  const wantsSolve=Object.hasOwn(packet,'conditions')||Object.hasOwn(packet,'geometrySources');
  if(wantsSolve&&(!review||!packet.conditions||!packet.geometrySources))fail('Complete reviewed calculation packet required');
  const overLimit=!review&&objects.filter(o=>live(o)&&frame(o)).length>400;
  const preview=await previewStructuralWorkflow(workspace,review?{objectIds:review.objectIds}:overLimit?{objectIds:[]}:{});
  const inventory=await buildStructuralObjectMap(workspace,preview);
  const projectSHA256=inventory.project.sha256;
  let connectivity=null,coupled=null;
  if(review){
    const r=await buildStructuralObjectConnectivityReview(workspace,preview,inventory,review.auditInput);
    connectivity=r.connectivity;
    if(Object.hasOwn(review,'expectedAuditSHA256')&&review.expectedAuditSHA256!==connectivity.auditSHA256)
      fail('Stale reviewed topology digest');
  }
  if(wantsSolve){
    const blocked=new Set(objects.filter(isSolverExcludedSourceCandidate).map(o=>o.id));
    for(const c of packet.conditions.cases){
      for(const item of [...c.plates,...c.walls,...c.footings])if(blocked.has(item.objectId))
        fail('Excluded source object '+item.objectId);
    }
    coupled=await runReviewedFloorCoupledFromConditions(workspace,review,packet.conditions,packet.geometrySources);
  }
  if(Object.hasOwn(packet,'rcReview')&&!coupled)fail('Building RC review requires current coupled solve');
  if(Object.hasOwn(packet,'modalReview')&&!coupled)fail('Building modal review requires current coupled solve');
  const modalReview=Object.hasOwn(packet,'modalReview')?await reviewBuildingModal(coupled,packet.modalReview,p):null;
  const geometry=coupled?.geometry;
  const openings=hostedOpenings(p,objects,geometry);
  const rooms=roomInterfaces(objects,openings,packet.roomLinks??[],projectSHA256);
  const structuralObjects=await structuralRows(p,inventory,preview,objects,openings,connectivity,review?.auditInput.supports,geometry);
  const rcBook=Object.hasOwn(packet,'rcReview')?await buildBuildingRcBook(coupled,structuralObjects,packet.rcReview):null;
  const loadInterfaces=objects.filter(o=>live(o)&&['equipment','covering','pipe','duct','cabletray','stair'].includes(o.category))
    .map(o=>({objectId:o.id,category:o.category,levelId:o.levelId,
      roomReference:o.category==='covering'?o.properties.find(v=>v.name==='RoomId')?.value??null:null,
      checks:['load-and-support-source',...(['pipe','duct','cabletray'].includes(o.category)?['penetration-and-trimming']:[])]}));
  const missing=[
    ...(!coupled?[{owner:'structure',needs:['model-assignments','load-cases-and-combinations','surface-and-foundation-basis']}]:[]),
    ...(!review?[{owner:'structure',needs:['node-groups','six-dof-records','expected-spans','geometry-tolerance']}]:[]),
    ...(overLimit?[{owner:'structure',needs:['explicit-frame-selection-within-400-member-limit']}]:[]),
    {owner:'structure',needs:['basement-and-boundary-review','stability-seismic-and-design-checks']},
    {owner:'geotechnical',needs:['founding-level-soil-and-capacity-review']},
    {owner:'architecture-and-structure',needs:['room-supports-lintels-and-finish-load-review']},
    {owner:'building-services-and-structure',needs:['equipment-load-and-opening-review']}
  ];
  const result={format:'tensorarchitect-building-structural-review',schemaVersion:1,project:inventory.project,
    workspaceRevision:workspace.revision,packetSHA256:await hashJSON(packet),
    units:{coordinates:'m',forces:'N',moments:'N m',pressure:'Pa',rotation:'rad',up:'+Z'},
    stage:coupled?'calculated-selected-static':review?'topology-review':'inventory',
    previewSHA256:preview.previewSHA256,objectMapSHA256:inventory.mapSHA256,
    previewIssues:preview.issues,geometryDraft:preview.geometryDraft,selection:preview.selection,
    grids:p.bim?.authoring?.grids??[],floors:floorRows(p,structuralObjects,review),
    coverage:{...inventory.coverage,analysisObjects:structuralObjects.filter(o=>o.analysisId).length,
      unrepresentedLiveObjects:structuralObjects.filter(o=>live(o)&&!o.analysisId).length,
      liveOpenings:openings.filter(live).length,matchedOpenings:openings.filter(o=>o.meshMatched).length},
    structuralObjects,openings,rooms,loadInterfaces,missing,connectivity,
    ...(Object.hasOwn(packet,'serviceOpeningReview')?{serviceOpeningReview:await reviewServiceOpenings(p,objects,projectSHA256,packet.serviceOpeningReview)}:{}),
    ...(Object.hasOwn(packet,'crossLevel')?{crossLevelTransfer:buildCrossLevelTransfer(p.levels,structuralObjects,projectSHA256,packet.crossLevel)}:{}),
    calculationBook:coupled?{combinationResultSHA256:coupled.combinationResultSHA256,
      cases:coupled.combinations.results.map(c=>caseReview(c,coupled.jointBalanceCases.find(j=>j.combinationId===c.id))),
      ...(rcBook?{rcBook}:{}),...(modalReview?{modalReview}:{})}:null,coupled,
    wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
  return {...result,reviewSHA256:await hashJSON(result)};
}

