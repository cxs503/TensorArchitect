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
