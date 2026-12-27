/** Source-bound horizontal finish candidates of existing rectangular base spaces.
 * Coordinates are metre, building XY offset, level Z, plus explicit finish offsets.
 * The caller must normalize the entire current project before independently hashing it.
 * Not a slab/soffit intersection check, installed material model or regulatory measurement.
 */
import {checkJSON,hashJSON,plain,rows,finite,text,choice} from '../production-data.js';
import {deriveRoomProfile} from '../bim-authoring.js';
const EPS=1e-9, MAX_PATCHES=20000, SIDES=['floor','ceiling'];
const fail=m=>{throw new RangeError(m);};
const ref=(v,n)=>text(v,n,500);
const area=r=>r.width*r.depth;
const endX=r=>r.x+r.width,endY=r=>r.y+r.depth;
const touches=(a,b)=>Math.min(endX(a),endX(b))-Math.max(a.x,b.x)>=-EPS&&Math.min(endY(a),endY(b))-Math.max(a.y,b.y)>=-EPS;
// Compare coordinates as the decimal values in the model JSON. Binary addition
// alone can put a shared edge inside its neighbour, or erase a small real overlap.
function decimalParts(value) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return {coefficient: BigInt(whole + fraction), power: Number(exponent) - fraction.length};
}
function endPast(start, length, boundary) {
  const sum = start + length;
  if (Math.abs(sum - boundary) > 2 * Number.EPSILON * Math.max(sum, boundary)) return sum > boundary;
  const values = [start, length, boundary].map(decimalParts);
  const power = Math.min(...values.map(value => value.power));
  const [origin, extent, edge] = values.map(value => value.coefficient * 10n ** BigInt(value.power - power));
  return origin + extent > edge;
}
const overlaps = (a, b) => endPast(a.x, a.width, b.x) && endPast(b.x, b.width, a.x) &&
  endPast(a.y, a.depth, b.y) && endPast(b.y, b.depth, a.y);
