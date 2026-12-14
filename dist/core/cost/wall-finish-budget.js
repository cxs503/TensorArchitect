/** Selected base-wall finish budget, not a whole-project bill or code measurement.
 * Caller supplies the full normalized project and independently retained digest.
 */
import {checkJSON,hashJSON,plain,rows,choice} from '../production-data.js';
import {measureWallFinishDetail} from '../interiors/wall-finish-detail.js';
import {wallBounds} from '../building-project.js';
const fail=message=>{throw new RangeError(message);};
const SIDES=['left','right'], ROLES=['wall','skirting','reveal'];
const GEOMETRY_TOLERANCE_M = 1e-9;

// Narrow the comparison to parallel substrates with common longitudinal and
// vertical extent. Adjacent end junctions and unrelated project findings do
// not change the price of a selection.
function substrateFrame(project, selection) {
  const wall = project.walls.find(item => item.id === selection.wallId);
  const level = project.levels.find(item => item.id === wall.levelId);
  const building = project.buildings.find(item => item.id === level.buildingId);
  const horizontal = wall.y1 === wall.y2;
  const bounds = wallBounds(wall);
  const x = building.x + bounds.x, y = building.y + bounds.y;
  return {horizontal, start: horizontal ? x : y, end: horizontal ? x + bounds.width : y + bounds.depth,
    near: horizontal ? y : x, far: horizontal ? y + bounds.depth : x + bounds.width,
    bottom: level.elevation + selection.bottomM, top: level.elevation + selection.topM};
}

// The existing quantity engine emits disjoint, axis-aligned rectangular
// patches in world metres. Include jambs and sills, not just wall face boxes:
// an opening or an unselected finish band need not contain common material.
function surfacePlanes(detail) {
  const planes = [new Map(), new Map(), new Map()];
  for (const patch of detail.patches) {
    const lo = [0,1,2].map(k => Math.min(...patch.vertices.map(p => p[k])));
    const hi = [0,1,2].map(k => Math.max(...patch.vertices.map(p => p[k])));
    const axis = lo.findIndex((value, k) => value === hi[k]);
    if (axis < 0) throw new RangeError('Expected axis-aligned finish patch');
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const plane = planes[axis];
    if (!plane.has(lo[axis])) plane.set(lo[axis], []);
    plane.get(lo[axis]).push({u0:lo[u], u1:hi[u], v0:lo[v], v1:hi[v], patch});
  }
  for (const byPosition of planes)
    for (const cells of byPosition.values()) cells.sort((a,b) => a.u0 - b.u0);
  return planes;
}

function sharedPatch(left, right) {
  let first = 0;
  for (const a of left) {
    while (first < right.length && right[first].u1 <= a.u0 + GEOMETRY_TOLERANCE_M) first++;
    for (let j = first; j < right.length && right[j].u0 < a.u1 - GEOMETRY_TOLERANCE_M; j++) {
      const b = right[j];
      const width = Math.min(a.u1,b.u1) - Math.max(a.u0,b.u0);
      const height = Math.min(a.v1,b.v1) - Math.max(a.v0,b.v0);
      if (width > GEOMETRY_TOLERANCE_M && height > GEOMETRY_TOLERANCE_M) {
        const ref = p => ({wallId:p.wallId, role:p.role, openingId:p.openingId, edge:p.edge});
        return {first:ref(a.patch), second:ref(b.patch), witnessAreaM2:width * height};
      }
    }
  }
  return null;
}

function coincidentSurface(left, right) {
  for (let axis = 0; axis < 3; axis++) {
    for (const [p, cells] of left[axis]) for (const [q, others] of right[axis]) {
      if (Math.abs(p-q) > GEOMETRY_TOLERANCE_M) continue;
      const witness = sharedPatch(cells, others);
      if (witness) return witness;
    }
  }
  return null;
}

