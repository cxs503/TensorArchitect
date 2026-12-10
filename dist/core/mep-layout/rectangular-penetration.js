/** Geometry-only check of full-depth rectangular duct/tray crossings. Metres.
 * Section orientation matches elementGeometry's segment basis, not world XY.
 * Uniform rectangular wrapping/allowance is a declared envelope, not firestop. */
import {checkJSON,clone,plain,id,text,rows,unique,finite,hashJSON} from '../production-data.js';
const EPS=1e-8,LIMIT=1e4;
const vec=(p,n,label)=>{if(!Array.isArray(p)||p.length!==n)throw new TypeError(label+' dimension');return p.map(x=>finite(x,label,-LIMIT,LIMIT));};
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,s)=>a.map(x=>x*s);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>mul(a,1/Math.hypot(...a));
const bounds=p=>({min:[0,1].map(i=>Math.min(...p.map(v=>v[i]))),max:[0,1].map(i=>Math.max(...p.map(v=>v[i])))});
const margin=(a,b)=>Math.min(...a.min.map((x,i)=>b.min[i]-x),...a.max.map((x,i)=>x-b.max[i]));
const corners=(b,z)=>[[b.min[0],b.min[1],z],[b.max[0],b.min[1],z],[b.max[0],b.max[1],z],[b.min[0],b.max[1],z]];
function rectangle(r,origin,label){
  if(!Array.isArray(r)||r.length!==4)throw new RangeError(label+' requires four corners');
  const p=r.map(v=>vec(v,2,label)),b=bounds(p);
  if(b.max.some((x,i)=>x-b.min[i]<=EPS)||new Set(p.map(v=>JSON.stringify(v))).size!==4)throw new RangeError(label+' degenerate');
  for(let i=0;i<4;i++){const v=p[i],w=p[(i+1)%4];if(v.some((x,j)=>x!==b.min[j]&&x!==b.max[j])||(v[0]===w[0])===(v[1]===w[1]))throw new RangeError(label+' not axis-aligned rectangle');}
  return {min:add(b.min,origin.slice(0,2)),max:add(b.max,origin.slice(0,2))};
}
/** Horizontal sections of a finite rectangular prism are parallelograms when
 * both endcaps are completely outside the slab. Intersect its four longitudinal
 * edges with each slab face; extrema over the full thickness occur at faces. */
export function fullRectangularSlabSweep(start,end,z0,z1,width,height){
  return locatedSlabSweep(start,end,[0,0,0],z0,z1,width,height);
}
function locatedSlabSweep(start,end,origin,z0,z1,width,height){
  const a=vec(start,3,'start'),b=vec(end,3,'end');z0=finite(z0,'bottom',-LIMIT,LIMIT);z1=finite(z1,'top',-LIMIT,LIMIT);
  width=finite(width,'width',1e-6,100);height=finite(height,'height',1e-6,100);
  // BIM builds its section axes from the original local endpoints. Subtracting
  // translated endpoints can change the >0.99 branch for a nonsquare duct.
  const d=sub(b,a),length=Math.hypot(...d);if(z1-z0<=EPS||length<=EPS||Math.abs(d[2])/length<1e-3)throw new RangeError('invalid slab or near-horizontal segment');
  const u=unit(d),x=unit(cross(Math.abs(u[2])>0.99?[0,1,0]:[0,0,1],u)),y=cross(u,x);
  const inset=width/2*Math.abs(x[2])+height/2*Math.abs(y[2]);
  const bottomLocal=z0-origin[2],topLocal=z1-origin[2];
  if(bottomLocal-Math.min(a[2],b[2])<=inset+EPS||Math.max(a[2],b[2])-topLocal<=inset+EPS)throw new RangeError('full-depth crossing with endcaps clear required');
  const offsets=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>add(mul(x,i*width/2),mul(y,j*height/2)));
  const section=z=>offsets.map(v=>{const p=add(a,v),t=(z-origin[2]-p[2])/d[2];return [origin[0]+(p[0]+t*d[0]),origin[1]+(p[1]+t*d[1]),z];});
  const bottom=section(z0),top=section(z1);
  return {widthM:width,heightM:height,sectionAxes:{width:x,height:y,longitudinal:u},endInsetM:inset,bottomCornersM:bottom,topCornersM:top,bottomXY:bounds(bottom),topXY:bounds(top),sweptXY:bounds([...bottom,...top])};
}
const index=(a,label,max)=>{const list=rows(a,label,max);unique(list.map(v=>id(v?.id,label)),label);return new Map(list.map(v=>[v.id,v]));};
const get=(m,k,label)=>{id(k,label);if(!m.has(k))throw new RangeError(label+' not found');return m.get(k);};
const live=e=>['new','existing'].includes(e.phase);
/** Caller supplies the complete normalized current project and independently
 * reviewed digest and conditions. The kernel neither alters nor approves BIM. */