function indexed(value,label,max){const m=new Map();for(const v of rows(value,label,max)){const key=ref(v.id,label+' id');if(m.has(key))fail('duplicate '+label+' id: '+key);m.set(key,v);}return m;}
function pick(m,key,label){if(!m.has(key))fail(label+' not found: '+key);return m.get(key);}
function rect(v,label){return {x:finite(v.x,label+' x',0,1000),y:finite(v.y,label+' y',0,1000),width:finite(v.width,label+' width',.000001,1000),depth:finite(v.depth,label+' depth',.000001,1000)};}
function quote(v){if(v===null)return null;plain(v,['value','source','region','date'],'rate');const date=ref(v.date,'price date');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)fail('invalid price date');return {value:finite(v.value,'price per m2',0,1e9),source:ref(v.source,'price source'),region:ref(v.region,'price region'),date};}
function surface(input,room,origin,level,side){
  plain(input,['offsetM','elevationSource','exclusions','measurementSource','finishSource','rate'],side);
  const offsetM=finite(input.offsetM,side+' offset from level',0,level.height),z=level.elevation+offsetM;
  const elevationSource=ref(input.elevationSource,'finish elevation source'),measurementSource=ref(input.measurementSource,'measurement source'),finishSource=ref(input.finishSource,'finish specification source'),rate=quote(input.rate);
  const holes=rows(input.exclusions,side+' exclusions',20).map(h=>{plain(h,['id','x','y','width','depth','source'],'exclusion');return {...rect(h,'exclusion'),id:ref(h.id,'exclusion id'),source:ref(h.source,'exclusion source')};});
  if(new Set(holes.map(h=>h.id)).size!==holes.length)fail('duplicate exclusion id');
  for(let i=0;i<holes.length;i++){const h=holes[i];if(h.x<=EPS||h.y<=EPS||endX(h)>=room.width-EPS||endY(h)>=room.depth-EPS)fail('exclusion must lie strictly inside space');for(let j=0;j<i;j++)if(touches(h,holes[j]))fail('touching or overlapping exclusions');}
  const sorted=values=>[...new Set(values)].sort((a,b)=>a-b);
  const xs=sorted([0,room.width,...holes.flatMap(h=>[h.x,endX(h)])]);
  const world=(x,y)=>[origin[0]+x,origin[1]+y,z];
  const corners=(a,b,c,d)=>[world(a,c),world(b,c),world(b,d),world(a,d)];
  const patches=[];
  // Vertical strips: subtract the disjoint Y intervals of every exclusion covering this strip.
  for(let i=0;i<xs.length-1;i++){const a=xs[i],b=xs[i+1],inside=holes.filter(h=>h.x<=a&&endX(h)>=b).sort((p,q)=>p.y-q.y);let y=0;
    const emit=(c,d)=>{if(d>c){const vertices=corners(a,b,c,d);if(side==='ceiling')vertices.reverse();patches.push({localBounds:[a,c,b,d],areaM2:(b-a)*(d-c),vertices});}};
    for(const h of inside){emit(y,h.y);y=endY(h);}emit(y,room.depth);
  }
  const grossAreaM2=area(room),deductionM2=holes.reduce((s,h)=>s+area(h),0),netAreaM2=patches.reduce((s,p)=>s+p.areaM2,0);
  if(netAreaM2<=0||Math.abs(netAreaM2-(grossAreaM2-deductionM2))>Math.max(1e-8,grossAreaM2*1e-12))fail('horizontal finish area not conserved');
  return {surface:side,offsetM,elevationM:z,elevationSource,measurementSource,finishSource,outerVertices:corners(0,room.width,0,room.depth),exclusions:holes.map(h=>({...h,vertices:corners(h.x,endX(h),h.y,endY(h))})),patches,grossAreaM2,deductionM2,netAreaM2,rate,amount:rate===null?null:netAreaM2*rate.value};
}
function isExplicitRectangle(room){
  if(room.boundary?.length||room.holes?.length||room.holeBoundaries?.length||room.extraHoles?.length)return false;
  const p=room.profile;
  if(!Array.isArray(p)||p.length!==4||!p.every(point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)))return false;
  const xs=new Set(p.map(point=>point[0])),ys=new Set(p.map(point=>point[1]));
  return xs.size===2&&ys.size===2&&new Set(p.map(([x,y])=>x+','+y)).size===4&&
    p.every(([x,y],i)=>x===p[(i+1)%4][0]||y===p[(i+1)%4][1]);
}
function bounds(points){
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys);
  return {x,y,width:Math.max(...xs)-x,depth:Math.max(...ys)-y};
}
export function listHorizontalFinishRooms(project){
  const removed=new Set(project.bim?.assignments?.filter(a=>a.phase==='demolished').map(a=>a.objectId));
  const authored=(project.bim?.authoring?.rooms??[]).filter(isExplicitRectangle);
  return [...project.spaces,...authored].filter(room=>room.phase!=='demolished'&&!removed.has(room.id));
}

