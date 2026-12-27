/** Explicit selected room pairs across levels; no inferred coverage or approval. */
import {checkJSON,hashJSON} from '../production-data.js';
import {measureAuthoredJointCombinedRoomFinishBudget,reviewAuthoredCrossPairOpeningCoverage,UnsupportedAuthoredRoomFinishGeometry} from './authored-room-finish-bridge.js';
import {normalizeBuildingProject} from '../building-project.js';
import {authoringWallFrame} from '../bim-authoring.js';
const require=(ok,m)=>{if(!ok)throw new RangeError(m);};
// Preserve the existing one-pair-per-level contract for MEP consumers.
export async function measureAuthoredMultilevelFinish(input,options){
 return measurePairs(input,options,false);
}
// Reviewed architectural delivery may explicitly select independent same-level pairs.
export async function measureAuthoredIndependentRoomPairs(input,options){
 return measurePairs(input,options,true);
}
// Explicit diagnostic mode for one independent pair per level. A blocked
// pair contributes no rows or subtotal; the selected scope remains incomplete.
export async function measureAuthoredMultilevelFinishPartial(input,options){
 return measurePairs(input,options,false,true);
}
// Diagnostic opt-in for explicitly disjoint wall-host claims, including same-level pairs.
export async function measureAuthoredIndependentRoomPairsPartial(input,options){
 return measurePairs(input,options,true,true);
}
// Diagnostic opt-in for explicitly reconciled connected components of room pairs.
export async function measureAuthoredConnectedRoomPairsPartial(input,options){
 return measurePairs(input,options,true,true,true);
}
async function measurePairs(input,options,allowIndependentPairs,allowPartial=false,allowConnected=false){
 checkJSON(input);checkJSON(options);input=structuredClone(input);options=structuredClone(options);
 require(Object.keys(options).sort().join(' ')==='expectedProjectSHA256 expectedRevision pairs','unexpected multilevel options');
 const sha=await hashJSON(input),p=normalizeBuildingProject(input);
 require(options.expectedProjectSHA256===sha&&options.expectedRevision===p.revision,'stale project');
 require(Array.isArray(options.pairs)&&options.pairs.length>0&&options.pairs.length<=20,'explicit bounded pairs required');
 const rooms=new Set(),doors=new Set(),levels=new Set(),expectedLevels=[],hosts=new Map(),crossHosts=new Set();let currency;
 for(const pair of options.pairs){
  require(Array.isArray(pair.rooms)&&pair.rooms.length===2&&!doors.has(pair.openingId),'duplicate door or invalid pair');doors.add(pair.openingId);
  const selected=pair.rooms.map(o=>{require(o.expectedRevision===p.revision&&o.expectedProjectSHA256===sha&&!rooms.has(o.spaceId),'stale or repeated room');rooms.add(o.spaceId);currency??=o.currency;require(o.currency===currency,'mixed currencies');return p.bim.authoring.rooms.find(r=>r.id===o.spaceId);});
  require(selected.every(Boolean)&&selected[0].levelId===selected[1].levelId,'rooms must share level');require(allowIndependentPairs||!levels.has(selected[0].levelId),'one selected room pair per level; reconcile before expanding scope');levels.add(selected[0].levelId);expectedLevels.push(selected[0].levelId);
  // Diagnostic isolation cannot bypass source identity or explicit shared
  // host selection checks. Actual face geometry/coverage remains unverified
  // for a blocked pair; never infer coverage from these declarations.
  if(allowPartial){
   const a=p.bim.authoring,opening=a.openings.find(o=>o.id===pair.openingId),wall=a.walls.find(w=>w.id===opening?.wallId);
   const phase=o=>p.bim.assignments.find(v=>v.objectId===o.id)?.phase??o.phase??'new';
   require(opening?.kind==='door'&&wall&&phase(opening)!=='demolished'&&phase(wall)!=='demolished','explicit shared door and active host required');
   require(wall.levelId===selected[0].levelId,'shared door on selected level required');
   require(a.openings.filter(o=>o.wallId===wall.id).length===1,'only one opening on shared host supported');
   const faces=pair.rooms.map(room=>Array.isArray(room.selections)?room.selections.filter(s=>s.wallId===wall.id):[]);
   require(faces.every(f=>f.length===1&&['left','right'].includes(f[0].side))&&faces[0][0].side!==faces[1][0].side,'explicit opposite shared host selections required');
  }
  // Distinct pairs may share an internal host only on opposite
  // explicitly selected faces. Full measured host coverage is checked below.
  if(allowIndependentPairs)for(const room of pair.rooms){
   require(Array.isArray(room.selections),'explicit wall selections required');
   for(const s of room.selections){
    const claims=hosts.get(s.wallId)??[];
    if(claims.some(c=>c.pairId!==pair.openingId)){
     require(!allowPartial||allowConnected,'diagnostic cross-pair wall host requires strict reconciliation: '+s.wallId);
     const w=p.bim.authoring.walls.find(w=>w.id===s.wallId);
     require(claims.length===1&&w?.kind==='internal'&&w.levelId===selected[0].levelId&&['left','right'].includes(s.side)&&['left','right'].includes(claims[0].side)&&claims[0].side!==s.side,'cross-pair wall host requires reconciliation: '+s.wallId);
     const openingIds=p.bim.authoring.openings.filter(o=>o.wallId===w.id).map(o=>o.id);
     const explicit=ids=>Array.isArray(ids)&&ids.length===openingIds.length&&new Set(ids).size===ids.length&&openingIds.every(id=>ids.includes(id));
     require(explicit(claims[0].revealIds)&&explicit(s.revealDetails?.map(d=>d.openingId)),'cross-pair wall host requires explicit opening allocation: '+s.wallId);
     crossHosts.add(s.wallId);
    }
    require(!crossHosts.has(s.wallId)||claims.length===1,'cross-pair wall host requires reconciliation: '+s.wallId);
    claims.push({pairId:pair.openingId,spaceId:room.spaceId,side:s.side,revealIds:s.revealDetails?.map(d=>d.openingId)});hosts.set(s.wallId,claims);
   }
  }
 }
 const results=[],blockedPairs=[],resultByPair=new Map();
 for(const [i,pair] of options.pairs.entries()){
  let r;
  try{r=await measureAuthoredJointCombinedRoomFinishBudget(input,pair);}
  catch(error){
   if(!allowPartial||!(error instanceof UnsupportedAuthoredRoomFinishGeometry)||!pair.rooms.some(o=>o.spaceId===error.roomId))throw error;
   blockedPairs.push({openingId:pair.openingId,levelId:expectedLevels[i],roomIds:pair.rooms.map(o=>o.spaceId),blockedRoomId:error.roomId,reason:'unsupported-room-profile',message:error.message});continue;
  }
  require(r.projectSHA256===sha&&r.projectRevision===p.revision&&r.levelId===expectedLevels[i],'result identity mismatch');results.push(r);resultByPair.set(pair.openingId,r);
 }
 // Propagate a typed geometry refusal through explicit shared-host dependencies.
 // Keep successful measurements available for strict checks on every fully measured
 // host, even within a blocked component, but do not publish their rows or totals.
 const blockedIds=new Set(blockedPairs.map(p=>p.openingId)),blockedCrossPairWallIds=[];
 if(allowConnected){
  let changed=true;
  while(changed){
   changed=false;
   for(const id of crossHosts){
    const [a,b]=hosts.get(id).map(c=>c.pairId);
    if(blockedIds.has(a)===blockedIds.has(b))continue;
    const dependencyOpeningId=blockedIds.has(a)?a:b,openingId=blockedIds.has(a)?b:a;
    const i=options.pairs.findIndex(p=>p.openingId===openingId);
    blockedIds.add(openingId);changed=true;
    blockedPairs.push({openingId,levelId:expectedLevels[i],roomIds:options.pairs[i].rooms.map(o=>o.spaceId),reason:'dependent-shared-host',dependencyOpeningId,wallId:id,message:'Shared-host component contains an unmeasured pair'});
   }
  }
  for(const id of crossHosts)if(hosts.get(id).some(c=>blockedIds.has(c.pairId)))blockedCrossPairWallIds.push(id);
 }
 // Check the real measured wall intervals, not merely user-declared sides.
 const crossPairOpeningCoverage=[];
 for(const id of crossHosts){
  if(allowConnected&&hosts.get(id).some(c=>!resultByPair.has(c.pairId)))continue;
  const w=p.bim.authoring.walls.find(w=>w.id===id),length=authoringWallFrame(w,p.bim.authoring).length;
  const faces=results.flatMap(r=>r.measurements.flatMap(m=>m.rooms.flatMap(q=>q.wall.details.filter(d=>d.wallId===id).map(d=>({spaceId:q.wall.spaceId,...d})))));
  const claims=hosts.get(id),eps=1e-8;
  require(faces.length===2&&new Set(faces.map(f=>f.side)).size===2&&claims.every(c=>faces.some(f=>f.spaceId===c.spaceId&&f.side===c.side))&&faces.every(f=>Math.abs(f.hostFromM)<=eps&&Math.abs(f.hostToM-length)<=eps),'cross-pair wall host requires full opposite-face coverage: '+id);
  const openingIds=p.bim.authoring.openings.filter(o=>o.wallId===id).map(o=>o.id);
  require(faces.every(f=>f.openings.length===openingIds.length&&openingIds.every(o=>f.openings.some(x=>x.openingId===o))),'cross-pair opening identity mismatch: '+id);
  const walls=results.flatMap(r=>r.measurements.flatMap(m=>m.rooms.map(q=>q.wall))).filter(q=>claims.some(c=>c.spaceId===q.spaceId));
  for(const openingId of openingIds){
   const receipt=reviewAuthoredCrossPairOpeningCoverage(input,openingId,walls);
   require(receipt.coverageComplete,'cross-pair opening reveal gap or overlap: '+openingId);
   if(!blockedCrossPairWallIds.includes(id))crossPairOpeningCoverage.push({wallId:id,openingId,stats:receipt.stats,rows:receipt.rows,coverageComplete:true});
  }
 }
 if(allowConnected){
  const retained=options.pairs.filter(p=>!blockedIds.has(p.openingId)).map(p=>resultByPair.get(p.openingId));
  results.splice(0,results.length,...retained);
 }
 const lines=results.flatMap(r=>r.lines.map(l=>({...l,levelId:r.levelId}))),knownSubtotal=results.reduce((n,r)=>n+r.knownSubtotal,0);
 require(Number.isFinite(knownSubtotal),'nonfinite total');
 return {projectId:p.id,projectRevision:p.revision,projectSHA256:sha,optionsSHA256:await hashJSON(options),currency,...(crossPairOpeningCoverage.length?{crossPairOpeningCoverage}:{}),selectedLevels:[...levels],selectedRooms:[...rooms],results,lines,knownSubtotal,selectedScopeTotal:blockedPairs.length===0&&results.every(r=>r.coordinatedSelectedScopeTotal!==null)?knownSubtotal:null,...(allowPartial?{blockedPairs,measuredLevels:[...new Set(results.map(r=>r.levelId))],measurementComplete:blockedPairs.length===0}:{}),...(allowConnected?{blockedCrossPairWallIds,measuredRooms:results.flatMap(r=>r.measurements.map(m=>m.rooms[0].wall.spaceId))}:{}),wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:allowConnected?'Diagnostic shared-host connected components; blocked component rows omitted, no whole-building coverage or approval.':allowPartial?(allowIndependentPairs?'Diagnostic explicitly disjoint pair wall-host claims; blocked pairs omitted entirely; no whole-building coverage or approval.':'Diagnostic independent floor pairs; blocked pairs omitted entirely; no whole-building coverage or approval.'):crossHosts.size?'Explicit room pairs with full opposite faces of internal cross-pair hosts with explicit complete opening allocation; other cross-pair hosts require reconciliation; no whole-building coverage inference or installed finishes.':allowIndependentPairs&&results.length>levels.size?'Explicit independent room pairs; cross-pair wall hosts require reconciliation; no whole-building coverage inference or installed finishes.':'One explicit selected room pair per level only; no whole-building coverage inference or installed finishes.'};
}
