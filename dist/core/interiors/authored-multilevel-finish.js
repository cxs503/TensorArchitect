/** Explicit selected room pairs across levels; no inferred coverage or approval. */
import {checkJSON,hashJSON} from '../production-data.js';
import {measureAuthoredJointCombinedRoomFinishBudget} from './authored-room-finish-bridge.js';
import {normalizeBuildingProject} from '../building-project.js';
const require=(ok,m)=>{if(!ok)throw new RangeError(m);};
// Preserve the existing one-pair-per-level contract for MEP consumers.
export async function measureAuthoredMultilevelFinish(input,options){
 return measurePairs(input,options,false);
}
// Reviewed architectural delivery may explicitly select independent same-level pairs.
export async function measureAuthoredIndependentRoomPairs(input,options){
 return measurePairs(input,options,true);
}
async function measurePairs(input,options,allowIndependentPairs){
 checkJSON(input);checkJSON(options);input=structuredClone(input);options=structuredClone(options);
 require(Object.keys(options).sort().join(' ')==='expectedProjectSHA256 expectedRevision pairs','unexpected multilevel options');
 const sha=await hashJSON(input),p=normalizeBuildingProject(input);
 require(options.expectedProjectSHA256===sha&&options.expectedRevision===p.revision,'stale project');
 require(Array.isArray(options.pairs)&&options.pairs.length>0&&options.pairs.length<=20,'explicit bounded pairs required');
 const rooms=new Set(),doors=new Set(),levels=new Set(),expectedLevels=[],hosts=new Map();let currency;
 for(const pair of options.pairs){
  require(Array.isArray(pair.rooms)&&pair.rooms.length===2&&!doors.has(pair.openingId),'duplicate door or invalid pair');doors.add(pair.openingId);
  const selected=pair.rooms.map(o=>{require(o.expectedRevision===p.revision&&o.expectedProjectSHA256===sha&&!rooms.has(o.spaceId),'stale or repeated room');rooms.add(o.spaceId);currency??=o.currency;require(o.currency===currency,'mixed currencies');return p.bim.authoring.rooms.find(r=>r.id===o.spaceId);});
  require(selected.every(Boolean)&&selected[0].levelId===selected[1].levelId,'rooms must share level');require(allowIndependentPairs||!levels.has(selected[0].levelId),'one selected room pair per level; reconcile before expanding scope');levels.add(selected[0].levelId);expectedLevels.push(selected[0].levelId);
  // Independent pair scopes may coexist on a level; never sum a host shared
  // across pairs without an explicit cross-pair allocation/coverage review.
  if(allowIndependentPairs)for(const room of pair.rooms){
   require(Array.isArray(room.selections),'explicit wall selections required');
   for(const s of room.selections){require(!hosts.has(s.wallId)||hosts.get(s.wallId)===pair.openingId,'cross-pair wall host requires reconciliation: '+s.wallId);hosts.set(s.wallId,pair.openingId);}
  }
 }
 const results=[];for(const pair of options.pairs){const r=await measureAuthoredJointCombinedRoomFinishBudget(input,pair);require(r.projectSHA256===sha&&r.projectRevision===p.revision&&r.levelId===expectedLevels[results.length],'result identity mismatch');results.push(r);}
 const lines=results.flatMap(r=>r.lines.map(l=>({...l,levelId:r.levelId}))),knownSubtotal=results.reduce((n,r)=>n+r.knownSubtotal,0);
 require(Number.isFinite(knownSubtotal),'nonfinite total');
 return {projectId:p.id,projectRevision:p.revision,projectSHA256:sha,optionsSHA256:await hashJSON(options),currency,selectedLevels:[...levels],selectedRooms:[...rooms],results,lines,knownSubtotal,selectedScopeTotal:results.every(r=>r.coordinatedSelectedScopeTotal!==null)?knownSubtotal:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:allowIndependentPairs&&results.length>levels.size?'Explicit independent room pairs; cross-pair wall hosts require reconciliation; no whole-building coverage inference or installed finishes.':'One explicit selected room pair per level only; no whole-building coverage inference or installed finishes.'};
}