export async function measureRoomHorizontalFinishes(project,options){
  checkJSON(project);checkJSON(options);plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'horizontal finish options');
  project=structuredClone(project);options=structuredClone(options);
  if(project.format!=='tensorarchitect-building'||![1,2].includes(project.schemaVersion)||project.units!=='m')fail('normalized metric project required');
  const projectId=ref(project.id,'project id'),revision=finite(project.revision,'project revision',0,Number.MAX_SAFE_INTEGER);
  if(!Number.isInteger(revision)||typeof options.expectedProjectSHA256!=='string'||!/^[a-f0-9]{64}$/.test(options.expectedProjectSHA256))fail('revision and independently retained project SHA256 required');
  const projectSHA256=await hashJSON(project);if(projectSHA256!==options.expectedProjectSHA256||revision!==options.expectedRevision)fail('stale project digest or revision');
  const currency=choice(options.currency,['CNY','USD','EUR','JPY','HKD','GBP'],'currency');
  const buildings=indexed(project.buildings,'building',100),levels=indexed(project.levels,'level',100),spaces=indexed(project.spaces,'base space',500);
  const authored=indexed(project.bim?.authoring?.rooms??[],'authored room',500);
  const selected=new Set(),results=[];let patchCount=0;
  const phase=id=>project.bim?.assignments?.find(a=>a.objectId===id)?.phase;
  const selections=rows(options.selections,'selections',100);if(!selections.length)fail('explicit selected base spaces required');
  for(const s of selections){
    plain(s,['spaceId','floor','ceiling','requiredClearHeightM','clearHeightSource'],'room selection');const direct=authored.get(s.spaceId);
    if(direct&&spaces.has(s.spaceId))fail('ambiguous room ID');
    if(direct&&!isExplicitRectangle(direct))fail('authored finish requires a simple axis-aligned rectangular room without holes');
    const space=direct?{...direct,...bounds(direct.profile)}:pick(spaces,s.spaceId,'base space');
    if(selected.has(space.id))fail('duplicate selected space');if(space.phase==='demolished'||phase(space.id)==='demolished')fail('demolished space unsupported');selected.add(space.id);
    const level=pick(levels,space.levelId,'level'),building=pick(buildings,level.buildingId,'building'),room=rect(space,'space');
    finite(level.elevation,'level elevation',-100,500);finite(level.height,'level height',2,20);
    if(endPast(room.x,room.width,finite(building.width,'building width',.2,1000))||endPast(room.y,room.depth,finite(building.depth,'building depth',.2,1000)))fail('space outside building');
    for(const other of spaces.values())if(other.id!==space.id&&other.levelId===level.id&&phase(other.id)!=='demolished'&&overlaps(room,rect(other,'other space')))fail('same-level base space overlap: '+space.id+' '+other.id);
    if(direct){
      // An overlap with another authoring envelope needs a separate boundary review.
      for(const other of authored.values()){
        if(other.id===space.id||other.levelId!==level.id||other.phase==='demolished'||phase(other.id)==='demolished')continue;
        if(overlaps(room,bounds(deriveRoomProfile(other,project))))fail('overlapping authored room envelopes require boundary review: '+other.id);
      }
    }
    const origin=[finite(building.x,'building x',0,10000)+room.x,finite(building.y,'building y',0,10000)+room.y];
    const floor=surface(s.floor,room,origin,level,'floor'),ceiling=surface(s.ceiling,room,origin,level,'ceiling');
    patchCount+=floor.patches.length+ceiling.patches.length;if(patchCount>MAX_PATCHES)fail('horizontal finish patch work limit exceeded');
    const clearHeightM=ceiling.offsetM-floor.offsetM;if(clearHeightM<=EPS)fail('ceiling must be above finished floor');
    const requiredClearHeightM=finite(s.requiredClearHeightM,'explicit clear height target',.1,20),clearHeightSource=ref(s.clearHeightSource,'clear height target source'),marginM=clearHeightM-requiredClearHeightM;
    results.push({spaceId:space.id,levelId:level.id,buildingId:building.id,clearHeightM,requiredClearHeightM,clearHeightSource,marginM,heightStatus:Math.abs(marginM)<=EPS?'boundary-review':marginM>0?'above-target':'below-target',floor,ceiling});
  }
  const lines=results.flatMap(r=>SIDES.map(side=>({spaceId:r.spaceId,levelId:r.levelId,surface:side,unit:'m2',areaM2:r[side].netAreaM2,rate:r[side].rate,amount:r[side].amount,measurementSource:r[side].measurementSource})));
  const unpriced=lines.filter(l=>l.amount===null),knownSubtotal=lines.reduce((s,l)=>s+(l.amount??0),0);
  return {projectId,projectRevision:revision,projectSHA256,units:'m',currency,rooms:results,lines,unpriced,knownSubtotal,selectedScopeTotal:unpriced.length?null:knownSubtotal,wholeProjectBudget:null,unselectedBaseSpaces:[...spaces.keys()].filter(id=>!selected.has(id)),engineeringApproved:false,readyForConstruction:false,scope:'Selected base spaces and directly authored axis-aligned rectangles with separately bounded neighbouring room envelopes; explicit room-local rectangular exclusions only; no freeform or wall-bound finish footprints, structural slab/soffit validation, installed thickness, service clash, tax or regulatory measurement.'};
}

