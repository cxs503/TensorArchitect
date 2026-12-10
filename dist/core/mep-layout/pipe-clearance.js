/** Exact distances for declared straight circular pipe capsule envelopes and
 * axis-aligned reserved boxes in world metres. Capsule ends conservatively
 * extend beyond the flat-ended BIM pipe. No physical clash or code approval.
 */
import {checkJSON,clone,plain,id,text,choice,rows,unique,finite,hashJSON} from '../production-data.js';

const EPS=1e-8, LIMIT=100000;
const sub=(a,b)=>a.map((x,i)=>x-b[i]), add=(a,b)=>a.map((x,i)=>x+b[i]);
const mul=(a,s)=>a.map(x=>x*s), dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), at=(a,d,t)=>add(a,mul(d,t));
const vector=(p,label,limit=LIMIT)=>{if(!Array.isArray(p)||p.length!==3)throw new TypeError(label+' requires XYZ');return p.map(x=>finite(x,label,-limit,limit));};
const segment=(a,b)=>{a=vector(a,'start');b=vector(b,'end');const d=sub(b,a);if(Math.hypot(...d)<1e-6)throw new RangeError('degenerate segment');return {a,b,d};};
const box=(lo,hi)=>{lo=vector(lo,'box min');hi=vector(hi,'box max');if(lo.some((x,i)=>hi[i]-x<1e-6))throw new RangeError('invalid box extent');return {lo,hi};};
const sortedCuts=cuts=>[...new Set([0,1,...cuts.filter(t=>t>0&&t<1)])].sort((a,b)=>a-b);
// Distance squared is a convex piecewise quadratic. On each interval the
// residual is affine; evaluate its stationary point and both interval ends.
function minimum(cuts,affine,witness){
  let best=null;
  function evaluate(t){const w=witness(t),distanceM=Math.hypot(...sub(w.a,w.b));if(!best||distanceM<best.distanceM)best={...w,t,distanceM};}
  for(let i=1;i<cuts.length;i++){
    const lo=cuts[i-1],hi=cuts[i],mid=(lo+hi)/2,{r,d}=affine(mid),den=dot(d,d);
    evaluate(lo);evaluate(hi);if(den>0)evaluate(clamp(mid-dot(r,d)/den,lo,hi));
  }
  return best;
}
export function segmentBoxDistance(start,end,min,max){
  const s=segment(start,end),{lo,hi}=box(min,max),a=sub(s.a,lo),d=s.d,size=sub(hi,lo),cuts=[];
  for(let i=0;i<3;i++)if(d[i]!==0)cuts.push(-a[i]/d[i],(size[i]-a[i])/d[i]);
  const nearest=p=>p.map((x,i)=>clamp(x,0,size[i]));
  const best=minimum(sortedCuts(cuts),t=>{const p=at(a,d,t);return {r:sub(p,nearest(p)),d:d.map((x,i)=>p[i]<0||p[i]>size[i]?x:0)};},t=>{const p=at(a,d,t);return {a:p,b:nearest(p)};});
  return {distanceM:best.distanceM,pipeParameter:best.t,pipePointM:add(best.a,lo),boxPointM:add(best.b,lo)};
}
export function segmentSegmentDistance(a0,a1,b0,b1){
  const A=segment(a0,a1),B=segment(b0,b1),a=sub(A.a,B.a),d=A.d,length=Math.hypot(...B.d),n=mul(B.d,1/length),p=dot(a,n),q=dot(d,n);
  const cuts=q===0?[]:[-p/q,(length-p)/q];
  const nearest=x=>mul(n,clamp(dot(x,n),0,length));
  const best=minimum(sortedCuts(cuts),t=>{const x=at(a,d,t),u=dot(x,n);return {r:sub(x,nearest(x)),d:u>0&&u<length?sub(d,mul(n,q)):d};},t=>{const x=at(a,d,t);return {a:x,b:nearest(x)};});
  return {distanceM:best.distanceM,aParameter:best.t,bParameter:clamp(dot(best.b,n)/length,0,1),aPointM:add(best.a,B.a),bPointM:add(best.b,B.a)};
}
const index=(items,label,max)=>{const list=rows(items,label,max);unique(list.map(x=>id(x?.id,label)),label);return new Map(list.map(x=>[x.id,x]));};
const pick=(m,k,label)=>{id(k,label);if(!m.has(k))throw new RangeError(label+' not found: '+k);return m.get(k);};
const live=x=>x.phase==='new'||x.phase==='existing';
function classify(distanceM,radiusM,requiredClearanceM){
  const envelopeGapM=distanceM-radiusM,marginM=envelopeGapM-requiredClearanceM;
  const status=envelopeGapM< -EPS?'envelope-conflict':envelopeGapM<=EPS?'contact-review':marginM< -EPS?'insufficient-clearance':marginM<=EPS?'boundary-review':'clear-for-declared-envelope';
  return {envelopeGapM,requiredClearanceM,marginM,status};
}
/** Caller must provide the current, fully normalized canonical project and its
 * separately retained hash. This kernel verifies content, not source authority.
 * Only selected pipes and explicitly supplied zones/pairs are checked.
 */
