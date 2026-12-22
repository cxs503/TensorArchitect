/** New review-only multilevel CAD source index; never authors geometry or quantities. */
const bad=m=>{throw new RangeError(m)};
const obj=(v,n)=>{if(!v||typeof v!=='object'||Array.isArray(v))bad(n+' object required')};
const list=(v,n,max=10000)=>{if(!Array.isArray(v)||v.length>max)bad(n+' bounded array required');return v};
const text=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>160)bad(n+' invalid');return v};
const num=(v,n)=>{if(typeof v!=='number'||!Number.isFinite(v))bad(n+' invalid');return v};
const index=(a,n)=>{const m=new Map();for(const x of list(a,n)){const id=text(x.id,n+' id');if(m.has(id))bad('duplicate '+n+' '+id);m.set(id,x)}return m};
// This private witness is attached only by the checked projected-source adapter.
const nativeWorldSegments=Symbol('native-world-segments');
const worldPoint=p=>Array.isArray(p)&&p.length===3&&p.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e6);
// Exact binary64 dyadic coordinates: common scale 2^-1074.
// Never promote an almost-collinear native endpoint into a junction.
const nativeBits=new DataView(new ArrayBuffer(8));
function nativeDyadic(x){
 nativeBits.setFloat64(0,x,false);
 const bits=nativeBits.getBigUint64(0,false),exponent=Number((bits>>52n)&2047n);
 const fraction=bits&((1n<<52n)-1n);
 const n=exponent===0?fraction:((1n<<52n)|fraction)<<BigInt(exponent-1);
 return bits>>63n?-n:n;
}
function nativeFiniteSpan(a,b,p){
 if(p.some((x,i)=>x<Math.min(a[i],b[i])||x>Math.max(a[i],b[i])))return false;
 const k=a.findIndex((x,i)=>x!==b[i]);
 if(k<0)return false;
 if(a.every((x,i)=>i===k||x===b[i]))return p.every((x,i)=>i===k||x===a[i]);
 // The predicate is exact for the represented native metric coordinates,
 // not for an unrecorded ideal geometric line before CAD rounding.
 const [aa,bb,pp]=[a,b,p].map(q=>q.map(nativeDyadic));
 const d=bb.map((x,i)=>x-aa[i]),v=pp.map((x,i)=>x-aa[i]);
 return d.every((x,i)=>x*v[k]===d[k]*v[i]);
}
function checkedWorldPoint(raw,projection,plane){
 if(!worldPoint(raw)||!worldPoint(plane?.originMetres)||!worldPoint(plane?.uAxis)||!worldPoint(plane?.vAxis))return null;
 const {originMetres:o,uAxis:u,vAxis:v}=plane;
 const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
 if(Math.abs(Math.hypot(...u)-1)>1e-10||Math.abs(Math.hypot(...v)-1)>1e-10||Math.abs(dot(u,v))>1e-10)return null;
 const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
 const delta=raw.map((x,i)=>x-o[i]),observed=[...(projection?.uvMetres??[]),projection?.signedDistanceMetres];
 if(observed.length!==3||!observed.every(Number.isFinite))return null;
 // Compare independent reprojection at floating point roundoff only, not CAD gap tolerance.
 if([u,v,normal].some((axis,i)=>Math.abs(dot(delta,axis)-observed[i])>8*Number.EPSILON*Math.max(1,delta.reduce((s,x,j)=>s+Math.abs(x*axis[j]),0))))return null;
 return [...raw];
}
const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>typeof v==='number'&&Number.isFinite(v));
// Translate to a local numerical origin before accumulating cross products; keep CAD coordinates unchanged.
function signedArea(p){
 const [ox,oy]=p[0];let sum=0,correction=0;
 for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];const term=(a[0]-ox)*(b[1]-oy)-(b[0]-ox)*(a[1]-oy);const next=sum+term;correction+=Math.abs(sum)>=Math.abs(term)?(sum-next)+term:(term-next)+sum;sum=next}
 return (sum+correction)/2;
}
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function onSegment(p,a,b){return Math.abs(cross(a,b,p))<=1e-9&&p[0]>=Math.min(a[0],b[0])-1e-9&&p[0]<=Math.max(a[0],b[0])+1e-9&&p[1]>=Math.min(a[1],b[1])-1e-9&&p[1]<=Math.max(a[1],b[1])+1e-9}
function intersects(a,b,c,d){const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);return (x>1e-9&&y< -1e-9||x< -1e-9&&y>1e-9)&&(z>1e-9&&w< -1e-9||z< -1e-9&&w>1e-9)||onSegment(c,a,b)||onSegment(d,a,b)||onSegment(a,c,d)||onSegment(b,c,d)}
function validateRing(b){obj(b,'boundary');const v=list(b.vertices,'vertices',512),issues=[];if(b.closed!==true||v.length<4||!v.every(point)||JSON.stringify(v[0])!==JSON.stringify(v.at(-1)))issues.push('not-explicitly-closed');if(issues.length)return {valid:false,issues,poly:[],area:null};const p=v.slice(0,-1);if(new Set(p.map(q=>q.join(','))).size<3)issues.push('fewer-than-three-distinct-vertices');for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];if(Math.hypot(a[0]-b[0],a[1]-b[1])<=1e-9)issues.push('zero-length-edge')}for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++){if(j===i+1||i===0&&j===p.length-1)continue;if(intersects(p[i],p[(i+1)%p.length],p[j],p[(j+1)%p.length]))issues.push('self-intersecting-boundary')}const a=Math.abs(signedArea(p));if(!Number.isFinite(a))issues.push('non-finite-boundary-area');else if(!(a>1e-9))issues.push('zero-area-boundary');return {valid:issues.length===0,issues:[...new Set(issues)],poly:p,area:issues.length?null:a}}
function contains(p,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j],crossing=(p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]),dot=(p[0]-a[0])*(p[0]-b[0])+(p[1]-a[1])*(p[1]-b[1]);if(Math.abs(crossing)<1e-9&&dot<=1e-9)return true;if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit}return hit}

// Optional boundary.holes: explicitly closed XY rings in the same metre frame as the outer ring.
// Interior voids must be disjoint, strictly inside the outer ring, and never touch any other ring.
// This is review-only source geometry, not a repair, authoring or quantity approval.
function ringsTouch(a,b){
 return a.some((v,i)=>b.some((w,j)=>intersects(v,a[(i+1)%a.length],w,b[(j+1)%b.length])));
}
function validateBoundary(b){
 const outer=validateRing(b);
 if(!outer.valid)return {...outer,holes:[],grossArea:null,holeArea:null};
 const raw=b.holes===undefined?[]:b.holes;
 const issues=[],holes=[];let holeArea=0;
 if(!Array.isArray(raw)||raw.length>32)return {...outer,valid:false,issues:['invalid-hole-list'],area:null,holes:[],grossArea:outer.area,holeArea:null};
 if(raw.reduce((n,v)=>n+(Array.isArray(v)?v.length:0),b.vertices.length)>2048)
  return {...outer,valid:false,issues:['too-many-boundary-vertices'],area:null,holes:[],grossArea:outer.area,holeArea:null};
 for(const [i,v] of raw.entries()){
  if(!Array.isArray(v)||v.length>512){issues.push('invalid-hole-ring:'+i);continue}
  const hole=validateRing({closed:true,vertices:v});
  if(!hole.valid){issues.push(...hole.issues.map(x=>'hole-'+i+':'+x));continue}
  if(!hole.poly.every(p=>strictlyInside(p,outer.poly))||ringsTouch(outer.poly,hole.poly)){
   issues.push('hole-not-strictly-inside:'+i);continue;
  }
  for(const prev of holes){
   if(ringsTouch(prev.poly,hole.poly)||contains(prev.poly[0],hole.poly)||contains(hole.poly[0],prev.poly))
    issues.push('hole-overlap-or-touch:'+prev.index+':'+i);
  }
  holes.push({...hole,index:i});holeArea+=hole.area;
 }
 const net=outer.area-holeArea;
 if(!Number.isFinite(net)||net<=1e-9)issues.push('invalid-net-boundary-area');
 return {...outer,valid:issues.length===0,issues,holes:holes.map(x=>x.poly),grossArea:outer.area,
  holeArea:issues.length?null:holeArea,area:issues.length?null:net};
}
const onRing=(p,ring)=>ring.some((a,i)=>onSegment(p,a,ring[(i+1)%ring.length]));
const onHole=(p,room)=>room.holes.some(r=>onRing(p,r));
const containsRoom=(p,room)=>contains(p,room.poly)&&!room.holes.some(r=>strictlyInside(p,r));
const strictlyInsideRoom=(p,room)=>strictlyInside(p,room.poly)&&!room.holes.some(r=>contains(p,r));
// Boundary orientation is converted to the side occupied by the solid; holes invert it.
function polygonBox(p){return [Math.min(...p.map(q=>q[0])),Math.min(...p.map(q=>q[1])),Math.max(...p.map(q=>q[0])),Math.max(...p.map(q=>q[1]))]}
function strictlyInside(p,poly){return !poly.some((a,i)=>onSegment(p,a,poly[(i+1)%poly.length]))&&contains(p,poly)}
function interiorsOverlap(pRoom,qRoom){
 const rings=room=>[room.poly,...room.holes].map((ring,i)=>({ring,sign:(i?-1:1)*Math.sign(signedArea(ring))}));
 const pRings=rings(pRoom),qRings=rings(qRoom);
 const opposite=(x,y)=>x>1e-9&&y< -1e-9||x< -1e-9&&y>1e-9;
 for(const {ring:p,sign:ps} of pRings)for(const {ring:q,sign:qs} of qRings)
 for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];
  for(let j=0;j<q.length;j++){const c=q[j],d=q[(j+1)%q.length];
   const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);
   if(opposite(x,y)&&opposite(z,w))return true;
   if([x,y,z,w].every(v=>Math.abs(v)<=1e-9)){
    const k=Math.abs(b[0]-a[0])>=Math.abs(b[1]-a[1])?0:1;
    const common=Math.min(Math.max(a[k],b[k]),Math.max(c[k],d[k]))-Math.max(Math.min(a[k],b[k]),Math.min(c[k],d[k]));
    if(common>1e-9&&ps*Math.sign(b[k]-a[k])===qs*Math.sign(d[k]-c[k]))return true;
   }
  }
 }
 // Midpoints cover an inscribed polygon whose vertices all lie on the other boundary.
 const enters=(rings,room)=>rings.some(({ring:a})=>a.some((v,i)=>{const w=a[(i+1)%a.length];return strictlyInsideRoom(v,room)||strictlyInsideRoom([v[0]+(w[0]-v[0])/2,v[1]+(w[1]-v[1])/2],room)}));
 return enters(pRings,qRoom)||enters(qRings,pRoom);
}
function isolateRoomOverlaps(prepared){
 const groups=new Map();
 for(const x of prepared){if(!x.valid)continue;const key=JSON.stringify([x.r.levelId,x.r.frameId]);const group=groups.get(key)||[];group.push({x,box:polygonBox(x.poly),sign:Math.sign(signedArea(x.poly))});groups.set(key,group)}
 for(const group of groups.values()){group.sort((a,b)=>a.box[0]-b.box[0]||a.x.r.id.localeCompare(b.x.r.id));
  for(let i=0;i<group.length;i++){const a=group[i];for(let j=i+1;j<group.length;j++){const b=group[j];if(b.box[0]>=a.box[2])break;
   if(Math.min(a.box[3],b.box[3])<=Math.max(a.box[1],b.box[1]))continue;
   if(interiorsOverlap(a.x,b.x)){
    a.x.sourceIssues.push({code:'same-level-room-interior-overlap',otherRoomId:b.x.r.id});
    b.x.sourceIssues.push({code:'same-level-room-interior-overlap',otherRoomId:a.x.r.id});
   }
  }}
 }
}