export async function checkRectangularPenetrations(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','crossings'],'input');
  const p=input.project;if(p?.format!=='tensorarchitect-building'||p.schemaVersion!==2||p.units!=='m')throw new RangeError('normalized metric BIM project required');
  const projectId=id(p.id),projectRevision=finite(p.revision,'revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isInteger(projectRevision))throw new RangeError('revision');
  const projectSHA256=await hashJSON(p);if(projectSHA256!==input.expectedProjectSHA256)throw new RangeError('stale or mismatched project SHA256');
  const buildings=index(p.buildings,'building',20),levels=index(p.levels,'level',100),elements=index(p.bim?.elements,'element',3600),systems=index(p.bim?.systems,'system',1000);
  const context=e=>{const l=get(levels,e.levelId,'level'),b=get(buildings,l.buildingId,'building');return {buildingId:b.id,origin:vec([b.x,b.y,l.elevation],3,'origin')};};
  const specs=rows(input.crossings,'crossings',200);if(!specs.length)throw new RangeError('select crossings');unique(specs.map(s=>JSON.stringify([s?.segmentId,s?.slabId])),'crossings');
  const checks=specs.map(s=>{
    plain(s,['segmentId','slabId','geometrySource','wrappingM','wrappingSource','allowanceM','allowanceSource'],'crossing');
    const e=get(elements,s.segmentId,'segment'),h=get(elements,s.slabId,'slab'),g=e.geometry,k=h.geometry;
    const discipline={duct:'mechanical',cabletray:'electrical'}[e.category];if(!live(e)||!['duct','cabletray'].includes(e.category)||g?.kind!=='segment'||g.section!=='rectangle'||get(systems,e.systemId,'system').discipline!==discipline)throw new RangeError('live rectangular duct or cabletray in matching system required');
    if(!live(h)||h.category!=='slab'||k?.kind!=='extrusion')throw new RangeError('live explicit slab extrusion required');
    const ec=context(e),hc=context(h);if(ec.buildingId!==hc.buildingId)throw new RangeError('cross-building unsupported');
    const geometrySource=text(s.geometrySource,'geometry source'),wrappingSource=text(s.wrappingSource,'wrapping source'),allowanceSource=text(s.allowanceSource,'allowance source');
    const w=finite(g.width,'width',1e-6,100),v=finite(g.height,'height',1e-6,100),wall=finite(g.wallThickness,'wall thickness',0,100);if(wall>0&&2*wall>=Math.min(w,v)-1e-9)throw new RangeError('invalid wall thickness');
    const wrappingM=finite(s.wrappingM,'wrapping',0,10),allowanceM=finite(s.allowanceM,'allowance',0,10);
    const outer=rectangle(k.profile,hc.origin,'slab'),holes=rows(k.holes,'holes',32).map((r,i)=>rectangle(r,hc.origin,'hole '+i));
    for(let i=0;i<holes.length;i++){if(margin(outer,holes[i])<=EPS)throw new RangeError('hole touches slab edge');for(let j=0;j<i;j++)if(holes[i].min.every((x,t)=>x<=holes[j].max[t]+EPS&&holes[i].max[t]>=holes[j].min[t]-EPS))throw new RangeError('touching or overlapping holes');}
    const z0=hc.origin[2]+finite(k.z,'slab bottom',-LIMIT,LIMIT),z1=z0+finite(k.height,'slab thickness',1e-6,100);
    const sweep=t=>locatedSlabSweep(g.start,g.end,ec.origin,z0,z1,w+2*t,v+2*t),bare=sweep(0),wrapped=sweep(wrappingM),required=sweep(wrappingM+allowanceM);
    if(margin(outer,required.sweptXY)<=EPS)throw new RangeError('outer-edge crossing unsupported');
    const options=holes.map((hole,i)=>({holeIndex:i,actualHoleXY:hole,bareMarginM:margin(hole,bare.sweptXY),wrappedMarginM:margin(hole,wrapped.sweptXY),requiredMarginM:margin(hole,required.sweptXY)}));
    const best=[...options].sort((a,b)=>b.requiredMarginM-a.requiredMarginM||a.holeIndex-b.holeIndex)[0]??null;
    const max=key=>Math.max(...options.map(o=>o[key]));const bm=max('bareMarginM'),wm=max('wrappedMarginM'),rm=max('requiredMarginM');
    const status=!best?'no-modeled-opening':bm< -EPS?'bare-not-contained':bm<=EPS?'bare-boundary-review':wm< -EPS?'wrapping-not-contained':wm<=EPS?'wrapping-boundary-review':rm< -EPS?'allowance-insufficient':rm<=EPS?'allowance-boundary-review':'clear-for-declared-crossing';
    const opening=required.sweptXY;
    return {segmentId:e.id,category:e.category,slabId:h.id,systemId:e.systemId,buildingId:ec.buildingId,segmentLevelId:e.levelId,slabLevelId:h.levelId,geometrySource,wrappingSource,allowanceSource,wrappingM,allowanceM,slabBottomM:z0,slabTopM:z1,bare,wrapped,required,holes:options,status,bestHoleIndex:best?.holeIndex??null,bestMarginM:best?.requiredMarginM??null,candidateOpening:{minM:opening.min,maxM:opening.max,widthM:opening.max[0]-opening.min[0],depthM:opening.max[1]-opening.min[1],bottomCornersM:corners(opening,z0),topCornersM:corners(opening,z1),geometryOnly:true,structuralApproval:false}};
  });
  return {projectId,projectRevision,projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,checks,scopeClear:checks.every(c=>c.status==='clear-for-declared-crossing'),scope:'Explicit full-depth rectangular duct/tray crossings of horizontal rectangular slab extrusions with rectangular through holes. No automatic opening, firestop, structural or regulatory approval.',engineeringApproved:false,readyForConstruction:false};
}