// Opt-in planar takeoff from actual authored room rings. Keep the registered
// rectangular API and its coordinate convention unchanged.
import earcut from '../../vendor/earcut.js';
import {normalizeBuildingProject} from '../building-project.js';
import {normalizeBimGeometry} from '../bim-geometry.js';
import {deriveRoomHoles,authoringClearHeight} from '../bim-authoring.js';
import {clipPolygon,signedArea,polygonArea} from '../geometry.js';
const POLYGON_AREA_TOL=1e-8, MAX_OVERLAP_TESTS=250000;
const ringRect=r=>[[r.x,r.y],[endX(r),r.y],[endX(r),endY(r)],[r.x,endY(r)]];
const phaseOf=(p,o)=>p.bim.assignments.find(a=>a.objectId===o.id)?.phase??o.phase??'new';
function polygonGeometry(profile,holes){
  return normalizeBimGeometry({kind:'extrusion',profile,holes,z:0,height:1});
}
function triangulateSurface(g){
  const points=[...g.profile],starts=[];
  for(const h of g.holes){starts.push(points.length);points.push(...h);}
  const indices=earcut(points.flat(),starts,2),triangles=[];
  for(let i=0;i<indices.length;i+=3){
    let t=indices.slice(i,i+3).map(j=>points[j]);
    const a=signedArea(t);if(Math.abs(a)<=EPS)continue;
    if(a<0)t=t.reverse();triangles.push(t);
  }
  const gross=polygonArea(g.profile),deduction=g.holes.reduce((s,h)=>s+polygonArea(h),0),net=triangles.reduce((s,t)=>s+polygonArea(t),0);
  if(net<=0||Math.abs(net-(gross-deduction))>Math.max(POLYGON_AREA_TOL,gross*1e-12))fail('polygon finish area not conserved');
  return {triangles,gross,deduction,net};
}
function authoredRoomRings(p,r){
  const activeWalls=new Map(p.bim.authoring.walls.map(w=>[w.id,w]));
  for(const edge of [...r.boundary,...r.holeBoundaries.flat()]){
    const wall=activeWalls.get(edge.wallId);
    if(!wall||phaseOf(p,wall)==='demolished')fail('inactive room boundary host: '+edge.wallId);
  }
  return polygonGeometry(deriveRoomProfile(r,p),deriveRoomHoles(r,p));
}
function polygonFace(input,geometry,origin,building,level,side,clearHeightM){
  plain(input,['offsetM','elevationSource','exclusions','measurementSource','finishSource','rate'],side);
  const offsetM=finite(input.offsetM,side+' offset from level',0,clearHeightM),z=level.elevation+offsetM;
  const elevationSource=ref(input.elevationSource,'finish elevation source'),measurementSource=ref(input.measurementSource,'measurement source'),finishSource=ref(input.finishSource,'finish specification source'),rate=quote(input.rate);
  const exclusions=rows(input.exclusions,side+' exclusions',20).map(h=>{
    plain(h,['id','x','y','width','depth','source'],'exclusion');
    return {...rect(h,'exclusion'),id:ref(h.id,'exclusion id'),source:ref(h.source,'exclusion source')};
  });
  if(new Set(exclusions.map(h=>h.id)).size!==exclusions.length)fail('duplicate exclusion id');
  // Model voids and explicitly selected surface-only exclusions are distinct.
  // All exclusion rings must be strictly inside the outer boundary, and may
  // neither touch nor overlap a model void or another exclusion.
  const extra=exclusions.map(h=>ringRect({...h,x:origin.x+h.x,y:origin.y+h.y}));
  const g=polygonGeometry(geometry.profile,[...geometry.holes,...extra]);
  const {triangles,gross,net}=triangulateSurface(g),modelHoleDeductionM2=geometry.holes.reduce((s,h)=>s+polygonArea(h),0),selectedExclusionDeductionM2=exclusions.reduce((s,h)=>s+area(h),0);
  const deductionM2=modelHoleDeductionM2+selectedExclusionDeductionM2;
  if(Math.abs(net-(gross-deductionM2))>Math.max(POLYGON_AREA_TOL,gross*1e-12))fail('polygon exclusion area not conserved');
  const world=ring=>ring.map(([x,y])=>[building.x+x,building.y+y,z]);
  const patches=triangles.map(t=>({areaM2:polygonArea(t),vertices:world(side==='ceiling'?[...t].reverse():t)}));
  return {surface:side,offsetM,elevationM:z,elevationSource,measurementSource,finishSource,outerVertices:world(geometry.profile),
    modelHoles:geometry.holes.map(h=>({areaM2:polygonArea(h),vertices:world(h)})),exclusions:exclusions.map((h,i)=>({...h,vertices:world(extra[i])})),patches,
    grossAreaM2:gross,modelHoleDeductionM2,selectedExclusionDeductionM2,deductionM2,netAreaM2:net,rate,amount:rate===null?null:net*rate.value};
}
/** Explicitly selected planar authored room finishes, including nonrectangular
 * outer rings and model voids. Exclusion x/y are metre offsets along building
 * axes from the minimum outer-ring x/y, NOT a rotated room-local frame.
 * Uses the current model and independently retained revision/digest. No
 * rectangle fitting, assumed quantities, slab support, or regulatory approval.
 */