// Explicit, normalized source face/opening witnesses only. Never infer a face from a wall axis.
// entity.boundaryFaceSegmentsM: array of [startXY,endXY] in its existing metre frame.
// room.boundaryWitnesses: references to source segment, outer ring (0) or hole (1..n), and edge.
// Missing witness data is not a geometric validation; a declared but incomplete set fails closed.
// Intersect only already collinear finite source geometry with the candidate edge.
// No endpoint snapping, gap bridging, area fitting or inferred door/window geometry.
function finiteSourceSpan(seg,a,b){
 if(!Array.isArray(seg)||seg.length!==2||!seg.every(point))return null;
 const [s,t]=seg,dx=t[0]-s[0],dy=t[1]-s[1];
 if(!Number.isFinite(Math.hypot(dx,dy))||Math.hypot(dx,dy)<=1e-9)return null;
 if(![s,t].every(q=>Math.abs(cross(a,b,q))<=1e-9))return null;
 const k=Math.abs(dx)>=Math.abs(dy)?0:1,d=t[k]-s[k];
 const u=(a[k]-s[k])/d,v=(b[k]-s[k])/d;
 const lo=Math.max(0,Math.min(u,v)),hi=Math.min(1,Math.max(u,v));
 if(!Number.isFinite(lo)||!Number.isFinite(hi)||!(hi>lo))return null;
 const at=f=>f===0?[...s]:f===1?[...t]:[s[0]+f*dx,s[1]+f*dy];
 const clipped=[at(lo),at(hi)];
 if(!clipped.every(q=>point(q)&&onSegment(q,a,b))||Math.hypot(clipped[1][0]-clipped[0][0],clipped[1][1]-clipped[0][1])<=1e-9)return null;
 return {sourceSpan:[lo,hi],segment:clipped};
}
function deriveFiniteWitnesses(r,boundary,entities,sourceIds,fail){
 const rings=[boundary.poly,...boundary.holes],sources=[];
 for(const id of sourceIds){
  const e=entities.get(id);
  if(!e||e.levelId!==r.levelId||e.frameId!==r.frameId||!['wall','column','door','window'].includes(e.kind))continue;
  const segs=e.boundaryFaceSegmentsM;
  if(!Array.isArray(segs)||segs.length>512){fail('derived-boundary-source-segments-unavailable',{entityId:id});continue}
  for(const [segmentIndex,seg] of segs.entries()){
   if(!Array.isArray(seg)||seg.length!==2||!seg.every(point)||!Number.isFinite(Math.hypot(seg[1][0]-seg[0][0],seg[1][1]-seg[0][1]))||Math.hypot(seg[1][0]-seg[0][0],seg[1][1]-seg[0][1])<=1e-9){fail('invalid-derived-boundary-source-segment',{entityId:id,segmentIndex});continue}
   sources.push({entityId:id,segmentIndex,seg});
   if(sources.length>8192){fail('derived-boundary-source-budget-exceeded');return []}
  }
 }
 if(sources.length*rings.reduce((n,ring)=>n+ring.length,0)>100000){fail('derived-boundary-comparison-budget-exceeded');return []}
 const witnesses=[];
 for(const [ringIndex,ring] of rings.entries())for(const [edgeIndex,a] of ring.entries()){
  const b=ring[(edgeIndex+1)%ring.length];
  for(const {entityId,segmentIndex,seg} of sources){
   const hit=finiteSourceSpan(seg,a,b);
   if(hit)witnesses.push({entityId,segmentIndex,ringIndex,edgeIndex,sourceSpan:hit.sourceSpan});
   if(witnesses.length>8192){fail('derived-boundary-witness-budget-exceeded');return []}
  }
 }
 return witnesses;
}
function reviewBoundaryWitnesses(r,boundary,entities,sourceIds,issues){
 const derive=r.deriveBoundaryWitnesses===true;
 if(r.boundaryWitnesses===undefined&&!derive)return {status:'not-supplied',edges:[]};
 const fail=(code,detail={})=>issues.push({code,...detail});
 const start=issues.length;
 if(!boundary.valid){fail('boundary-witness-invalid-room');return {status:'isolated-conflict',edges:[]}}
 if(derive&&r.boundaryWitnesses!==undefined){fail('conflicting-boundary-witness-modes');return {status:'isolated-conflict',edges:[]}}
 const raw=derive?deriveFiniteWitnesses(r,boundary,entities,sourceIds,fail):r.boundaryWitnesses;
 if(!Array.isArray(raw)||raw.length>8192){fail('invalid-boundary-witness-list');return {status:'isolated-conflict',edges:[]}}
 const rings=[boundary.poly,...boundary.holes],edges=rings.map(ring=>ring.map(()=>[])),seen=new Set();
 for(const [witnessIndex,w] of raw.entries()){
  if(!w||typeof w!=='object'||!Number.isInteger(w.ringIndex)||!Number.isInteger(w.edgeIndex)||!Number.isInteger(w.segmentIndex)||w.ringIndex<0||w.edgeIndex<0||w.segmentIndex<0||typeof w.entityId!=='string'){
   fail('invalid-boundary-witness-reference',{witnessIndex});continue;
  }
  const {entityId,ringIndex,edgeIndex,segmentIndex}=w,detail={witnessIndex,entityId,ringIndex,edgeIndex,segmentIndex};
  const key=JSON.stringify([entityId,segmentIndex,ringIndex,edgeIndex]);
  if(seen.has(key)){fail('duplicate-boundary-witness',detail);continue}seen.add(key);
  const ring=rings[ringIndex],e=entities.get(entityId);
  if(!ring||edgeIndex>=ring.length){fail('boundary-witness-edge-not-found',detail);continue}
  if(!e||!sourceIds.has(entityId)||e.levelId!==r.levelId||e.frameId!==r.frameId||!['wall','column','door','window'].includes(e.kind)){
   fail('boundary-witness-source-mismatch',detail);continue;
  }
  const segments=e.boundaryFaceSegmentsM;
  const seg=Array.isArray(segments)&&segments.length<=512?segments[segmentIndex]:null;
  if(!Array.isArray(seg)||seg.length!==2||!seg.every(point)||Math.hypot(seg[1][0]-seg[0][0],seg[1][1]-seg[0][1])<=1e-9){
   fail('invalid-boundary-witness-segment',detail);continue;
  }
  const a=ring[edgeIndex],b=ring[(edgeIndex+1)%ring.length],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  const derived=derive?finiteSourceSpan(seg,a,b):null;
  const active=derive?derived?.segment:seg;
  if(!Number.isFinite(length)||!active||!active.every(q=>onSegment(q,a,b))){
   fail('boundary-witness-segment-off-edge',detail);continue;
  }
  const k=Math.abs(dx)>=Math.abs(dy)?0:1,project=q=>Math.max(0,Math.min(length,(q[k]-a[k])/(b[k]-a[k])*length));
  const u=project(active[0]),v=project(active[1]);
  if(!Number.isFinite(u)||!Number.isFinite(v)||Math.abs(v-u)<=1e-9){fail('invalid-boundary-witness-span',detail);continue}
  edges[ringIndex][edgeIndex].push({entityId,segmentIndex,fromM:Math.min(u,v),toM:Math.max(u,v),...(derive?{sourceSpan:derived.sourceSpan,sourceSegmentM:seg.map(q=>[...q]),coveredSegmentM:active.map(q=>[...q])}:{})});
 }
 const rows=[];
 for(const [ringIndex,ring] of rings.entries())for(const [edgeIndex,a] of ring.entries()){
  const b=ring[(edgeIndex+1)%ring.length],length=Math.hypot(b[0]-a[0],b[1]-a[1]),spans=edges[ringIndex][edgeIndex].sort((a,b)=>a.fromM-b.fromM||a.toM-b.toM||a.entityId.localeCompare(b.entityId)||a.segmentIndex-b.segmentIndex);
  if(!Number.isFinite(length)){fail('boundary-witness-nonfinite-edge',{ringIndex,edgeIndex});continue}
  let end=0,covered=0;const gaps=[];
  for(const span of spans){
   if(derive&&span.fromM<end-1e-9)fail('derived-boundary-competing-coverage',{ringIndex,edgeIndex,entityId:span.entityId,segmentIndex:span.segmentIndex,fromM:span.fromM,toM:Math.min(end,span.toM)});
   if(span.fromM>end+1e-9)gaps.push({fromM:end,toM:span.fromM});
   covered+=Math.max(0,span.toM-Math.max(end,span.fromM));end=Math.max(end,span.toM);
  }
  if(length>end+1e-9)gaps.push({fromM:end,toM:length});
  if(gaps.length)fail('boundary-witness-uncovered-edge',{ringIndex,edgeIndex,gaps});
  rows.push({ringIndex,edgeIndex,lengthM:length,coveredLengthM:covered,gaps,spans});
 }
 return {status:issues.length===start?'complete-reviewable-geometry':'isolated-conflict',edges:rows};
}