function selectedConflicts(project, selections, details) {
  const frames = selections.map(s => substrateFrame(project, s));
  const planes = [];
  const conflicts = [], held = new Set();
  for (let i = 0; i < selections.length; i++) for (let j = i + 1; j < selections.length; j++) {
    const a = frames[i], b = frames[j];
    if (selections[i].wallId === selections[j].wallId || a.horizontal !== b.horizontal ||
        Math.min(a.end,b.end) - Math.max(a.start,b.start) <= GEOMETRY_TOLERANCE_M ||
        Math.min(a.top,b.top) - Math.max(a.bottom,b.bottom) <= GEOMETRY_TOLERANCE_M ||
        Math.min(a.far,b.far) < Math.max(a.near,b.near) - GEOMETRY_TOLERANCE_M) continue;
    const left = planes[i] ??= surfacePlanes(details[i]);
    const right = planes[j] ??= surfacePlanes(details[j]);
    const witness = coincidentSurface(left, right);
    if (witness) {
      conflicts.push({code:'overlapping-selected-finish', first:{...witness.first,side:details[i].side},
        second:{...witness.second,side:details[j].side}, witnessAreaM2:witness.witnessAreaM2});
      held.add(i);
      held.add(j);
    }
  }
  return {conflicts, held};
}

export async function measureWallFinishBudget(project,options){
  checkJSON(project);checkJSON(options);
  plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'budget options');
  // Clone before the async digest so the geometry measured is exactly the hashed input.
  project=structuredClone(project);options=structuredClone(options);
  if(typeof options.expectedProjectSHA256!=='string'||!/^[a-f0-9]{64}$/.test(options.expectedProjectSHA256))fail('expected full project SHA256 required');
  const digest=await hashJSON(project);
  if(digest!==options.expectedProjectSHA256||project.revision!==options.expectedRevision)fail('stale project digest or revision');
  const selections=rows(options.selections,'selected wall sides',100);
  if(!selections.length)fail('at least one explicit wall side required');
  const selected=new Map(), details=[];
  for(const selection of selections){
    plain(selection,['wallId','side','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','rates'],'wall side selection');
    const side=choice(selection.side,SIDES,'wall side');
    const prior=selected.get(selection.wallId)??new Map();
    if(prior.has(side))fail('duplicate wall side: '+selection.wallId);
    const result=measureWallFinishDetail(project,{...selection,expectedRevision:options.expectedRevision,sourceProjectKey:digest,currency:options.currency});
    const other=prior.get(side==='left'?'right':'left');
    if(other){
      const thickness=project.walls.find(w=>w.id===selection.wallId).thickness;
      // Conservative: refuse opposing depths exceeding the substrate, even for disjoint bands.
      const counterpart=new Map(other.revealDetails.map(r=>[r.openingId,r]));
      for(const r of selection.revealDetails){
        const old=counterpart.get(r.openingId);
        for(const edge of ['start','end','head','sill']){
          if(r.depthM[edge]+old.depthM[edge]>thickness+1e-9)fail('opposing reveal overlap: '+r.openingId+' '+edge);
        }
      }
    }
    prior.set(side,selection);selected.set(selection.wallId,prior);details.push(result);
  }
  const {conflicts, held}=selectedConflicts(project,selections,details);
  const lines=details.flatMap((d,i)=>d.quantities.map(q=>({...q,levelId:d.levelId,side:d.side,measurementSource:d.measurementSource,heldForGeometryReview:held.has(i)})));
  const unpriced=lines.filter(q=>q.amount===null).map(q=>({wallId:q.wallId,side:q.side,role:q.role,unit:q.unit,areaM2:q.areaM2}));
  const knownSubtotal=lines.reduce((sum,q)=>q.heldForGeometryReview?sum:sum+(q.amount??0),0);
  const unselectedWallSides=project.walls.flatMap(w=>SIDES.filter(side=>!selected.get(w.id)?.has(side)).map(side=>({wallId:w.id,levelId:w.levelId,side})));
  return {projectId:project.id,projectRevision:project.revision,projectSHA256:digest,units:'m',currency:options.currency,details,lines,
    quantities:ROLES.map(role=>({role,unit:'m2',areaM2:lines.some(q=>q.role===role&&q.heldForGeometryReview&&q.areaM2>0)
      ?null:lines.filter(q=>q.role===role).reduce((sum,q)=>sum+q.areaM2,0)})),
    knownSubtotal,selectedScopeTotal:unpriced.length||conflicts.length?null:knownSubtotal,unpriced,conflicts,unselectedWallSides,wholeProjectBudget:null,
    scope:'Explicit selected base-wall sides only. Each positive-area overlap witness between selected parallel substrates holds both selections out of the known subtotal. Detail rows retain the original measurements and prices; no automatic deduction. No adjacent-wall junction deduction, installed thickness, tax, other trades or code measurement; opposing reveal depths screened conservatively.'};
}
