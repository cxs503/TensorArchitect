/** Finite rectangular duct/tray envelopes versus explicitly reserved boxes.
 * SI metres. No inferred clearance rule, equipment installation or approval. */
import {checkJSON,clone,plain,id,text,choice,rows,unique,finite,hashJSON} from '../production-data.js';
const EPS=1e-8, LIMIT=10000;
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,t)=>a.map(x=>x*t);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>mul(a,1/Math.hypot(...a));
const axes=[[1,0,0],[0,1,0],[0,0,1]];
function vec(p,label){if(!Array.isArray(p)||p.length!==3)throw new TypeError(label+' requires XYZ');return p.map(x=>finite(x,label,-LIMIT,LIMIT));}
function box(lo,hi){lo=vec(lo,'box min');hi=vec(hi,'box max');const span=sub(hi,lo);if(span.some(x=>x<=EPS))throw new RangeError('invalid box extent');return {centre:add(lo,mul(span,.5)),half:mul(span,.5)};}
function prism(start,end,width,height){
  const a=vec(start,'start'),b=vec(end,'end'),d=sub(b,a),length=Math.hypot(...d);
  if(length<=EPS)throw new RangeError('degenerate segment');
  width=finite(width,'width',1e-6,120);height=finite(height,'height',1e-6,120);
  // Match the existing BIM segment axes using original LOCAL endpoints.
  const u=unit(d),x=unit(cross(Math.abs(u[2])>.99?[0,1,0]:[0,0,1],u)),y=cross(u,x);
  return {centre:add(a,mul(d,.5)),axes:[x,y,u],half:[width/2,height/2,length/2]};
}
function sat(p,b,offsetZ,expansion){
  // Use a common building-local reference; only the level Z offset differs.
  const delta=sub(add(p.centre,[0,0,offsetZ]),b.centre),half=b.half.map(x=>x+expansion);
  let gap=-Infinity,witness=null;
  const candidates=[...axes,...p.axes,...axes.flatMap(a=>p.axes.map(u=>cross(a,u)))];
  for(const raw of candidates){
    const norm=Math.hypot(...raw);if(norm<=1e-14)continue; // redundant near-parallel axes: conservative
    const n=mul(raw,1/norm),g=Math.abs(dot(delta,n))-dot(half,n.map(Math.abs))-p.half.reduce((s,h,i)=>s+h*Math.abs(dot(n,p.axes[i])),0);
    if(g>gap){gap=g;witness=dot(delta,n)<0?mul(n,-1):n;}
  }
  return {maxSignedProjectionGapM:gap,separatingAxis:witness,relation:gap>EPS?'separated':gap< -EPS?'overlap':'boundary-review'};
}
export function rectangularZoneRelation(start,end,width,height,min,max){return sat(prism(start,end,width,height),box(min,max),0,0);}
const index=(items,label,max)=>{const list=rows(items,label,max);unique(list.map(x=>id(x?.id,label)),label);return new Map(list.map(x=>[x.id,x]));};
const pick=(m,k,label)=>{id(k,label);if(!m.has(k))throw new RangeError(label+' not found');return m.get(k);};
const live=e=>['new','existing'].includes(e.phase);
export async function checkRectangularZoneClearances(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','checks'],'input');
  const p=input.project;if(p?.format!=='tensorarchitect-building'||p.schemaVersion!==2||p.units!=='m')throw new RangeError('normalized metric BIM required');
  const projectId=id(p.id,'project ID'),projectRevision=finite(p.revision,'revision',0,Number.MAX_SAFE_INTEGER);
  if(!Number.isInteger(projectRevision))throw new RangeError('invalid revision');
  const projectSHA256=await hashJSON(p);if(projectSHA256!==input.expectedProjectSHA256)throw new RangeError('stale project digest');
  const buildings=index(p.buildings,'building',20),levels=index(p.levels,'level',100),elements=index(p.bim?.elements,'element',3600),spaces=index(p.spaces,'space',500),systems=index(p.bim?.systems,'system',1000);
  function context(levelId){const l=pick(levels,levelId,'level'),b=pick(buildings,l.buildingId,'building');return {l,b,z:finite(l.elevation,'elevation',-LIMIT,LIMIT)};}
  const specs=rows(input.checks,'explicit checks',200);if(!specs.length)throw new RangeError('explicit checks required');
  unique(specs.map(s=>JSON.stringify([s?.segmentId,s?.zone?.id])),'segment/zone pairs');
  const knownZones=new Map();
  const checks=specs.map(s=>{
    plain(s,['segmentId','geometrySource','wrappingM','wrappingSource','zone'],'check');
    const e=pick(elements,s.segmentId,'segment'),g=e.geometry;
    const discipline=e.category==='duct'?'mechanical':e.category==='cabletray'?'electrical':null;
    if(!live(e)||!discipline||g?.kind!=='segment'||g.section!=='rectangle'||pick(systems,e.systemId,'system').discipline!==discipline)throw new RangeError('live rectangular duct/tray in matching system required');
    const w=finite(g.width,'width',1e-6,100),h=finite(g.height,'height',1e-6,100),wall=finite(g.wallThickness,'wall thickness',0,100);
    if(wall>0&&wall*2>=Math.min(w,h)-1e-9)throw new RangeError('invalid wall thickness');
    const geometrySource=text(s.geometrySource,'geometry source'),wrappingM=finite(s.wrappingM,'wrapping',0,10),wrappingSource=text(s.wrappingSource,'wrapping source');
    const z=s.zone;plain(z,['id','kind','hostId','levelId','minLocalM','maxLocalM','requiredClearanceM','source'],'zone');
    const zoneId=id(z.id,'zone ID'),kind=choice(z.kind,['headroom','maintenance'],'zone kind'),ec=context(e.levelId),zc=context(z.levelId);
    if(ec.b.id!==zc.b.id)throw new RangeError('cross-building check unsupported');
    const lo=vec(z.minLocalM,'zone min'),hi=vec(z.maxLocalM,'zone max'),b=box(lo,hi);
    const size=[finite(zc.b.width,'building width',.2,1000),finite(zc.b.depth,'building depth',.2,1000),finite(zc.l.height,'level height',.2,20)];
    if(lo.some((x,i)=>x<0||hi[i]>size[i]))throw new RangeError('zone outside building level');
    const host=pick(kind==='headroom'?spaces:elements,z.hostId,'zone host');
    if(host.levelId!==z.levelId)throw new RangeError('zone host on different level');
    if(kind==='maintenance'&&(!live(host)||host.category!=='equipment'))throw new RangeError('live equipment required');
    if(kind==='headroom'){
      if(p.bim.assignments?.some(a=>a.objectId===host.id&&a.phase==='demolished'))throw new RangeError('demolished space');
      const x=finite(host.x,'space x',0,1000),y=finite(host.y,'space y',0,1000),sw=finite(host.width,'space width',.2,1000),sd=finite(host.depth,'space depth',.2,1000);
      if(lo[0]<x||lo[1]<y||hi[0]>x+sw||hi[1]>y+sd)throw new RangeError('zone outside space');
    }
    const requiredClearanceM=finite(z.requiredClearanceM,'required clearance',0,100),source=text(z.source,'zone source');
    const zone={id:zoneId,kind,hostId:host.id,levelId:z.levelId,minLocalM:lo,maxLocalM:hi,requiredClearanceM,source};
    const signature=JSON.stringify(zone);if(knownZones.has(zoneId)&&knownZones.get(zoneId)!==signature)throw new RangeError('conflicting zone identity');knownZones.set(zoneId,signature);
    const bare=prism(g.start,g.end,w,h),wrapped=prism(g.start,g.end,w+2*wrappingM,h+2*wrappingM),dz=ec.z-zc.z;
    const bareRelation=sat(bare,b,dz,0),wrappedRelation=sat(wrapped,b,dz,0),clearanceRelation=sat(wrapped,b,dz,requiredClearanceM);
    const status=bareRelation.relation==='overlap'?'bare-envelope-conflict':bareRelation.relation==='boundary-review'?'bare-boundary-review':wrappedRelation.relation==='overlap'?'wrapping-envelope-conflict':wrappedRelation.relation==='boundary-review'?'wrapping-boundary-review':clearanceRelation.relation==='separated'?'clear-for-declared-envelope':'clearance-review';
    const origin=[finite(zc.b.x,'building x',-LIMIT,LIMIT),finite(zc.b.y,'building y',-LIMIT,LIMIT),zc.z];
    return {segmentId:e.id,systemId:e.systemId,segmentLevelId:e.levelId,buildingId:ec.b.id,geometrySource,wrappingM,wrappingSource,zone,zoneWorldMinM:add(origin,lo),zoneWorldMaxM:add(origin,hi),segmentWorldStartM:add(add(origin,[0,0,dz]),g.start),segmentWorldEndM:add(add(origin,[0,0,dz]),g.end),bareRelation,wrappedRelation,clearanceRelation,status};
  });
  return {projectId,projectRevision,projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,checks,scopeClear:checks.every(c=>c.status==='clear-for-declared-envelope'),scope:'Finite rectangular outer prisms and explicit axis-aligned reserved zones. Wrapping enlarges section only, not endcaps. Cube-expanded zone clearance is conservative, not Euclidean distance; review is not proof of insufficient Euclidean clearance. No fitting, installation, firestop or whole-model check.',engineeringApproved:false,readyForConstruction:false};
}