/** Recover only a bounded face of explicitly selected, normalized source segments.
 * Node at existing exact endpoints or independently reprojected exact native finite-segment endpoint witnesses; never round or snap. An inner cycle is a
 * void only when every edge is explicit column evidence. Area is not an input.
 */
function recoverFiniteBoundary(r,entities,sourceIds){
 const seed=r.recoverySeedM;
 const fail=(code,detail={})=>({status:'isolated-conflict',issue:{code,...detail}});
 const bounded=p=>point(p)&&p.every(v=>Math.abs(v)<=1e6);
 if(!bounded(seed)||r.boundary!==undefined||r.boundaryWitnesses!==undefined||r.deriveBoundaryWitnesses===false)
  return fail('recovery-invalid-or-competing-input');
 const raw=[],vertices=new Map(),worldVertices=new Map(),nativeProjectionJunctions=[],key=p=>JSON.stringify(p);
 for(const id of sourceIds){
  const e=entities.get(id);
  if(!e||e.levelId!==r.levelId||e.frameId!==r.frameId||!['wall','column','door','window'].includes(e.kind))
   return fail('recovery-invalid-source',{entityId:id});
  if(!Array.isArray(e.boundaryFaceSegmentsM)||!e.boundaryFaceSegmentsM.length)
   return fail('recovery-missing-source-segments',{entityId:id});
  for(const [segmentIndex,seg] of e.boundaryFaceSegmentsM.entries()){
   if(!Array.isArray(seg)||seg.length!==2||!seg.every(bounded)||Math.hypot(seg[1][0]-seg[0][0],seg[1][1]-seg[0][1])<=1e-9)
    return fail('recovery-invalid-segment',{entityId:id,segmentIndex});
   const world=e[nativeWorldSegments]?.[segmentIndex]??null;
   raw.push({seg,id,segmentIndex,kind:e.kind,world});
   if(raw.length>512)return fail('recovery-segment-budget');
   for(const [endpoint,p] of seg.entries()){
    const k=key(p);vertices.set(k,p);
    const rows=worldVertices.get(k)??[];
    rows.push({world:world?.[endpoint]??null,entityId:id,segmentIndex,endpoint});
    worldVertices.set(k,rows);
   }
  }
 }
 const exactOn=(p,a,b)=>cross(a,b,p)===0&&p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);
 const nodes=new Map(),edges=new Map(),edgeKey=(a,b)=>JSON.stringify([a,b].sort());
 for(const {seg:[a,b],id,segmentIndex,kind,world} of raw){
  const k=Math.abs(b[0]-a[0])>=Math.abs(b[1]-a[1])?0:1;
  const split=[...vertices.values()].filter(p=>{
   if(key(p)===key(a)||key(p)===key(b))return true;
   const exact=exactOn(p,a,b),rows=worldVertices.get(key(p))??[],wp=rows[0]?.world;
   if(!world||!wp||rows.some(q=>!q.world||key(q.world)!==key(wp)))return exact;
   const native=nativeFiniteSpan(world[0],world[1],wp);
   // Do not close a real gap in the original world coordinates.
   if(!native)return false;
   if(exact)return true;
   if(!onSegment(p,a,b))return false;
   nativeProjectionJunctions.push({entityId:id,segmentIndex,sourceWorldSegmentM:world.map(q=>[...q]),
    sourceWorldPointM:[...wp],projectedPointM:[...p],endpointSources:rows.map(({entityId,segmentIndex,endpoint})=>({entityId,segmentIndex,endpoint}))});
   return true;
  }).sort((u,v)=>u[k]-v[k]);
  for(let j=1;j<split.length;j++){
   const u=key(split[j-1]),v=key(split[j]),ek=edgeKey(u,v);
   if(edges.has(ek))return fail('recovery-competing-source-coverage',{entityId:id,segmentIndex,otherEntityId:edges.get(ek).id});
   if(Math.hypot(split[j][0]-split[j-1][0],split[j][1]-split[j-1][1])<=1e-9)return fail('recovery-subresolution-edge',{entityId:id,segmentIndex});
   edges.set(ek,{u,v,id,segmentIndex,kind});
   if(edges.size>2048)return fail('recovery-atomic-edge-budget');
   for(const [p,q] of [[u,v],[v,u]]){if(!nodes.has(p))nodes.set(p,[]);nodes.get(p).push(q)}
  }
 }
 const es=[...edges.values()],opposite=(x,y)=>(x>0&&y<0)||(x<0&&y>0);
 for(let i=0;i<es.length;i++){
  const e=es[i],a=vertices.get(e.u),b=vertices.get(e.v);
  if(exactOn(seed,a,b))return fail('recovery-seed-on-source',{entityId:e.id,segmentIndex:e.segmentIndex});
  for(let j=i+1;j<es.length;j++){
   const f=es[j],c=vertices.get(f.u),d=vertices.get(f.v);
   if(opposite(cross(a,b,c),cross(a,b,d))&&opposite(cross(c,d,a),cross(c,d,b)))
    return fail('recovery-unwitnessed-crossing',{entityId:e.id,otherEntityId:f.id});
  }
 }
 for(const [u,ns] of nodes){
  const p=vertices.get(u);
  ns.sort((a,b)=>{const q=vertices.get(a),s=vertices.get(b);return Math.atan2(q[1]-p[1],q[0]-p[0])-Math.atan2(s[1]-p[1],s[0]-p[0])});
 }
 const visited=new Set(),faces=[],directed=(u,v)=>JSON.stringify([u,v]);
 for(const e of es)for(const [a,b] of [[e.u,e.v],[e.v,e.u]]){
  if(visited.has(directed(a,b)))continue;
  let u=a,v=b;const ring=[],usedEdges=[];
  while(!visited.has(directed(u,v))){
   visited.add(directed(u,v));ring.push(vertices.get(u));usedEdges.push(edgeKey(u,v));
   const ns=nodes.get(v),next=ns[(ns.indexOf(u)+ns.length-1)%ns.length];u=v;v=next;
   if(ring.length>2*es.length)return fail('recovery-traversal-budget');
  }
  if(u!==a||v!==b)return fail('recovery-inconsistent-topology');
  if(ring.length<3||signedArea(ring)<=0)continue;
  const closed=[...ring,ring[0]],check=validateRing({closed:true,vertices:closed});
  if(check.valid)faces.push({ring,closed,usedEdges});
 }
 const containing=faces.filter(f=>strictlyInside(seed,f.ring));
 if(containing.length!==1)return fail('recovery-no-unique-bounded-face',{candidateCount:containing.length});
 const face=containing[0],holes=[],boundaryEdges=new Set(face.usedEdges);
 for(const inner of faces){
  if(inner===face||!inner.ring.some(p=>strictlyInside(p,face.ring)))continue;
  if(!inner.ring.every(p=>strictlyInside(p,face.ring))||ringsTouch(inner.ring,face.ring))
   return fail('recovery-ambiguous-inner-cycle');
  if(!inner.usedEdges.every(k=>edges.get(k).kind==='column'))return fail('recovery-unclassified-inner-cycle');
  holes.push(inner.closed);for(const k of inner.usedEdges)boundaryEdges.add(k);
 }
 for(const [k,e] of edges){
  if(boundaryEdges.has(k))continue;
  const a=vertices.get(e.u),b=vertices.get(e.v),mid=[a[0]+(b[0]-a[0])/2,a[1]+(b[1]-a[1])/2];
  if(strictlyInside(mid,face.ring))return fail('recovery-unused-interior-edge',{entityId:e.id,segmentIndex:e.segmentIndex});
 }
 const boundary={closed:true,vertices:face.closed.map(p=>[...p]),holes:holes.map(h=>h.map(p=>[...p]))};
 if(!validateBoundary(boundary).valid)return fail('recovery-invalid-face');
 return {status:'candidate-only',seedM:[...seed],boundary,method:'exact-source-endpoint-faces/1',sourcePoolIds:[...sourceIds].sort(),
  usedSourceEntityIds:[...new Set([...boundaryEdges].map(k=>edges.get(k).id))].sort(),...(nativeProjectionJunctions.length?{nativeProjectionJunctions}:{}),engineeringApproved:false,quantityEligible:false};
}

