/** Same-revision, single-level room surface budget. No material-volume prices or joint allocation. */
import {checkJSON,plain,rows,hashJSON} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {measureRoomWallFinishBudget} from './room-wall-finish-budget.js';
const EPS=1e-8, MAX_PATCHES=20000;
const fail=m=>{throw new RangeError(m);};
const key=(...v)=>JSON.stringify(v);
function bounds(p){return [0,1,2].map(i=>[Math.min(...p.vertices.map(v=>v[i])),Math.max(...p.vertices.map(v=>v[i]))]);}
function overlap(a,b){return Math.min(a[1],b[1])-Math.max(a[0],b[0]);}
function sharedArea(a,b){
  const A=bounds(a),B=bounds(b),axes=A.map((v,i)=>v[1]-v[0]>EPS?i:-1).filter(i=>i>=0);
  if(axes.length!==2)return false;
  const n=[0,1,2].find(i=>!axes.includes(i));
  return Math.abs(A[n][0]-B[n][0])<=EPS&&B[n][1]-B[n][0]<=EPS&&axes.every(i=>overlap(A[i],B[i])>EPS);
}
export async function measureCombinedRoomFinishBudget(project,options){
  checkJSON(project);checkJSON(options);project=structuredClone(project);options=structuredClone(options);
  plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'combined finish options');
  const selections=rows(options.selections,'room selections',100);
  const horizontalSelections=selections.map(s=>{plain(s,['spaceId','floor','ceiling','requiredClearHeightM','clearHeightSource','walls'],'combined room selection');const {walls,...h}=s;plain(walls,['selectionSource','skirtingHeightM','selections'],'wall selections');return h;});
  const base={expectedProjectSHA256:options.expectedProjectSHA256,expectedRevision:options.expectedRevision,currency:options.currency};
  const horizontal=await measureRoomHorizontalFinishes(project,{...base,selections:horizontalSelections});
  if(new Set(horizontal.rooms.map(r=>r.levelId)).size!==1)fail('single level required for combined finish budget');
  const rooms=[],lines=[],hostSides=new Map(),revealGroups=new Map();let patches=0;
  for(let i=0;i<horizontal.rooms.length;i++){
    const h=horizontal.rooms[i],s=selections[i];
    const wall=await measureRoomWallFinishBudget(project,{...base,...s.walls,spaceId:h.spaceId,bottomM:h.floor.offsetM,topM:h.ceiling.offsetM});
    for(const d of wall.details){
      const k=key(d.wallId,d.side),prior=hostSides.get(k)??[];
      if(prior.some(p=>overlap(p,[d.hostFromM,d.hostToM])>EPS))fail('duplicate room wall substrate interval: '+d.wallId);
      prior.push([d.hostFromM,d.hostToM]);hostSides.set(k,prior);
      patches+=d.patches.length;if(patches>MAX_PATCHES)fail('combined wall patch limit exceeded');
      for(const p of d.patches.filter(p=>p.role==='reveal')){
        const k=key(d.wallId,p.openingId,p.edge),group=revealGroups.get(k)??[];
        if(group.some(q=>q.spaceId!==h.spaceId&&sharedArea(p,q.patch)))fail('duplicate opening reveal surface: '+p.openingId+' '+p.edge);
        group.push({spaceId:h.spaceId,patch:p});revealGroups.set(k,group);
      }
    }
    const roomLines=[...horizontal.lines.filter(l=>l.spaceId===h.spaceId).map(l=>({...l,role:l.surface})),...wall.lines];
    lines.push(...roomLines);rooms.push({spaceId:h.spaceId,levelId:h.levelId,horizontal:h,wall,knownSubtotal:roomLines.reduce((v,l)=>v+(l.amount??0),0),selectedScopeTotal:roomLines.some(l=>l.amount===null)?null:roomLines.reduce((v,l)=>v+l.amount,0)});
  }
  const unpriced=lines.filter(l=>l.amount===null),knownSubtotal=lines.reduce((v,l)=>v+(l.amount??0),0);
  const quantities=['floor','ceiling','wall','skirting','reveal'].map(role=>({role,unit:'m2',areaM2:lines.filter(l=>l.role===role).reduce((v,l)=>v+l.areaM2,0)}));
  if(!Number.isFinite(knownSubtotal)||quantities.some(q=>!Number.isFinite(q.areaM2)))fail('nonfinite combined totals');
  return {projectId:horizontal.projectId,projectRevision:horizontal.projectRevision,projectSHA256:horizontal.projectSHA256,optionsSHA256:await hashJSON(options),levelId:rooms[0].levelId,units:'m',currency:horizontal.currency,rooms,lines,quantities,unpriced,knownSubtotal,selectedScopeTotal:unpriced.length?null:knownSubtotal,unselectedBaseSpaces:horizontal.unselectedBaseSpaces,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Selected single-level rectangular room floor/ceiling finish planes and actual wall substrate bands, area prices only. Shared-host reveal and face allocation checked; no thickness, corner joints, other levels, cross-host clashes, regulatory measurement, tax, whole-project budget or approval.'};
}