export async function checkPipeClearances(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','pipes','zones','pipePairs'],'clearance input');
  const p=input.project;
  if(p?.format!=='tensorarchitect-building'||p.schemaVersion!==2||p.units!=='m')throw new RangeError('normalized metric BIM project required');
  const projectId=id(p.id,'project ID'),projectRevision=finite(p.revision,'revision',0,Number.MAX_SAFE_INTEGER);
  if(!Number.isInteger(projectRevision))throw new RangeError('invalid revision');
  const projectSHA256=await hashJSON(p);
  if(input.expectedProjectSHA256!==projectSHA256)throw new RangeError('stale or mismatched project SHA256');
  const levels=index(p.levels,'level',100),buildings=index(p.buildings,'building',20),elements=index(p.bim?.elements,'BIM element',3600),spaces=index(p.spaces,'space',500),systems=index(p.bim?.systems,'system',1000);
  function context(levelId){const level=pick(levels,levelId,'level'),b=pick(buildings,level.buildingId,'building');return {level,b,origin:vector([b.x,b.y,level.elevation],'world origin')};}
  const pipes=rows(input.pipes,'selected pipes',200).map(spec=>{
    plain(spec,['objectId','geometrySource','insulationM','insulationSource'],'pipe selection');
    const e=pick(elements,spec.objectId,'pipe'),g=e.geometry;
    if(!live(e)||e.category!=='pipe'||g?.kind!=='segment'||g.section!=='circle')throw new RangeError('only live explicit circular straight pipes supported: '+e.id);
    const system=pick(systems,e.systemId,'pipe system');if(system.discipline!=='plumbing')throw new RangeError('unsupported pipe system: '+e.id);
    const {origin}=context(e.levelId),startM=add(origin,vector(g.start,'local start',10000)),endM=add(origin,vector(g.end,'local end',10000));segment(startM,endM);
    const diameterM=finite(g.diameter,'outer diameter',1e-6,10000),insulationM=finite(spec.insulationM,'insulation',0,10);
    const wall=finite(g.wallThickness,'wall thickness',0,10000);if(wall*2>=diameterM-1e-9)throw new RangeError('invalid pipe wall thickness');
    return {objectId:e.id,systemId:e.systemId,levelId:e.levelId,startM,endM,diameterM,insulationM,radiusM:diameterM/2+insulationM,geometrySource:text(spec.geometrySource,'geometry source'),insulationSource:text(spec.insulationSource,'insulation source')};
  });
  if(!pipes.length)throw new RangeError('select at least one pipe');unique(pipes.map(x=>x.objectId),'selected pipes');const pipeMap=new Map(pipes.map(x=>[x.objectId,x]));
  const zones=rows(input.zones,'reserved zones',100).map(z=>{
    plain(z,['id','kind','hostId','levelId','minLocalM','maxLocalM','requiredClearanceM','source'],'zone');
    const zoneId=id(z.id,'zone ID'),kind=choice(z.kind,['maintenance','headroom'],'zone kind'),{level,b,origin}=context(z.levelId),{lo,hi}=box(z.minLocalM,z.maxLocalM);
    const width=finite(b.width,'building width',2,1000),depth=finite(b.depth,'building depth',2,1000),height=finite(level.height,'level height',2,20);
    if(lo.some(x=>x<0)||hi[0]>width||hi[1]>depth||hi[2]>height)throw new RangeError('zone outside declared building level');
    const host=kind==='maintenance'?pick(elements,z.hostId,'equipment host'):pick(spaces,z.hostId,'base space host');
    if(host.levelId!==z.levelId)throw new RangeError('zone host on different level');
    if(kind==='maintenance'&&(host.category!=='equipment'||!live(host)))throw new RangeError('maintenance requires live equipment host');
    if(kind==='headroom'){
      if(p.bim.assignments?.some(a=>a.objectId===host.id&&a.phase==='demolished'))throw new RangeError('demolished space');
      const x=finite(host.x,'space x',0,1000),y=finite(host.y,'space y',0,1000),w=finite(host.width,'space width',.2,1000),d=finite(host.depth,'space depth',.2,1000);
      if(lo[0]<x||lo[1]<y||hi[0]>x+w||hi[1]>y+d)throw new RangeError('headroom zone outside base space');
    }
    const minM=add(origin,lo),maxM=add(origin,hi);box(minM,maxM);
    return {id:zoneId,kind,hostId:host.id,levelId:z.levelId,minM,maxM,requiredClearanceM:finite(z.requiredClearanceM,'zone clearance',0,100),source:text(z.source,'zone source')};
  });unique(zones.map(z=>z.id),'zone IDs');
  const pairs=rows(input.pipePairs,'explicit pipe pairs',10000).map(pair=>{
    plain(pair,['aId','bId','requiredClearanceM','source'],'pipe pair');const a=pick(pipeMap,pair.aId,'selected pipe'),b=pick(pipeMap,pair.bId,'selected pipe');if(a===b)throw new RangeError('self pair');
    return {a,b,key:JSON.stringify([a.objectId,b.objectId].sort()),requiredClearanceM:finite(pair.requiredClearanceM,'pair clearance',0,100),source:text(pair.source,'pair source')};
  });unique(pairs.map(x=>x.key),'pipe pairs');
  if(!zones.length&&pipes.some(p=>!pairs.some(x=>x.a===p||x.b===p)))throw new RangeError('selected pipe without any check');
  const checks=[];
  for(const pipe of pipes)for(const zone of zones){const distance=segmentBoxDistance(pipe.startM,pipe.endM,zone.minM,zone.maxM);checks.push({kind:'pipe-zone',objectIds:[pipe.objectId,zone.hostId],zoneId:zone.id,...distance,...classify(distance.distanceM,pipe.radiusM,zone.requiredClearanceM),source:zone.source});}
  for(const {a,b,requiredClearanceM,source} of pairs){const distance=segmentSegmentDistance(a.startM,a.endM,b.startM,b.endM);checks.push({kind:'pipe-pipe',objectIds:[a.objectId,b.objectId],...distance,...classify(distance.distanceM,a.radiusM+b.radiusM,requiredClearanceM),source});}
  return {projectId,projectRevision,projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,pipes,zones,checks,scopeClear:checks.every(c=>c.status==='clear-for-declared-envelope'),scope:'Selected circular pipe capsule envelopes and explicitly supplied boxes/pairs only; no fitting, terminal, duct, host solid, opening or complete model checks.',engineeringApproved:false,readyForConstruction:false};
}