const name=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function statedAreaFromText(value){const matches=[...value.normalize('NFKC').matchAll(/(?<![\w.,+\-−])((?:[+\-−]\s*)?\d+(?:[.,]\d+)?)\s*m2(?![\w])/giu)];if(matches.length!==1)return {status:matches.length?'ambiguous':'missing',value:null};return {status:'found',value:Number(matches[0][1].replace(/\s/g,'').replace('−','-').replace(',','.'))}}
export function indexMultilevelCADEvidence(input,{areaToleranceM2=.01}={}){
 obj(input,'input');if(!Number.isFinite(areaToleranceM2)||areaToleranceM2<0||areaToleranceM2>1)bad('area tolerance invalid');
 const levels=index(input.levels,'levels'),rooms=index(input.rooms,'rooms'),labels=index(input.labels,'labels'),entities=index(input.entities,'entities');
 for(const l of levels.values()){text(l.frameId,'frame');num(l.elevationM,'elevation')}
 for(const e of entities.values()){const l=levels.get(text(e.levelId,'entity level'));if(!l||l.frameId!==e.frameId)bad('entity level/frame mismatch '+e.id);if(!['wall','column','door','window','dimension','other'].includes(e.kind))bad('unsupported entity kind')}
 const prepared=[];
 for(const original of rooms.values()){
  let r=original;
  const l=levels.get(text(r.levelId,'room level'));
  if(!l||l.frameId!==r.frameId)bad('room level/frame mismatch '+r.id);
  const refs=list(r.sourceEntityIds??[],'room refs'),sourceIssues=[],sourceCounts={wall:0,column:0,door:0,window:0},seen=new Set();
  for(const raw of refs){
   const id=text(raw,'entity ref');
   if(seen.has(id)){sourceIssues.push({code:'duplicate-room-source-entity',entityId:id});continue}
   seen.add(id);const e=entities.get(id);
   if(!e){sourceIssues.push({code:'missing-room-source-entity',entityId:id});continue}
   if(e.levelId!==r.levelId||e.frameId!==r.frameId){sourceIssues.push({code:'room-source-level-frame-mismatch',entityId:id,sourceLevelId:e.levelId,sourceFrameId:e.frameId});continue}
   if(!Object.prototype.hasOwnProperty.call(sourceCounts,e.kind)){sourceIssues.push({code:'unsupported-room-source-kind',entityId:id,kind:e.kind});continue}
   sourceCounts[e.kind]++;
  }
  if(sourceCounts.wall===0)sourceIssues.push({code:'room-wall-source-missing'});
  let recovery;
  if(r.recoverySeedM!==undefined){
   recovery=sourceIssues.length?{status:'isolated-conflict',issue:{code:'recovery-invalid-source-pool'}}:recoverFiniteBoundary(r,entities,seen);
   if(recovery.status==='candidate-only')r={...r,boundary:recovery.boundary,deriveBoundaryWitnesses:true};
   else {sourceIssues.push(recovery.issue);r={...r,boundary:{closed:false,vertices:[]}}}
  }
  const boundary=validateBoundary(r.boundary);
  if(!boundary.valid)sourceIssues.push({code:'room-boundary-invalid',boundaryIssues:[...boundary.issues]});
  const boundaryWitness=reviewBoundaryWitnesses(r,boundary,entities,seen,sourceIssues);
  prepared.push({r,...boundary,boundaryWitness,sourceIds:[...seen].sort(),sourceCounts,sourceIssues,recovery});
 }
 isolateRoomOverlaps(prepared);
 const names=new Map();for(const r of rooms.values()){const k=r.levelId+'|'+name(text(r.name,'room name'));names.set(k,[...(names.get(k)||[]),r.id])}
 for(const x of prepared){const ids=names.get(x.r.levelId+'|'+name(x.r.name));if(ids.length>1)x.sourceIssues.push({code:'duplicate-room-name',roomIds:[...ids].sort()})}
 const labelNames=new Map();for(const a of labels.values()){const k=a.levelId+'|'+a.frameId+'|'+name(text(a.text,'label text'));labelNames.set(k,[...(labelNames.get(k)||[]),a.id])}
 const rows=[];
 for(const a of labels.values()){const l=levels.get(text(a.levelId,'label level'));if(!l||l.frameId!==a.frameId)bad('label level/frame mismatch '+a.id);if(!point(a.point))bad('invalid label point '+a.id);const refs=list(a.sourceEntityIds??[],'label refs');for(const id of refs){const e=entities.get(text(id,'label ref'));if(!e)bad('missing label source entity '+id);if(e.levelId!==a.levelId||e.frameId!==a.frameId)bad('label source entity not on explicit level '+a.id)}
 const inside=prepared.filter(x=>x.valid&&x.r.frameId===a.frameId&&containsRoom(a.point,x)),same=inside.filter(x=>x.r.levelId===a.levelId),other=inside.filter(x=>x.r.levelId!==a.levelId),c=[];
 if(other.length)c.push({code:'wrong-level-spatial-overlap',roomIds:other.map(x=>x.r.id).sort()});
 if(same.length!==1)c.push({code:same.length?'ambiguous-room-containment':'no-room-containment',roomIds:same.map(x=>x.r.id).sort()});
 const chosen=same.length===1?same[0]:null;
 const refSeen=new Set();for(const id of refs){if(refSeen.has(id))c.push({code:'duplicate-label-source-entity',entityId:id});refSeen.add(id)}
 // An unresolved annotation must not establish a room/opening match even when its numeric area agrees.
 if(/[?？]/u.test(a.text))c.push({code:'area-label-question-mark',labelId:a.id});
 const textArea=statedAreaFromText(text(a.text,'label text'));if(textArea.status!=='found')c.push({code:textArea.status==='missing'?'area-text-value-missing':'area-text-value-ambiguous',labelId:a.id});else if(textArea.value<=0||a.areaM2===null||Math.abs(textArea.value-num(a.areaM2,'annotation area'))>areaToleranceM2)c.push({code:'area-text-field-disagreement',labelId:a.id,textAreaM2:textArea.value,fieldAreaM2:a.areaM2});
 if(chosen){if(onRing(a.point,chosen.poly))c.push({code:'area-label-on-outer-boundary',roomId:chosen.r.id});if(onHole(a.point,chosen))c.push({code:'area-label-on-hole-boundary',roomId:chosen.r.id});for(const issue of chosen.sourceIssues)c.push({...issue,roomId:chosen.r.id});const stated=a.areaM2===null?null:num(a.areaM2,'annotation area');if(stated!==null&&(stated<=0||Math.abs(stated-chosen.area)>areaToleranceM2))c.push({code:'area-disagreement',roomId:chosen.r.id,statedAreaM2:stated,boundaryAreaM2:chosen.area,deltaM2:stated-chosen.area})}
 const duplicates=labelNames.get(a.levelId+'|'+a.frameId+'|'+name(a.text))||[];if(duplicates.length>1)c.push({code:'duplicate-area-label-text',labelIds:[...duplicates].sort()});
 rows.push({labelId:a.id,text:a.text,levelId:a.levelId,frameId:a.frameId,point:[...a.point],sourceEntityIds:[...refs].sort(),candidateRoomId:chosen?.r.id??null,roomSourceEntityIds:chosen?[...(chosen.r.sourceEntityIds??[])].sort():[],status:c.length?'isolated-conflict':'reviewable-source-match',conflicts:c})}
 // Do not silently choose between independent visible area labels claiming one room.
 const claims=new Map();for(const row of rows){if(row.candidateRoomId!==null){const group=claims.get(row.candidateRoomId)||[];group.push(row);claims.set(row.candidateRoomId,group)}}
 for(const x of prepared){const group=claims.get(x.r.id)||[];if(group.length>1){
  const issue={code:'multiple-area-labels-for-room',labelIds:group.map(y=>y.labelId).sort()};
  x.sourceIssues.push(issue);for(const row of group){row.conflicts.push({...issue,roomId:x.r.id});row.status='isolated-conflict'}
 }}
 const roomRows=prepared.map(x=>({roomId:x.r.id,levelId:x.r.levelId,frameId:x.r.frameId,closed:x.r.boundary?.closed===true&&x.r.boundary?.vertices?.length>=4,boundaryValid:x.valid,boundaryIssues:x.issues,boundaryAreaM2:x.area,grossBoundaryAreaM2:x.grossArea,holeAreaM2:x.holeArea,holeCount:x.r.boundary?.holes===undefined?0:Array.isArray(x.r.boundary.holes)?x.r.boundary.holes.length:null,sourceEntityIds:x.sourceIds,sourceEntityCounts:x.sourceCounts,boundaryWitness:x.boundaryWitness,...(x.recovery?{boundaryRecovery:x.recovery}:{}),sourceEvidenceIssues:x.sourceIssues,sourceEvidenceStatus:x.sourceIssues.length?'isolated-conflict':'reviewable-source-evidence',duplicateName:(names.get(x.r.levelId+'|'+name(x.r.name))||[]).length>1}));
 return {schemaVersion:1,units:'m',areaToleranceM2,rooms:roomRows,labels:rows,summary:{roomCount:roomRows.length,labelCount:rows.length,reviewable:rows.filter(x=>x.status==='reviewable-source-match').length,isolated:rows.filter(x=>x.status==='isolated-conflict').length},engineeringApproved:false,quantityEligible:false,scope:'Source index and optional exact finite source-face candidate recovery only: no raw CAD interpretation, room authoring, boundary repair, quantity approval or engineering acceptance.'}
}
/** Review evidence from an explicitly admitted, digest-checked DXF report.
 * Caller must first perform the existing reviewed-floor-delivery admission.
 * No inferred faces, opening geometry or engineering approval.
 */