export async function measureAuthoredPolygonHorizontalFinishes(input,options){
  checkJSON(input);checkJSON(options);plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'polygon finish options');
  input=structuredClone(input);options=structuredClone(options);
  if(input.format!=='tensorarchitect-building'||input.units!=='m')fail('metric building project required');
  const projectSHA256=await hashJSON(input);
  if(projectSHA256!==options.expectedProjectSHA256||input.revision!==options.expectedRevision)fail('stale project digest or revision');
  const p=normalizeBuildingProject(input),currency=choice(options.currency,['CNY','USD','EUR','JPY','HKD','GBP'],'currency');
  const authored=p.bim.authoring.rooms,selected=new Set(),results=[],cache=new Map();let comparisons=0,patchCount=0;
  const selections=rows(options.selections,'selections',100);if(!selections.length)fail('explicit authored rooms required');
  const getGeometry=r=>{
    if(!cache.has(r.id)){
      const g=authored.some(a=>a.id===r.id)?authoredRoomRings(p,r):polygonGeometry(ringRect(r),[]);
      cache.set(r.id,{g,bounds:bounds(g.profile),triangles:null});
    }return cache.get(r.id);
  };
  const trianglesOf=c=>c.triangles??(c.triangles=triangulateSurface(c.g).triangles.map(t=>({t,b:bounds(t)})));
  for(const s of selections){
    plain(s,['spaceId','floor','ceiling','requiredClearHeightM','clearHeightSource'],'room selection');
    const r=authored.find(r=>r.id===s.spaceId);
    if(!r||phaseOf(p,r)==='demolished'||['stair','lift'].includes(r.kind))fail('active planar authored room required: '+s.spaceId);
    if(selected.has(r.id))fail('duplicate selected space');selected.add(r.id);
    const level=p.levels.find(l=>l.id===r.levelId),building=p.buildings.find(b=>b.id===level.buildingId),c=getGeometry(r),g=c.g;
    if(g.profile.some(([x,y])=>x<0||y<0||x>building.width||y>building.depth))fail('space outside building');
    // Unclassified element spaces require reconciliation rather than a guessed footprint.
    if(p.bim.elements.some(e=>e.category==='space'&&e.levelId===level.id&&phaseOf(p,e)!=='demolished'))fail('generic BIM room on selected level requires reconciliation');
    for(const other of [...p.spaces,...authored]){
      if(other.id===r.id||other.levelId!==r.levelId||phaseOf(p,other)==='demolished')continue;
      const b=getGeometry(other);if(!overlaps(c.bounds,b.bounds))continue;
      let intersection=0;
      for(const aTri of trianglesOf(c))for(const bTri of trianglesOf(b)){
        if(++comparisons>MAX_OVERLAP_TESTS)fail('polygon room overlap work limit exceeded');
        if(overlaps(aTri.b,bTri.b))intersection+=polygonArea(clipPolygon(aTri.t,bTri.t));
        if(intersection>POLYGON_AREA_TOL)fail('positive-area room overlap: '+r.id+' '+other.id);
      }
    }
    const limit=authoringClearHeight(p,level.id),origin=c.bounds;
    const floor=polygonFace(s.floor,g,origin,building,level,'floor',limit),ceiling=polygonFace(s.ceiling,g,origin,building,level,'ceiling',limit);
    patchCount+=floor.patches.length+ceiling.patches.length;if(patchCount>MAX_PATCHES)fail('horizontal finish patch work limit exceeded');
    const clearHeightM=ceiling.offsetM-floor.offsetM;if(clearHeightM<=EPS)fail('ceiling must be above finished floor');
    const requiredClearHeightM=finite(s.requiredClearHeightM,'explicit clear height target',.1,20),clearHeightSource=ref(s.clearHeightSource,'clear height target source'),marginM=clearHeightM-requiredClearHeightM;
    results.push({spaceId:r.id,levelId:level.id,buildingId:building.id,clearHeightM,requiredClearHeightM,clearHeightSource,marginM,
      heightStatus:Math.abs(marginM)<=EPS?'boundary-review':marginM>0?'above-target':'below-target',
      measurementReceipt:{sourceProjectSHA256:projectSHA256,sourceRoomId:r.id,sourceLevelId:level.id,geometrySource:r.boundary.length?'wall-derived':'explicit-profile',
        exclusionOriginBuildingLocalM:[origin.x,origin.y],exclusionAxes:'building-xy',overlapAreaToleranceM2:POLYGON_AREA_TOL,clearHeightLimitM:limit,
        boundaryWallIds:r.boundary.map(e=>e.wallId),holeBoundaryWallIds:r.holeBoundaries.map(ring=>ring.map(e=>e.wallId))},floor,ceiling});
  }
  const lines=results.flatMap(r=>SIDES.map(side=>({spaceId:r.spaceId,levelId:r.levelId,surface:side,unit:'m2',areaM2:r[side].netAreaM2,rate:r[side].rate,amount:r[side].amount,measurementSource:r[side].measurementSource})));
  const unpriced=lines.filter(l=>l.amount===null),knownSubtotal=lines.reduce((s,l)=>s+(l.amount??0),0);
  if(!Number.isFinite(knownSubtotal))fail('nonfinite total');
  return {projectId:p.id,projectRevision:p.revision,projectSHA256,optionsSHA256:await hashJSON(options),units:'m',currency,rooms:results,lines,unpriced,knownSubtotal,
    selectedScopeTotal:unpriced.length?null:knownSubtotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,
    scope:'Selected planar authored room floor/ceiling substrate only; true rings, model voids and explicit rectangular surface exclusions; no walls, opening reveals, slab/soffit support, stairs, service clashes, installed materials, regulatory measurement, whole-project budget or approval.'};
}