export function reviewAdmittedCADRoomFaces(floor,report){
 const rw=report.roomWallReview,room=rw.roomBoundary,frameId=floor.levelId+'|'+floor.room.id;
 const place=p=>p.map((v,j)=>v+floor.translation[j]);
 const closed=ring=>[...ring.map(place),place(ring[0])];
 const entities=[],boundaryWitnesses=[],sourceBindings=[];
 for(const w of floor.walls){
  const row=rw.wallRecords.find(q=>JSON.stringify(q.linePaths)===JSON.stringify(w.linePaths));
  if(!row||row.matches.length!==1||row.matches[0].localSide!=='outside-room-side')continue;
  const match=row.matches[0],face=row.sourceLines[0];
  const segment=face.projection.pointsMetres.map(p=>place(p.uvMetres));
  entities.push({id:w.id,kind:'wall',levelId:floor.levelId,frameId,boundaryFaceSegmentsM:[segment]});
  boundaryWitnesses.push({entityId:w.id,ringIndex:match.ringIndex,edgeIndex:match.edgeIndex,segmentIndex:0});
  sourceBindings.push({entityId:w.id,handlePath:row.linePaths[0],segmentM:segment,ringIndex:match.ringIndex,edgeIndex:match.edgeIndex});
 }
 const result=indexMultilevelCADEvidence({levels:[{id:floor.levelId,frameId,elevationM:floor.elevation}],entities,
  rooms:[{id:floor.room.id,name:floor.room.name,levelId:floor.levelId,frameId,
   boundary:{closed:true,vertices:closed(room.profile),holes:room.holes.map(closed)},sourceEntityIds:entities.map(e=>e.id),boundaryWitnesses}],labels:[]});
 return {roomId:floor.room.id,levelId:floor.levelId,frameId,sourceSHA256:floor.sourceSHA256,
  reportSHA256:floor.reportSHA256,projectionEvidenceSHA256:report.projectionEvidenceSHA256,
  translationM:[...floor.translation],sourceBindings,evidence:result.rooms[0],
  areaLabelEvidence:'not-supplied',openingAndColumnEvidence:'not-evaluated-by-this-adapter',
  crossRoomEvidence:'not-evaluated-by-this-adapter',engineeringApproved:false,quantityEligible:false};
}

/** Bridge the existing dxf-spatial-candidates.py report into exact source recovery.
 * Explicit specialist selection only; no semantic inference from layer names or text.
 * The caller must replay the original DXF and independently pin its report/selection.
 * Matching report fields here is not cryptographic verification of the report itself.
 * Native straight segments only; no synthesized opening or projected-gap bridges.
 */
/** Opt-in, user-declared layer roles. These are finite boundary candidates,
 * not wall solids or automatically recognized CAD symbols. One incomplete
 * nominated floor pool is isolated rather than silently closing partial faces.
 */
function expandWallColumnLayerCandidates(s,report,visible,key){
 const rules=list(s.wallColumnLayers,'wall/column layer rules',16);
 if(!rules.length)bad('empty wall/column layer rules');
 const roles=new Map(),seen=new Set(),problems=[],entities=[],explicit=list(s.entities,'selected native entities',8192);
 const rooms=list(s.rooms,'selected rooms',4096);
 for(const rule of rules){
  obj(rule,'wall/column layer rule');
  const layer=text(rule.layer,'declared layer'),folded=layer.toLowerCase();
  if(Object.keys(rule).length!==2||layer!==layer.trim()||['0','defpoints'].includes(folded)||
     roles.has(folded)||!['wall','column'].includes(rule.kind))bad('invalid or competing wall/column layer rule');
  roles.set(folded,rule.kind);
 }
 const explicitPaths=new Set(explicit.map(e=>key(e.handlePath)));
 const explicitIds=new Set(explicit.map(e=>e.id));
 const role=q=>typeof q.effectiveLayer==='string'?roles.get(q.effectiveLayer.toLowerCase()):undefined;
 let segments=0;
 for(const q of list(report.records,'spatial records',100000)){
  const kind=role(q);if(!kind)continue;
  seen.add(q.effectiveLayer.toLowerCase());
  const k=key(q.handlePath),pts=q.projection?.pointsMetres;
  const n=Array.isArray(pts)?(q.closed===true?pts.length:pts.length-1):0;
  const validPoint=p=>p&&point(p.uvMetres)&&Number.isFinite(p.signedDistanceMetres)&&Math.abs(p.signedDistanceMetres)<=1e-9;
  if(!k||q.handlePath.length!==1||!visible(k)||!['LINE','LWPOLYLINE','POLYLINE'].includes(q.type)||
     (q.type==='LINE'&&(n!==1||q.closed===true))||n<1||n>512||!pts.every(validPoint)){
   problems.push({layer:q.effectiveLayer,handlePath:q.handlePath,reason:'nominated-layer-hidden-nonplanar-nested-or-unsupported'});continue;
  }
  if(explicitPaths.has(k)){
   problems.push({layer:q.effectiveLayer,handlePath:q.handlePath,reason:'nominated-layer-competes-with-explicit-selection'});continue;
  }
  const id='layer:'+s.levelId+':'+k;
  if(id.length>160||explicitIds.has(id))bad('layer candidate identity collision');
  segments+=n;
  if(segments>512){
   problems.push({layer:q.effectiveLayer,handlePath:q.handlePath,reason:'nominated-layer-segment-budget'});break;
  }
  entities.push({id,kind,handlePath:[...q.handlePath],segmentIndices:Array.from({length:n},(_,i)=>i)});
 }
 for(const q of list(report.omissions,'spatial omissions',100000)){
  if(role(q)){
   seen.add(q.effectiveLayer.toLowerCase());
   problems.push({layer:q.effectiveLayer,handlePath:q.handlePath,reason:'nominated-layer-omitted-entity'});
  }
 }
 for(const layer of roles.keys())if(!seen.has(layer))problems.push({layer,reason:'nominated-layer-no-source-record'});
 const receipt={levelId:s.levelId,rules:rules.map(r=>({...r})),candidateOnly:true,
  status:problems.length?'isolated-conflict':'candidate-pool',candidates:entities,problems};
 if(problems.length)return {receipt,selection:null};
 const ids=entities.map(e=>e.id);
 return {receipt,selection:{...s,entities:[...explicit,...entities],
  rooms:rooms.map(r=>({...r,sourceEntityIds:[...list(r.sourceEntityIds,'selected room source IDs',8192),...ids]}))}};
}

/** Bind a real finite threshold to an actual open leaf and circular swing.
 * Only the original threshold LINE becomes a room boundary. A declared
 * definition layer distinguishes closed threshold from the open leaf.
 */
function matchThresholdSwing(root,rows,validLine,thresholdLayer){
 const lines=rows.filter(validLine),arcs=rows.filter(q=>q.type==='ARC');
 const scale=root.scale;
 if(rows.length!==3||lines.length!==2||arcs.length!==1||!Array.isArray(scale)||scale.length!==3||
   !scale.every(x=>Number.isFinite(x)&&Math.abs(x)>=1e-9)||
   Math.abs(Math.abs(scale[0])-Math.abs(scale[1]))>1e-12*Math.abs(scale[0]))return null;
 const arc=arcs[0],p=arc.projection?.pointsMetres;
 if(!Number.isFinite(arc.arcSweepDegrees)||arc.arcSweepDegrees<=0||arc.arcSweepDegrees>180||
   !Array.isArray(p)||p.length!==4||!p.every(v=>v&&point(v.uvMetres)&&Number.isFinite(v.signedDistanceMetres)&&Math.abs(v.signedDistanceMetres)<=1e-9))return null;
 const [c,a,m,b]=p.map(v=>v.uvMetres);
 const distance=(u,v)=>Math.hypot(u[0]-v[0],u[1]-v[1]);
 const radius=distance(c,a),tol=1e-8;
 if(radius<=tol||distance(a,b)<=tol||Math.abs(distance(c,m)-radius)>tol||Math.abs(distance(c,b)-radius)>tol)return null;
 const same=(l,u,v)=>{
  const [x,y]=l.projection.pointsMetres.map(q=>q.uvMetres);
  return Math.min(Math.max(distance(x,u),distance(y,v)),Math.max(distance(y,u),distance(x,v)))<=tol;
 };
 const matches=[];
 for(const [threshold,leaf] of [lines,[lines[1],lines[0]]]){
  for(const [closed,opened] of [[a,b],[b,a]]){
   if(typeof threshold.sourceLayer==='string'&&threshold.sourceLayer.toLowerCase()===thresholdLayer&&
      typeof leaf.sourceLayer==='string'&&leaf.sourceLayer.toLowerCase()!==thresholdLayer&&
      same(threshold,c,closed)&&same(leaf,c,opened))matches.push({threshold,leaf,arc,hingeM:c,closedEndpointM:closed,openEndpointM:opened,sweepDegrees:arc.arcSweepDegrees});
  }
 }
 return matches.length===1?matches[0]:null;
}

/** Opt-in finite opening boundary roles, including explicitly distinguished swing symbols.
 * A declared plain layer admits only top-level LINE spans. A named block rule
 * admits only a visible top-level INSERT with exactly one direct LINE child.
 * Mixed, hidden, incomplete and competing geometry never repairs a wall gap.
 */
function expandOpeningBoundaryCandidates(s,report,visible,key){
 const rules=list(s.openingBoundaryLayers,'opening boundary layer rules',16);
 if(!rules.length)bad('empty opening boundary layer rules');
 const reserved=new Set((s.wallColumnLayers??[]).map(r=>r.layer.toLowerCase()));
 const roles=new Map(),explicit=list(s.entities,'selected native entities',8192);
 const explicitPaths=new Set(explicit.map(e=>key(e.handlePath))),explicitIds=new Set(explicit.map(e=>e.id));
 const rows=list(report.records,'spatial records',100000),omissions=list(report.omissions,'spatial omissions',100000);
 const children=new Map(),omittedChildren=new Map();
 function collect(q,map){
  if(q.handlePath.length>1){const root=q.handlePath[0];if(!map.has(root))map.set(root,[]);map.get(root).push(q)}
 }
 for(const q of rows)collect(q,children);
 for(const q of omissions)collect(q,omittedChildren);
 for(const r of rules){
  obj(r,'opening boundary layer rule');
  const layer=text(r.layer,'opening layer'),fold=layer.toLowerCase(),named=Object.hasOwn(r,'blockName'),swing=Object.hasOwn(r,'thresholdChildLayer');
  if(swing&&(!named||r.kind!=='door'||typeof r.thresholdChildLayer!=='string'||!r.thresholdChildLayer.trim()||r.thresholdChildLayer!==r.thresholdChildLayer.trim()||['0','defpoints'].includes(r.thresholdChildLayer.toLowerCase())))bad('invalid swing threshold child layer');
  if(Object.keys(r).length!==(named?(swing?4:3):2)||layer!==layer.trim()||['0','defpoints'].includes(fold)||
    roles.has(fold)||reserved.has(fold)||!['door','window'].includes(r.kind))bad('invalid or competing opening boundary rule');
  if(named){const n=text(r.blockName,'declared opening block');if(n!==n.trim())bad('invalid declared opening block')}
  roles.set(fold,r);
 }
 const role=q=>typeof q.effectiveLayer==='string'?roles.get(q.effectiveLayer.toLowerCase()):undefined;
 const problems=[],entities=[],witnesses=[],seen=new Set(),accounted=new Set();
 const problem=(q,reason)=>problems.push({layer:q.effectiveLayer,handlePath:q.handlePath,reason});
 const validLine=q=>{
  const p=q?.projection?.pointsMetres;
  return q?.type==='LINE'&&q.closed!==true&&Array.isArray(p)&&p.length===2&&
   p.every(v=>v&&point(v.uvMetres)&&Number.isFinite(v.signedDistanceMetres)&&Math.abs(v.signedDistanceMetres)<=1e-9)&&
   Math.hypot(p[0].uvMetres[0]-p[1].uvMetres[0],p[0].uvMetres[1]-p[1].uvMetres[1])>1e-9;
 };
 for(const q of rows){
  const rule=role(q);if(!rule||q.handlePath.length!==1)continue;
  seen.add(rule.layer.toLowerCase());
  const root=key(q.handlePath);accounted.add(root);
  if(!visible(root)){problem(q,'opening-boundary-hidden');continue}
  let line=q,swingWitness=null;
  if(rule.blockName!==undefined){
   const descendants=children.get(root)||[];
   if(q.type!=='INSERT'||typeof q.blockName!=='string'||q.blockName.toLowerCase()!==rule.blockName.toLowerCase()||
      descendants.length!==(rule.thresholdChildLayer!==undefined?3:1)||(omittedChildren.get(root)||[]).length!==0){
    problem(q,'opening-block-identity-or-contents-ambiguous');continue;
   }
   if(rule.thresholdChildLayer!==undefined){
    if(descendants.some(d=>d.handlePath.length!==2||!visible(key(d.handlePath))||
      (role(d)&&role(d)!==rule)||reserved.has(String(d.effectiveLayer).toLowerCase())||
      explicitPaths.has(key(d.handlePath)))){
     problem(q,'swing-block-child-hidden-or-competing');continue;
    }
    swingWitness=matchThresholdSwing(q,descendants,validLine,rule.thresholdChildLayer.toLowerCase());
    if(!swingWitness){problem(q,'swing-threshold-leaf-arc-not-unique');continue}
    line=swingWitness.threshold;
    for(const d of descendants)accounted.add(key(d.handlePath));
   }else{
    line=descendants[0];
    if(line.handlePath.length!==2||role(line)!==rule||!visible(key(line.handlePath))){
     problem(q,'opening-block-child-hidden-or-competing-layer');continue;
    }
    accounted.add(key(line.handlePath));
   }
  }
  const k=key(line.handlePath);
  if(!validLine(line)||(!rule.blockName&&q.type!=='LINE')){
   problem(q,'opening-boundary-not-single-planar-line');continue;
  }
  if(explicitPaths.has(root)||explicitPaths.has(k)){
   problem(q,'opening-boundary-competes-with-explicit-selection');continue;
  }
  const id='opening:'+s.levelId+':'+k;
  if(id.length>160||explicitIds.has(id))bad('opening candidate identity collision');
  if(entities.length>=512){problem(q,'opening-boundary-segment-budget');break}
  entities.push({id,kind:rule.kind,handlePath:[...line.handlePath],segmentIndices:[0]});
  witnesses.push({entityId:id,instancePath:[...q.handlePath],boundaryPath:[...line.handlePath],
   ...(rule.blockName!==undefined?{blockName:q.blockName}:{}),...(swingWitness?{swingWitness:{leafPath:[...swingWitness.leaf.handlePath],arcPath:[...swingWitness.arc.handlePath],hingeM:swingWitness.hingeM,closedEndpointM:swingWitness.closedEndpointM,openEndpointM:swingWitness.openEndpointM,sweepDegrees:swingWitness.sweepDegrees,thresholdChildLayer:rule.thresholdChildLayer}}:{}),layer:rule.layer,kind:rule.kind});
 }
 for(const q of rows)if(role(q)&&!accounted.has(key(q.handlePath)))
  problem(q,'opening-boundary-unclaimed-nested-or-unsupported');
 for(const q of omissions)if(role(q))problem(q,'opening-boundary-omitted-entity');
 for(const [fold,r] of roles)if(!seen.has(fold))problems.push({layer:r.layer,reason:'opening-layer-no-top-level-source'});
 const receipt={levelId:s.levelId,rules:rules.map(r=>({...r})),candidateOnly:true,
  status:problems.length?'isolated-conflict':'candidate-pool',candidates:entities,witnesses,problems};
 if(problems.length)return {receipt,selection:null};
 const ids=entities.map(e=>e.id);
 return {receipt,selection:{...s,entities:[...explicit,...entities],
  rooms:list(s.rooms,'selected rooms',4096).map(r=>({...r,sourceEntityIds:[...list(r.sourceEntityIds,'selected room source IDs',8192),...ids]}))}};
}

/** One row per bound opening, not per room or room's nominated source pool.
 * Use only finite spans actually witnessed on the recovered outer ring.
 * A single observed room never proves an exterior opening or wall host.
 */
function openingRoomAssociations(result,bindings,excluded){
 const byId=new Map(),badLevels=new Set(),claims=new Map(),labelMatches=new Set();
 for(const label of result.labels){
  if(label.status==='reviewable-source-match'&&label.candidateRoomId!==null)labelMatches.add(label.candidateRoomId);
  else badLevels.add(label.levelId);
 }
 for(const e of excluded)if(e.roomId||e.entityId)badLevels.add(e.levelId);
 for(const b of bindings)if(b.kind==='door'||b.kind==='window')byId.set(b.entityId,b);
 for(const room of result.rooms){
  if(room.sourceEvidenceStatus!=='reviewable-source-evidence'||room.boundaryWitness.status!=='complete-reviewable-geometry'||!labelMatches.has(room.roomId))badLevels.add(room.levelId);
  const boundary=room.boundaryRecovery?.boundary;
  for(const edge of room.boundaryWitness.edges)for(const span of edge.spans){
   const opening=byId.get(span.entityId);
   if(!opening||opening.levelId!==room.levelId||opening.frameId!==room.frameId)continue;
   const ring=edge.ringIndex===0?boundary?.vertices:boundary?.holes?.[edge.ringIndex-1];
   const segment=opening.segments[span.segmentIndex]?.segmentM;
   let side=0;
   if(edge.ringIndex===0&&ring&&segment){
    const a=ring[edge.edgeIndex],b=ring[edge.edgeIndex+1];
    if(point(a)&&point(b)){
     const [s,t]=segment;
     side=Math.sign(signedArea(ring.slice(0,-1)))*Math.sign((b[0]-a[0])*(t[0]-s[0])+(b[1]-a[1])*(t[1]-s[1]));
    }
   }
   if(!claims.has(span.entityId))claims.set(span.entityId,new Map());
   const roomMap=claims.get(span.entityId);
   if(!roomMap.has(room.roomId))roomMap.set(room.roomId,[]);
   roomMap.get(room.roomId).push({ringIndex:edge.ringIndex,edgeIndex:edge.edgeIndex,segmentIndex:span.segmentIndex,sourceSpan:span.sourceSpan,side});
  }
 }
 const rows=[];
 for(const [id,b] of byId){
  const segment=b.segments.length===1?b.segments[0]:null;
  const length=segment?Math.hypot(segment.segmentM[1][0]-segment.segmentM[0][0],segment.segmentM[1][1]-segment.segmentM[0][1]):null;
  const roomRows=[];
  for(const [roomId,spans] of (claims.get(id)||new Map())){
   const intervals=spans.map(s=>s.sourceSpan).filter(s=>Array.isArray(s)&&s.length===2&&s.every(Number.isFinite)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
   const sides=new Set(spans.map(s=>s.side));
   let end=0,complete=segment!==null&&intervals.length===spans.length&&spans.every(s=>s.ringIndex===0&&s.segmentIndex===0)&&sides.size===1&&!sides.has(0);
   for(const [lo,hi] of intervals){
    if(lo<0||hi>1||hi<=lo||Math.abs(lo-end)*(length??1)>1e-9)complete=false;
    end=Math.max(end,hi);
   }
   if(Math.abs(1-end)*(length??1)>1e-9)complete=false;
   roomRows.push({roomId,completeFiniteSpan:complete,interiorSide:sides.size===1?[...sides][0]:0,witnesses:spans});
  }
  roomRows.sort((a,b)=>a.roomId.localeCompare(b.roomId));
  const reasons=[];
  if(!segment)reasons.push('opening-not-single-finite-native-segment');
  if(badLevels.has(b.levelId))reasons.push('selected-floor-room-evidence-incomplete');
  if(!roomRows.length)reasons.push('no-actual-room-boundary-witness');
  if(roomRows.some(q=>!q.completeFiniteSpan))reasons.push('partial-or-competing-room-span');
  if(roomRows.length>2||roomRows.length===2&&roomRows[0].interiorSide===roomRows[1].interiorSide)reasons.push('ambiguous-room-sides');
  const status=reasons.length?'isolated-conflict':roomRows.length===2?'two-sided-candidate':'single-side-observed';
  rows.push({entityId:id,kind:b.kind,levelId:b.levelId,frameId:b.frameId,sourceSHA256:b.sourceSHA256,
   projectionEvidenceSHA256:b.projectionEvidenceSHA256,handlePath:b.handlePath,segments:b.segments,
   finiteSourceLengthM:length,roomAssociations:roomRows,status,reasons,
   candidateOnly:true,hostWallConfirmed:false,exteriorConfirmed:false,engineeringApproved:false,quantityEligible:false});
 }
 return rows;
}

/** Actual outer-room wall continuations at the two ends of an opening.
 * This is planar support evidence, not a wall host or a thickness inference.
 * Never extend, snap, or synthesize geometry. The 1 nm comparison is solely
 * for floating-point evaluation of already covered source spans.
 */
function openingWallContinuity(result,bindings,associations){
 const byRoom=new Map(result.rooms.map(r=>[r.roomId,r]));
 const byEntity=new Map(bindings.filter(b=>b.kind==='wall').map(b=>[b.entityId,b]));
 return associations.map(opening=>{
  const segment=opening.segments.length===1?opening.segments[0].segmentM:null;
  const endpoints=segment?segment.map((p,i)=>{
   const q=segment[1-i],length=Math.hypot(q[0]-p[0],q[1]-p[1]),dx=(q[0]-p[0])/length,dy=(q[1]-p[1])/length;
   const candidates=new Map();
   for(const {roomId} of opening.roomAssociations){
    const room=byRoom.get(roomId);
    for(const edge of room?.boundaryWitness.edges??[]){
     if(edge.ringIndex!==0)continue;
     for(const span of edge.spans){
      const wall=byEntity.get(span.entityId),native=wall?.segments[span.segmentIndex];
      if(!native||wall.levelId!==opening.levelId||wall.frameId!==opening.frameId||
         wall.sourceSHA256!==opening.sourceSHA256||wall.projectionEvidenceSHA256!==opening.projectionEvidenceSHA256)continue;
      const actual=native.segmentM,covered=span.coveredSegmentM;
      if(!Array.isArray(covered)||covered.length!==2||!covered.every(point))continue;
      // Both the original wall end and the actually covered room span must
      // touch this opening endpoint and continue away from the opening.
      const near=v=>Math.hypot(v[0]-p[0],v[1]-p[1])<=1e-9;
      const away=v=>Math.abs(dx*(v[1]-p[1])-dy*(v[0]-p[0]))<=1e-9&&
       dx*(v[0]-p[0])+dy*(v[1]-p[1])< -1e-9;
      if(![actual,covered].every(pair=>near(pair[0])&&away(pair[1])||near(pair[1])&&away(pair[0])))continue;
      const k=JSON.stringify([wall.entityId,native.nativeSegmentIndex]);
      if(!candidates.has(k))candidates.set(k,{entityId:wall.entityId,handlePath:wall.handlePath,
       nativeSegmentIndex:native.nativeSegmentIndex,segmentM:actual,roomIds:new Set()});
      candidates.get(k).roomIds.add(roomId);
     }
    }
   }
   const rows=[...candidates.values()].map(c=>({...c,roomIds:[...c.roomIds].sort()}))
    .sort((a,b)=>a.entityId.localeCompare(b.entityId)||a.nativeSegmentIndex-b.nativeSegmentIndex);
   return {endpointIndex:i,pointM:p,wallCandidates:rows,status:rows.length===0?'missing-wall-continuation':
    rows.length>1?'competing-wall-continuations':rows[0].roomIds.length!==opening.roomAssociations.length?
    'incomplete-room-support':'unique-observed-continuation'};
  }):[];
  const status=opening.status==='isolated-conflict'?'isolated-opening-conflict':
   endpoints.length===2&&endpoints.every(e=>e.status==='unique-observed-continuation')?
   'two-ended-planar-wall-support':'unresolved-wall-support';
  return {entityId:opening.entityId,levelId:opening.levelId,frameId:opening.frameId,
   sourceSHA256:opening.sourceSHA256,projectionEvidenceSHA256:opening.projectionEvidenceSHA256,
   handlePath:opening.handlePath,endpoints,status,candidateOnly:true,hostWallConfirmed:false,
   engineeringApproved:false,quantityEligible:false};
 });
}

/** A raw native span or text anchor cannot independently witness multiple
 * selected levels merely because its projection/frame was re-pinned.
 * Distinct handles in a shared CAD sheet remain supported. No coordinate inference.
 */
function isolateCrossLevelNativeReuse(result,bindings,excluded){
 const groups=new Map();
 for(const b of bindings){
  const claims=b.segments?b.segments.map(s=>({nativeSegmentIndex:s.nativeSegmentIndex})): [{nativeSegmentIndex:null}];
  for(const claim of claims){
   const key=JSON.stringify([b.sourceSHA256,b.handlePath,claim.nativeSegmentIndex]);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({b,...claim});
  }
 }
 const conflicts=[],affected=new Map();
 for(const group of groups.values()){
  const levelIds=[...new Set(group.map(x=>x.b.levelId))].sort();
  if(levelIds.length<2)continue;
  const {b,nativeSegmentIndex}=group[0];
  const conflict={code:'native-source-reused-across-levels',sourceSHA256:b.sourceSHA256,
   handlePath:b.handlePath,nativeSegmentIndex,levelIds};
  conflicts.push(conflict);
  for(const {b:q} of group){
   if(!affected.has(q.levelId))affected.set(q.levelId,new Set());
   affected.get(q.levelId).add(conflict);
   excluded.push({levelId:q.levelId,...(q.entityId?{entityId:q.entityId}:{roomId:q.roomId,labelId:q.labelId}),
    handlePath:q.handlePath,reason:conflict.code,nativeSegmentIndex,levelIds});
  }
 }
 for(const room of result.rooms){
  const issues=affected.get(room.levelId);
  if(issues){room.sourceEvidenceIssues.push({code:'native-source-reused-across-levels',conflictCount:issues.size});room.sourceEvidenceStatus='isolated-conflict'}
 }
 for(const label of result.labels){
  const issues=affected.get(label.levelId);
  if(issues){label.conflicts.push({code:'native-source-reused-across-levels',conflictCount:issues.size});label.status='isolated-conflict'}
 }
 result.summary.reviewable=result.labels.filter(l=>l.status==='reviewable-source-match').length;
 result.summary.isolated=result.labels.filter(l=>l.status==='isolated-conflict').length;
 return conflicts;
}

export function reviewProjectedCADRoomBatch(floors,options={}){
 const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
 const key=p=>Array.isArray(p)&&p.length>=1&&p.length<=33&&p.every(x=>typeof x==='string'&&/^[0-9A-F]{1,32}$/.test(x))?p.join('/'):null;
 const uv=p=>p&&point(p.uvMetres)&&Number.isFinite(p.signedDistanceMetres)&&Math.abs(p.signedDistanceMetres)<=1e-9?[...p.uvMetres]:null;
 const input={levels:[],entities:[],rooms:[],labels:[]},bindings=[],excluded=[],layerSelections=[],openingSelections=[],floorIds=new Set();
 const items=list(floors,'projected floors',128);
 for(const {report,selection:original} of items){
  let s=original;
  obj(s,'projected selection');obj(report,'spatial report');
  const levelId=text(s.levelId,'selected level'),frameId=text(s.frameId,'selected frame');
  if(floorIds.has(levelId))bad('duplicate projected level '+levelId);
  floorIds.add(levelId);
  if(!digest(s.sourceSHA256)||!digest(s.projectionEvidenceSHA256)||
     (s.unitEvidenceSHA256!==null&&!digest(s.unitEvidenceSHA256))||
     ['sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256'].some(k=>s[k]!==report[k])||
     report.candidateOnly!==true||report.engineeringApproved!==false||
     report.projectionEvidence?.frameId!==frameId||
     report.projectionEvidence?.sourceSHA256!==s.sourceSHA256||
     report.projectionEvidence?.unitEvidenceSHA256!==s.unitEvidenceSHA256)
   bad('projected source/frame binding mismatch '+levelId);
  input.levels.push({id:levelId,frameId,elevationM:num(s.elevationM,'elevation')});
  text(s.selectionSource,'selection source');
  const records=new Map(),omitted=new Set();
  for(const record of list(report.records,'spatial records',100000)){
   const k=key(record.handlePath);if(!k||records.has(k))bad('invalid/duplicate spatial record path');
   records.set(k,record);
  }
  for(const record of list(report.omissions,'spatial omissions',100000)){
   const k=key(record.handlePath);if(!k)bad('invalid spatial omission path');omitted.add(k);
  }
  const visible=k=>{
   const q=records.get(k);
   return q&&!q.hiddenOrUnresolvedDisplay&&!q.invisible&&!(q.flags&1)&&
    ![...omitted].some(o=>k===o||k.startsWith(o+'/'))?q:null;
  };
  if(s.wallColumnLayers!==undefined){
   const expanded=expandWallColumnLayerCandidates(s,report,visible,key);
   layerSelections.push(expanded.receipt);
   if(!expanded.selection){
    for(const room of list(s.rooms,'selected rooms',4096))
     excluded.push({levelId,roomId:text(room.id,'selected room id'),reason:'nominated-layer-pool-isolated'});
    continue;
   }
   s=expanded.selection;
  }
  if(s.openingBoundaryLayers!==undefined){
   const expanded=expandOpeningBoundaryCandidates(s,report,visible,key);
   openingSelections.push(expanded.receipt);
   if(!expanded.selection){
    for(const room of list(s.rooms,'selected rooms',4096))
     excluded.push({levelId,roomId:text(room.id,'selected room id'),reason:'nominated-opening-pool-isolated'});
    continue;
   }
   s=expanded.selection;
  }
  const local=new Map(),nativeSelected=new Set();
  for(const e of list(s.entities,'selected native entities',8192)){
   const id=text(e.id,'selected entity id'),k=key(e.handlePath);
   if(local.has(id)||!k||!['wall','column','door','window'].includes(e.kind))bad('invalid/duplicate selected native entity');
   local.set(id,e);
   const q=visible(k),indices=list(e.segmentIndices,'selected segments',512);
   if(!indices.length||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0))bad('invalid native segment indices');
   for(const i of indices){const token=k+'#'+i;if(nativeSelected.has(token))bad('duplicate selected native segment');nativeSelected.add(token);}
   const pts=q?.projection?.pointsMetres;
   const n=Array.isArray(pts)?(q.closed===true?pts.length:pts.length-1):0;
   const allowed=q&&['LINE','LWPOLYLINE','POLYLINE'].includes(q.type)&&
     (q.type!=='LINE'||(pts?.length===2&&q.closed!==true))&&n>0&&n<=10000;
   const segments=allowed?indices.map(i=>i<n?[uv(pts[i]),uv(pts[(i+1)%pts.length])]:null):[];
   if(!allowed||segments.length!==indices.length||segments.some(seg=>!seg||!seg.every(point)||Math.hypot(seg[1][0]-seg[0][0],seg[1][1]-seg[0][1])<=1e-9)){
    excluded.push({levelId,entityId:id,handlePath:e.handlePath,reason:'native-segment-absent-hidden-or-nonplanar'});continue;
   }
   const world=Array.isArray(q.pointsMetres)&&q.pointsMetres.length===pts.length?indices.map(i=>{
    const j=(i+1)%pts.length,raw=[checkedWorldPoint(q.pointsMetres[i],pts[i],report.projectionEvidence),checkedWorldPoint(q.pointsMetres[j],pts[j],report.projectionEvidence)];
    return raw.every(Boolean)?raw:null;
   }):[];
   input.entities.push({id,kind:e.kind,levelId,frameId,boundaryFaceSegmentsM:segments,[nativeWorldSegments]:world});
   bindings.push({entityId:id,levelId,frameId,kind:e.kind,sourceSHA256:s.sourceSHA256,
    projectionEvidenceSHA256:s.projectionEvidenceSHA256,handlePath:[...e.handlePath],
    segments:segments.map((segmentM,j)=>({segmentIndex:j,nativeSegmentIndex:indices[j],segmentM}))});
  }
  for(const room of list(s.rooms,'selected rooms',4096)){
   const id=text(room.id,'selected room id'),labelId=text(room.labelId,'selected label id'),k=key(room.labelPath);
   const refs=list(room.sourceEntityIds,'selected room source IDs',8192);
   if(refs.some(v=>!local.has(v)))bad('room cites unselected native entity '+id);
   const q=k?visible(k):null,anchor=uv(q?.projection?.anchorMetres),value=q?.text;
   const area=typeof value==='string'?statedAreaFromText(value):{status:'missing'};
   // A visible explicit text anchor can seed a geometric candidate even without an area.
   // Never substitute the reconstructed area for the annotation or confirm downstream associations.
   if(!q||!['TEXT','MTEXT','ATTRIB'].includes(q.type)||!anchor||typeof value!=='string'||!value.trim()||value.length>160){
    excluded.push({levelId,roomId:id,labelId,handlePath:room.labelPath,reason:'native-area-label-absent-hidden-nonplanar-or-ambiguous'});continue;
   }
   input.rooms.push({id,name:text(room.name,'selected room name'),levelId,frameId,recoverySeedM:anchor,sourceEntityIds:[...refs]});
   input.labels.push({id:labelId,text:value,areaM2:area.status==='found'&&area.value>0?area.value:null,levelId,frameId,point:anchor,sourceEntityIds:[]});
   bindings.push({roomId:id,labelId,levelId,frameId,sourceSHA256:s.sourceSHA256,
    projectionEvidenceSHA256:s.projectionEvidenceSHA256,handlePath:[...room.labelPath],anchorM:anchor,text:value});
  }
 }
 const result=indexMultilevelCADEvidence(input,options);
 const crossLevelSourceConflicts=isolateCrossLevelNativeReuse(result,bindings,excluded);
 const associations=openingRoomAssociations(result,bindings,excluded);
 return {...result,sourceBindings:bindings,excluded,crossLevelSourceConflicts,openingRoomAssociations:associations,openingWallContinuity:openingWallContinuity(result,bindings,associations),...(layerSelections.length?{wallColumnLayerSelections:layerSelections}:{}),...(openingSelections.length?{openingBoundaryLayerSelections:openingSelections}:{}),selectedRoomCount:items.reduce((n,f)=>n+f.selection.rooms.length,0),
  sourceReplayVerified:false,scope:'Explicit selected native projected spans and text anchors; review only, no raw-source replay or semantic/engineering approval.'};
}
