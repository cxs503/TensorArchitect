/** Agent-produced scene geometry. World X/Y are horizontal, Z is up; metres.
 * This kernel validates actual objects. It never infers engineering approval
 * from labels, model explanations, a rendered image or a module's past tests.
 */
import earcut from '../vendor/earcut.js';
import {normalizeBimGeometry} from './bim-geometry.js';

export const AGENT_SCENE_FORMAT = 'tensorarchitect-agent-scene';
export const AGENT_SCENE_VERSION = 1;
export const AGENT_SCENE_LIMITS = Object.freeze({objects:500,vertices:8192,meshVertices:120000,meshFaces:240000,coordinate:10000,criteria:80});
const EPS = 1e-7, CIRCLE_SEGMENTS = 32;
const round = n => Math.round(n * 1e6) / 1e6;
const clone = value => structuredClone(value);
const xml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function plain(value,label) { if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new TypeError(label+' 必须为普通对象'); return value; }
function keys(value,allowed,label) { plain(value,label); for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError(label+' 含未知字段 '+key); }
function number(value,label,min=-10000,max=10000) { if (typeof value !== 'number' || !Number.isFinite(value) || value<min || value>max) throw new RangeError(label+' 必须为 '+min+'–'+max+' 范围内的有限数'); return Object.is(value,-0)?0:value; }
function text(value,label,max=300) { if (typeof value !== 'string' || !value.trim() || value.length>max) throw new TypeError(label+' 必须为有界非空文本'); return value.trim(); }
function id(value,label) { const result=text(value,label,80); if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result)) throw new TypeError(label+' 格式无效'); return result; }
function color(value) { if (typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value)) throw new TypeError('材质颜色必须为 #RRGGBB'); return value.toLowerCase(); }
function point(value,label) { if (!Array.isArray(value) || value.length!==2) throw new TypeError(label+' 必须为 [x,y]'); return value.map((v,i)=>number(v,label+'.'+i)); }
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const area=ring=>Math.abs(ring.reduce((sum,p,i)=>{const q=ring[(i+1)%ring.length];return sum+p[0]*q[1]-q[0]*p[1];},0)/2);
function openRing(value,label) {
  if (!Array.isArray(value)) throw new TypeError(label+' 必须为点数组');
  const ring=value.map((p,i)=>point(p,label+'.'+i));
  if (ring.length>3 && distance(ring[0],ring.at(-1))<=EPS) ring.pop();
  return ring;
}
function profile(points,holes=[],label='多边形') {
  const result=normalizeBimGeometry({kind:'extrusion',profile:openRing(points,label),holes:holes.map((h,i)=>openRing(h,label+' 孔 '+i)),z:0,height:1});
  return {points:result.profile,holes:result.holes};
}

export function normalizeAgentScene(input) {
  keys(input,['format','version','name','units','site','objects','assumptions'],'Agent 场景');
  if (input.format!==AGENT_SCENE_FORMAT || input.version!==1 || input.units!=='m') throw new TypeError('Agent 场景格式、版本或米制单位无效');
  keys(input.site,['boundary','z','color'],'场地');
  const boundary=profile(input.site.boundary,[],'场地边界').points;
  const site={boundary,z:number(input.site.z??0,'场地标高'),color:color(input.site.color??'#dce5d4')};
  if (!Array.isArray(input.objects) || input.objects.length>AGENT_SCENE_LIMITS.objects) throw new RangeError('场景对象最多 '+AGENT_SCENE_LIMITS.objects+' 个');
  let vertexCount=boundary.length;
  const ids=new Set(['site']);
  const objects=input.objects.map((value,index)=>{
    keys(value,['id','name','kind','geometry','material','description'],'对象 '+index);
    const objectId=id(value.id,'对象 ID'); if (ids.has(objectId)) throw new RangeError('对象 ID 重复或使用保留值 site：'+objectId); ids.add(objectId);
    const raw=plain(value.geometry,'对象几何'); let geometry;
    if (raw.type==='polygon') {
      keys(raw,['type','points','holes','z','height'],'多边形几何');
      if (!Array.isArray(raw.holes??[]) || (raw.holes??[]).length>32) throw new RangeError('孔洞最多 32 个');
      const shape=profile(raw.points,raw.holes??[]);
      geometry={type:'polygon',...shape,z:number(raw.z??site.z,'多边形标高'),height:number(raw.height??0,'多边形厚度',0)};
      vertexCount+=shape.points.length+shape.holes.reduce((sum,h)=>sum+h.length,0);
    } else if (raw.type==='path') {
      keys(raw,['type','points','width','z','height','closed'],'路径几何');
      if (!Array.isArray(raw.points) || raw.points.length<2 || raw.points.length>256) throw new RangeError('路径需要 2–256 个点');
      const points=raw.points.map((p,i)=>point(p,'路径点 '+i));
      if (raw.closed!==undefined && typeof raw.closed!=='boolean') throw new TypeError('路径 closed 必须为布尔值');
      const closed=raw.closed??false;
      if (closed && points.length>2 && distance(points[0],points.at(-1))<=EPS) points.pop();
      if (closed && points.length<3) throw new RangeError('闭合路径至少需要三个不同点');
      for (let i=1;i<points.length;i++) if (distance(points[i-1],points[i])<=EPS) throw new RangeError('路径不得含零长度线段');
      geometry={type:'path',points,width:number(raw.width,'路径宽度',.0001),z:number(raw.z??site.z,'路径标高'),height:number(raw.height??.08,'路径厚度',0),closed};
      vertexCount+=points.length;
    } else if (raw.type==='box') {
      keys(raw,['type','x','y','z','width','depth','height','rotation'],'长方体几何');
      const checked=normalizeBimGeometry({kind:'box',x:raw.x,y:raw.y,z:raw.z??site.z,width:raw.width,depth:raw.depth,height:raw.height,rotation:raw.rotation??0});
      const {kind,...dimensions}=checked; geometry={type:'box',...dimensions}; vertexCount+=4;
    } else if (raw.type==='cylinder' || raw.type==='sphere') {
      keys(raw,['type','x','y','z','radius',...(raw.type==='cylinder'?['height']:[])],'圆形几何');
      geometry={type:raw.type,x:number(raw.x,'圆心 x'),y:number(raw.y,'圆心 y'),z:number(raw.z??site.z,'圆形 z'),radius:number(raw.radius,'半径',.0001)};
      if (raw.type==='cylinder') geometry.height=number(raw.height,'圆柱高度',.0001);
      vertexCount+=CIRCLE_SEGMENTS;
    } else throw new RangeError('几何 type 需要 polygon/path/box/cylinder/sphere');
    if (vertexCount>AGENT_SCENE_LIMITS.vertices) throw new RangeError('场景几何点数超过 '+AGENT_SCENE_LIMITS.vertices);
    keys(value.material??{},['color'],'材质');
    return {id:objectId,name:text(value.name,'对象名称',160),kind:text(value.kind,'对象语义类别',80),geometry,material:{color:color(value.material?.color??'#8ca59a')},...(value.description===undefined?{}:{description:text(value.description,'对象说明',1000)})};
  });
  if (!Array.isArray(input.assumptions??[]) || (input.assumptions??[]).length>40) throw new RangeError('设计假设最多 40 条');
  return {format:AGENT_SCENE_FORMAT,version:1,name:text(input.name,'场景名称',180),units:'m',site,objects,assumptions:(input.assumptions??[]).map(v=>text(v,'设计假设',1000))};
}

function onSegment(p,a,b) { return Math.abs(cross(a,b,p))<=EPS && p[0]>=Math.min(a[0],b[0])-EPS && p[0]<=Math.max(a[0],b[0])+EPS && p[1]>=Math.min(a[1],b[1])-EPS && p[1]<=Math.max(a[1],b[1])+EPS; }
function insideRing(p,ring,boundary=true) {
  let inside=false;
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) { const a=ring[j],b=ring[i]; if (onSegment(p,a,b)) return boundary; if ((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) inside=!inside; }
  return inside;
}
function pointInProfile(p,shape,boundary=true) { return insideRing(p,shape.points,boundary) && !shape.holes.some(h=>insideRing(p,h,!boundary)); }
function pointSegmentDistance(p,a,b) { const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy))); return distance(p,[a[0]+t*dx,a[1]+t*dy]); }
function intersection(a,b,c,d,proper=false) {
  const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);
  if (((x>EPS&&y<-EPS)||(x<-EPS&&y>EPS))&&((z>EPS&&w<-EPS)||(z<-EPS&&w>EPS))) return true;
  return !proper && ((Math.abs(x)<=EPS&&onSegment(c,a,b))||(Math.abs(y)<=EPS&&onSegment(d,a,b))||(Math.abs(z)<=EPS&&onSegment(a,c,d))||(Math.abs(w)<=EPS&&onSegment(b,c,d)));
}
function segmentDistance(a,b,c,d) { return intersection(a,b,c,d)?0:Math.min(pointSegmentDistance(a,c,d),pointSegmentDistance(b,c,d),pointSegmentDistance(c,a,b),pointSegmentDistance(d,a,b)); }
const edges=ring=>ring.map((p,i)=>[p,ring[(i+1)%ring.length]]);
function segmentInside(a,b,boundary) {
  if (!insideRing(a,boundary)||!insideRing(b,boundary)) return false;
  const ts=[0,1],dx=b[0]-a[0],dy=b[1]-a[1];
  for (const [c,d] of edges(boundary)) {
    const ex=d[0]-c[0],ey=d[1]-c[1],den=dx*ey-dy*ex;
    if (Math.abs(den)>EPS) { const t=((c[0]-a[0])*ey-(c[1]-a[1])*ex)/den,u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/den; if (t>0&&t<1&&u>=-EPS&&u<=1+EPS) ts.push(t); }
    else for (const p of [c,d]) if (onSegment(p,a,b)) ts.push(Math.abs(dx)>Math.abs(dy)?(p[0]-a[0])/dx:(p[1]-a[1])/dy);
  }
  ts.sort((x,y)=>x-y);
  return ts.slice(1).every((t,i)=>{const mid=(ts[i]+t)/2;return insideRing([a[0]+mid*dx,a[1]+mid*dy],boundary);});
}
function boxProfile(g) {
  const c=Math.cos(g.rotation*Math.PI/180),s=Math.sin(g.rotation*Math.PI/180);
  return {points:[[0,0],[g.width,0],[g.width,g.depth],[0,g.depth]].map(([x,y])=>[g.x+x*c-y*s,g.y+x*s+y*c]),holes:[]};
}
function footprint(g) {
  if (g.type==='polygon') return {points:g.points,holes:g.holes};
  if (g.type==='box') return boxProfile(g);
  if (g.type==='sphere'||g.type==='cylinder') return {circle:{center:[g.x,g.y],radius:g.radius}};
  return null;
}
const pathSegments=g=>{const result=g.points.slice(1).map((p,i)=>[g.points[i],p]);if(g.closed)result.push([g.points.at(-1),g.points[0]]);return result;};
function withinSite(g,boundary) {
  if (g.type==='path') return pathSegments(g).every(([a,b])=>segmentInside(a,b,boundary)&&edges(boundary).every(([c,d])=>segmentDistance(a,b,c,d)>=g.width/2-EPS));
  const shape=footprint(g);
  if (shape.circle) return insideRing(shape.circle.center,boundary)&&edges(boundary).every(([a,b])=>pointSegmentDistance(shape.circle.center,a,b)>=shape.circle.radius-EPS);
  return edges(shape.points).every(([a,b])=>segmentInside(a,b,boundary));
}
function triangles(shape) {
  const points=[...shape.points,...shape.holes.flat()],holes=[];let offset=shape.points.length;
  for (const h of shape.holes) { holes.push(offset);offset+=h.length; }
  return {points,indices:earcut(points.flat(),holes,2)};
}
function interiorPoint(shape) { const t=triangles(shape),ids=t.indices.slice(0,3);return [0,1].map(axis=>ids.reduce((sum,i)=>sum+t.points[i][axis],0)/3); }
function triangleOverlap(a,b) {
  for (const ring of [a,b]) for (const [p,q] of edges(ring)) {
    const length=distance(p,q),axis=[-(q[1]-p[1])/length,(q[0]-p[0])/length];
    const aa=a.map(v=>v[0]*axis[0]+v[1]*axis[1]),bb=b.map(v=>v[0]*axis[0]+v[1]*axis[1]);
    if(Math.min(Math.max(...aa),Math.max(...bb))-Math.max(Math.min(...aa),Math.min(...bb))<=EPS)return false;
  }
  return true;
}
function profilesOverlap(a,b) {
  if (a.circle && b.circle) return distance(a.circle.center,b.circle.center)<a.circle.radius+b.circle.radius-EPS;
  if (a.circle||b.circle) {
    const circle=(a.circle?a:b).circle,p=a.circle?b:a;
    return pointInProfile(circle.center,p,false)||[p.points,...p.holes].some(ring=>edges(ring).some(([x,y])=>pointSegmentDistance(circle.center,x,y)<circle.radius-EPS));
  }
  if ([a.points,...a.holes].some(ring=>edges(ring).some(([p,q])=>[b.points,...b.holes].some(other=>edges(other).some(([r,s])=>intersection(p,q,r,s,true)))))) return true;
  if(a.points.some(p=>pointInProfile(p,b,false))||b.points.some(p=>pointInProfile(p,a,false))||pointInProfile(interiorPoint(a),b,false)||pointInProfile(interiorPoint(b),a,false))return true;
  // Collinear edges can bound a positive overlap with no strict vertex inside
  // (two long, almost disjoint rectangles). Positive triangle SAT covers this.
  const at=triangles(a),bt=triangles(b);
  if(at.indices.length*bt.indices.length>900000)throw new RangeError('投影重叠检查超过当前复杂度预算，需要独立并集工具');
  for(let i=0;i<at.indices.length;i+=3)for(let j=0;j<bt.indices.length;j+=3)if(triangleOverlap(at.indices.slice(i,i+3).map(k=>at.points[k]),bt.indices.slice(j,j+3).map(k=>bt.points[k])))return true;
  return false;
}
function footprintArea(g) { const p=footprint(g);return !p?null:p.circle?Math.PI*p.circle.radius**2:area(p.points)-p.holes.reduce((sum,h)=>sum+area(h),0); }
function geometryBounds(g) {
  let min,max;
  if (g.type==='sphere'||g.type==='cylinder') { min=[g.x-g.radius,g.y-g.radius,g.type==='sphere'?g.z-g.radius:g.z];max=[g.x+g.radius,g.y+g.radius,g.type==='sphere'?g.z+g.radius:g.z+g.height]; }
  else { const points=g.type==='path'?g.points:footprint(g).points,pad=g.type==='path'?g.width/2:0;min=[Math.min(...points.map(p=>p[0]))-pad,Math.min(...points.map(p=>p[1]))-pad,g.z];max=[Math.max(...points.map(p=>p[0]))+pad,Math.max(...points.map(p=>p[1]))+pad,g.z+g.height]; }
  return {min:min.map(round),max:max.map(round),width:round(max[0]-min[0]),depth:round(max[1]-min[1]),height:round(max[2]-min[2])};
}
function sceneBounds(scene) {
  const bounds=[geometryBounds({type:'polygon',points:scene.site.boundary,holes:[],z:scene.site.z,height:0}),...scene.objects.map(o=>geometryBounds(o.geometry))];
  const min=[0,1,2].map(i=>Math.min(...bounds.map(b=>b.min[i]))),max=[0,1,2].map(i=>Math.max(...bounds.map(b=>b.max[i])));
  return {min,max,width:round(max[0]-min[0]),depth:round(max[1]-min[1]),height:round(max[2]-min[2])};
}
function pathConnectivity(objects) {
  const paths=objects.filter(o=>o.geometry.type==='path'),graph=new Map(paths.map(o=>[o.id,new Set()]));
  for (let i=0;i<paths.length;i++) for (let j=0;j<i;j++) {
    const a=paths[i],b=paths[j],ag=a.geometry,bg=b.geometry;
    if (Math.abs(ag.z+ag.height-bg.z-bg.height)>EPS) continue;
    if (pathSegments(ag).some(([p,q])=>pathSegments(bg).some(([r,s])=>segmentDistance(p,q,r,s)<=(ag.width+bg.width)/2+EPS))) { graph.get(a.id).add(b.id);graph.get(b.id).add(a.id); }
  }
  const visited=new Set(),components=[];
  for (const path of paths) if (!visited.has(path.id)) { const component=[],queue=[path.id];visited.add(path.id);for(let i=0;i<queue.length;i++){const current=queue[i];component.push(current);for(const next of graph.get(current))if(!visited.has(next)){visited.add(next);queue.push(next);}}components.push(component); }
  return {pathCount:paths.length,componentCount:components.length,components};
}

/** Union a path's convex sampled strips/caps before triangulation. Coplanar
 * overlapping caps are not a renderable solid: ray tracers can shade them black.
 * This is only the display surface of one path, not analytic coverage or a
 * Boolean operation between design objects. Its curves retain 32-sided sampling.
 */
function pathProfiles(g) {
  const radius=g.width/2,pieces=[];
  for(const [a,b] of pathSegments(g)){
    const length=distance(a,b),dx=-(b[1]-a[1])*radius/length,dy=(b[0]-a[0])*radius/length;
    pieces.push([[a[0]+dx,a[1]+dy],[a[0]-dx,a[1]-dy],[b[0]-dx,b[1]-dy],[b[0]+dx,b[1]+dy]]);
  }
  for(const p of g.points)pieces.push(Array.from({length:CIRCLE_SEGMENTS},(_,i)=>[p[0]+radius*Math.cos(i*2*Math.PI/CIRCLE_SEGMENTS),p[1]+radius*Math.sin(i*2*Math.PI/CIRCLE_SEGMENTS)]));
  const bounds=pieces.map(p=>({min:[Math.min(...p.map(v=>v[0])),Math.min(...p.map(v=>v[1]))],max:[Math.max(...p.map(v=>v[0])),Math.max(...p.map(v=>v[1]))]}));
  const overlaps=(a,b)=>a.min[0]<=b.max[0]+EPS&&b.min[0]<=a.max[0]+EPS&&a.min[1]<=b.max[1]+EPS&&b.min[1]<=a.max[1]+EPS;
  const candidates=bounds.map((a,i)=>bounds.flatMap((b,j)=>i!==j&&overlaps(a,b)?[j]:[]));
  let budget=0;
  const segments=new Map(),key=p=>p.map(round).join(','),pointAt=(a,b,t)=>a.map((v,i)=>round(v+(b[i]-v)*t));
  for(let pi=0;pi<pieces.length;pi++)for(const [a,b] of edges(pieces[pi])){
    const removed=[],length=distance(a,b),epsilon=EPS/length;
    const edgeBounds={min:[Math.min(a[0],b[0]),Math.min(a[1],b[1])],max:[Math.max(a[0],b[0]),Math.max(a[1],b[1])]};
    for(const oi of candidates[pi]){
      if(!overlaps(edgeBounds,bounds[oi]))continue;
      let low=0,high=1,sameBoundary=false,empty=false;
      for(const [c,d] of edges(pieces[oi])){
        if(++budget>4000000)throw new RangeError('路径曲面合并超过当前预算，请拆分路径或提供明确多边形');
        const sideLength=distance(c,d),start=cross(c,d,a)/sideLength,delta=(cross(c,d,b)-cross(c,d,a))/sideLength;
        if(Math.abs(delta)<=EPS){
          if(start<-EPS){empty=true;break;}
          if(Math.abs(start)<=EPS&&(b[0]-a[0])*(d[0]-c[0])+(b[1]-a[1])*(d[1]-c[1])>0)sameBoundary=true;
        } else if(delta>0)low=Math.max(low,-start/delta);else high=Math.min(high,-start/delta);
        if(high-low<=epsilon){empty=true;break;}
      }
      // On coincident boundaries with the same interior side keep one owner.
      // Oppositely directed boundaries are interior seams and both disappear.
      if(!empty&&high-low>epsilon&&!(sameBoundary&&pi<oi))removed.push([Math.max(0,low),Math.min(1,high)]);
    }
    removed.sort((a,b)=>a[0]-b[0]);
    let cursor=0;
    const append=(from,to)=>{if((to-from)*length<=EPS)return;const p=pointAt(a,b,from),q=pointAt(a,b,to),pk=key(p),qk=key(q);if(pk!==qk)segments.set(pk+'>'+qk,{a:p,b:q,from:pk,to:qk});};
    for(const [low,high] of removed){if(low>cursor+epsilon)append(cursor,low);cursor=Math.max(cursor,high);}
    if(cursor<1-epsilon)append(cursor,1);
  }
  const outgoing=new Map();
  for(const segment of segments.values()){if(!outgoing.has(segment.from))outgoing.set(segment.from,[]);outgoing.get(segment.from).push(segment);}
  const loops=[];
  for(const first of segments.values()){
    if(first.used)continue;
    const ring=[],origin=first.from;let current=first;
    for(let count=0;count<=segments.size;count++){
      if(current.used)throw new RangeError('路径边界无法形成独立闭环，请拆分路径或提供明确多边形');
      current.used=true;ring.push(current.a);
      if(current.to===origin)break;
      const next=(outgoing.get(current.to)??[]).filter(s=>!s.used);
      if(!next.length)throw new RangeError('路径宽度或折返形成退化曲面，请拆分路径或提供明确多边形');
      const vx=current.b[0]-current.a[0],vy=current.b[1]-current.a[1];
      const angle=s=>Math.atan2(vx*(s.b[1]-s.a[1])-vy*(s.b[0]-s.a[0]),vx*(s.b[0]-s.a[0])+vy*(s.b[1]-s.a[1]));
      current=next.sort((a,b)=>angle(b)-angle(a))[0];
    }
    if(ring.length>=3&&area(ring)>EPS)loops.push(ring);
  }
  const signed=ring=>ring.reduce((sum,p,i)=>{const q=ring[(i+1)%ring.length];return sum+p[0]*q[1]-q[0]*p[1];},0)/2;
  const shapes=loops.filter(ring=>signed(ring)>0).map(points=>({points,holes:[]}));
  for(const hole of loops.filter(ring=>signed(ring)<0)){
    const owner=shapes.filter(s=>insideRing(hole[0],s.points)).sort((a,b)=>area(a.points)-area(b.points))[0];
    if(!owner)throw new RangeError('路径内边界没有对应外边界');owner.holes.push(hole);
  }
  if(!shapes.length)throw new RangeError('路径没有可显示的曲面');
  return shapes;
}
const check=(id,code,title,status,message,objectIds=[],evidence)=>({id,code,title,status,message,objectIds,...(evidence===undefined?{}:{evidence})});

/** Requirements contract: {criteria:[{id?,type,kind?,min?,max?,description?}],
 * manualChecks:[string]}. Semantic kinds select objects; their names do not
 * establish use, aesthetics, engineering performance or regulatory compliance.
 */
export function analyzeAgentScene(input,requirements={}) {
  const scene=normalizeAgentScene(input),siteArea=area(scene.site.boundary),kindCounts=Object.create(null),sums=Object.create(null);
  const objects=scene.objects.map(o=>{
    kindCounts[o.kind]=(kindCounts[o.kind]??0)+1;
    const value=footprintArea(o.geometry),length=o.geometry.type==='path'?pathSegments(o.geometry).reduce((sum,[a,b])=>sum+distance(a,b),0):0;
    if (value!==null) sums[o.kind]=(sums[o.kind]??0)+value;
    return {id:o.id,name:o.name,kind:o.kind,footprintAreaM2:value===null?null:round(value),pathLengthM:round(length),pathSurfaceEstimateM2:o.geometry.type==='path'?round(length*o.geometry.width):null,bounds:geometryBounds(o.geometry),withinSite:withinSite(o.geometry,scene.site.boundary)};
  });
  const outside=objects.filter(o=>!o.withinSite).map(o=>o.id);
  const checks=[check('scene-schema','scene-schema','实际场景几何','pass','全部对象已经通过坐标、尺寸、多边形拓扑和 ID 检查。'),check('scene-objects','scene-objects','实际设计对象',objects.length?'pass':'fail',objects.length?`场景含 ${objects.length} 个可编辑对象。`:'场景没有任何设计对象。'),check('site-containment','site-containment','场地边界',outside.length?'fail':'pass',outside.length?'部分实际几何超出场地；路径检查包含宽度，圆形检查包含半径。':'全部对象水平投影位于场地内；未建立规划退界结论。',outside)];
  const criteria=Array.isArray(requirements)?requirements:requirements?.criteria??[];
  if (!Array.isArray(criteria)||criteria.length>AGENT_SCENE_LIMITS.criteria) throw new RangeError('验收条件最多 '+AGENT_SCENE_LIMITS.criteria+' 条');
  for (let index=0;index<criteria.length;index++) {
    const criterion=criteria[index],key=typeof criterion?.id==='string'?criterion.id.slice(0,80):'requirement-'+(index+1),title=typeof criterion?.description==='string'?criterion.description.slice(0,500):String(criterion?.type??'待核验要求');
    const type=criterion?.type,kind=criterion?.kind;
    const selected=scene.objects.filter(o=>kind===undefined||o.kind===kind);
    const objectIds=selected.map(o=>o.id);
    let status='unknown',message='此要求尚无对应的自动检查；不能由模型文字判定通过。',evidence;
    try {
      if (kind!==undefined) text(kind,'检查类别',80);
      if (type==='within-site') { const failed=objects.filter(o=>objectIds.includes(o.id)&&!o.withinSite);status=selected.length&&failed.length===0?'pass':'fail';message=selected.length?`${failed.length} 个所选对象超出场地。`:'没有匹配的实际对象。';evidence={outsideIds:failed.map(o=>o.id)}; }
      else if (type==='object-count') {
        const min=number(criterion.min??0,'最少数量',0,500),max=number(criterion.max??500,'最多数量',min,500);if(!Number.isInteger(min)||!Number.isInteger(max))throw new RangeError('数量须为整数');
        status=selected.length>=min&&selected.length<=max?'pass':'fail';message=`实际有 ${selected.length} 个对象，要求 ${min}–${max} 个；类别是对象声明，不代表功能或专业合格。`;evidence={actual:selected.length,min,max};
      } else if (type==='area'||type==='area-ratio') {
        const maximum=type==='area-ratio'?1:1e9,min=number(criterion.min??0,'面积下限',0,maximum),max=number(criterion.max??maximum,'面积上限',min,maximum);
        if (!selected.length) { status=min>0?'fail':'pass';message='匹配对象的实际面积为 0。';evidence={actual:0,min,max}; }
        else if (selected.some(o=>o.geometry.type==='path')) message='路径宽度和长度已计算；弯角、自交处的覆盖并集未计算，面积要求保持待核验。';
        else if (selected.some(o=>!objects.find(v=>v.id===o.id).withinSite)) message='部分对象超出场地；未将场外面积计为有效场地覆盖。';
        else {
          let overlap=false;
          for(let i=0;i<selected.length&&!overlap;i++)for(let j=0;j<i;j++)if(profilesOverlap(footprint(selected[i].geometry),footprint(selected[j].geometry))){overlap=true;break;}
          if(overlap)message='所选对象的投影存在重叠；未把重复面积累加为覆盖率，需执行并集面积工具。';
          else { const sum=selected.reduce((s,o)=>s+footprintArea(o.geometry),0),actual=type==='area-ratio'?sum/siteArea:sum;status=actual>=min-EPS&&actual<=max+EPS?'pass':'fail';message=`实际${type==='area-ratio'?'覆盖比例':'面积'}为 ${round(actual)}${type==='area'?' m²':''}，所选投影已检查互不重叠。`;evidence={actual:round(actual),min,max,unit:type==='area-ratio'?'ratio':'m2',aggregation:'non-overlapping-projections'}; }
        }
      } else if (type==='path-connected') {
        const network=pathConnectivity(selected);status=network.pathCount>0&&network.componentCount===1?'pass':'fail';message=`实际路径形成 ${network.componentCount} 个连通分量；检查同标高有宽度路径，不代表坡度、无障碍或消防验收。`;evidence=network;
      } else if (type==='path-width') {
        const paths=selected.filter(o=>o.geometry.type==='path'),minimum=number(criterion.min,'路径净宽下限',.0001,10000),actual=paths.length?Math.min(...paths.map(o=>o.geometry.width)):null;
        status=actual!==null&&actual>=minimum-EPS?'pass':'fail';message=actual===null?'没有匹配的实际路径。':`模型路径宽度最小 ${round(actual)} m，要求至少 ${minimum} m；未检查障碍物侵占后的净宽。`;evidence={actual,min:minimum,unit:'m'};
      }
    } catch (error) { status='unknown';message='检查条件无效：'+error.message; }
    checks.push(check(key,type??'unsupported',title,status,message,objectIds,evidence));
  }
  const manual=Array.isArray(requirements)?[]:requirements?.manualChecks??[];
  if (!Array.isArray(manual)||manual.length>40) throw new RangeError('人工/专业待核验事项最多 40 条');
  for(let i=0;i<manual.length;i++)checks.push(check('manual-'+(i+1),'manual-review',text(manual[i],'待核验事项',1000),'unknown','这项要求需要进一步的工具执行、输入资料或人工评议。'));
  checks.push(check('design-acceptance','design-acceptance','完整设计任务验收','unknown','几何与显式指标检查不自动证明全部自然语言要求、美学、功能、结构或规范已经满足。'));
  const counts={pass:0,fail:0,unknown:0};for(const item of checks)counts[item.status]++;
  return {status:counts.fail?'requires-review':'ready-for-review',executed:true,engineeringApproved:false,checks,counts,metrics:{siteAreaM2:round(siteArea),objectCount:objects.length,kindCounts,footprintSumM2:round(Object.values(sums).reduce((sum,v)=>sum+v,0)),footprintSumM2ByKind:Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,round(v)])),footprintUnmeasuredObjectIds:objects.filter(o=>o.footprintAreaM2===null).map(o=>o.id),footprintScope:'Sum of individual known projections; overlaps are not subtracted. Paths excluded.',pathLengthM:round(objects.reduce((sum,o)=>sum+o.pathLengthM,0)),pathConnectivity:pathConnectivity(scene.objects),bounds:sceneBounds(scene)},objects,assumptions:clone(scene.assumptions)};
}

/** Triangulated display/export mesh. Primitives remain separate objects; no
 * Boolean union, BIM semantics, survey accuracy or construction detail inferred.
 */
export function agentSceneMesh(input) {
  const scene=normalizeAgentScene(input),vertices=[],faces=[],objects=[];
  function begin(o) { const item={id:o.id,name:o.name,kind:o.kind,firstVertex:vertices.length,firstFace:faces.length};objects.push(item);return item; }
  function reserveVertices(count) { if(vertices.length+count>AGENT_SCENE_LIMITS.meshVertices)throw new RangeError('场景网格顶点超过当前预算，请分批交付或降低曲线采样密度'); }
  function face(indices,o,color) { if(faces.length+indices.length-2>AGENT_SCENE_LIMITS.meshFaces)throw new RangeError('场景网格面数超过当前预算，请分批交付');for(let i=1;i<indices.length-1;i++)faces.push({indices:[indices[0],indices[i],indices[i+1]],objectId:o.id,kind:o.kind,color}); }
  function prism(shape,z,height,o,color) {
    const t=triangles(shape),q=vertices.length,n=t.points.length;reserveVertices(n*(height>EPS?2:1));for(const p of t.points)vertices.push([p[0],p[1],z+height]);
    for(let i=0;i<t.indices.length;i+=3)face(t.indices.slice(i,i+3).map(v=>q+v),o,color);
    if(height<=EPS)return;
    for(const p of t.points)vertices.push([p[0],p[1],z]);
    for(let i=0;i<t.indices.length;i+=3)face(t.indices.slice(i,i+3).reverse().map(v=>q+n+v),o,color);
    let offset=0;for(const ring of [shape.points,...shape.holes]){for(let i=0;i<ring.length;i++){const a=q+offset+i,b=q+offset+(i+1)%ring.length;face([a,a+n,b+n,b],o,color);}offset+=ring.length;}
  }
  function circle(x,y,z,radius,height,o,color) { const points=Array.from({length:CIRCLE_SEGMENTS},(_,i)=>[x+radius*Math.cos(i*2*Math.PI/CIRCLE_SEGMENTS),y+radius*Math.sin(i*2*Math.PI/CIRCLE_SEGMENTS)]);prism({points,holes:[]},z,height,o,color); }
  function sphere(g,o,color) {
    const segments=16,rings=8,q=vertices.length;
    reserveVertices((rings-1)*segments+2);
    vertices.push([g.x,g.y,g.z+g.radius]);
    for(let j=1;j<rings;j++){const latitude=j*Math.PI/rings;for(let i=0;i<segments;i++){const longitude=i*2*Math.PI/segments;vertices.push([g.x+g.radius*Math.sin(latitude)*Math.cos(longitude),g.y+g.radius*Math.sin(latitude)*Math.sin(longitude),g.z+g.radius*Math.cos(latitude)]);}}
    const bottom=vertices.length;vertices.push([g.x,g.y,g.z-g.radius]);
    for(let i=0;i<segments;i++){const next=(i+1)%segments;face([q,q+1+i,q+1+next],o,color);for(let j=0;j<rings-2;j++){const a=q+1+j*segments+i,b=q+1+j*segments+next;face([a,a+segments,b+segments,b],o,color);}const last=q+1+(rings-2)*segments;face([last+i,bottom,last+next],o,color);}
  }
  const ground=begin({id:'site',name:'场地',kind:'site'});prism({points:scene.site.boundary,holes:[]},scene.site.z,0,ground,scene.site.color);
  for(const source of scene.objects){const o=begin(source),g=source.geometry,c=source.material.color;
    if(g.type==='polygon')prism(g,g.z,g.height,o,c);
    else if(g.type==='box')prism(boxProfile(g),g.z,g.height,o,c);
    else if(g.type==='cylinder')circle(g.x,g.y,g.z,g.radius,g.height,o,c);
    else if(g.type==='sphere')sphere(g,o,c);
    else for(const shape of pathProfiles(g))prism(shape,g.z,g.height,o,c);
  }
  objects.forEach((o,i)=>{o.vertexCount=(objects[i+1]?.firstVertex??vertices.length)-o.firstVertex;o.faceCount=(objects[i+1]?.firstFace??faces.length)-o.firstFace;});
  return {vertices:vertices.map(p=>p.map(round)),faces,objects,bounds:sceneBounds(scene),units:'m',engineeringApproved:false,scope:'Separate design object surfaces. Each path has a merged sampled surface with rounded joins. No Boolean union between objects or BIM semantics.'};
}

export function exportAgentSceneOBJ(input) {
  const scene=normalizeAgentScene(input),mesh=agentSceneMesh(scene),lines=['# TensorArchitect agent scene','# Units: metres; world Z up; separate primitives, not a Booleaned BIM model.','# '+scene.name.replace(/[\r\n]/g,' ')];
  for(const p of mesh.vertices)lines.push('v '+p.join(' '));
  let current;for(const f of mesh.faces){if(f.objectId!==current){current=f.objectId;lines.push('o '+current);}lines.push('f '+f.indices.map(i=>i+1).join(' '));}
  return lines.join('\n')+'\n';
}

export function exportAgentSceneSVG(input) {
  const scene=normalizeAgentScene(input),b=sceneBounds(scene),scale=850/Math.max(b.width,b.depth,1),width=b.width*scale+100,height=b.depth*scale+125;
  const p=point=>[50+(point[0]-b.min[0])*scale,45+(b.max[1]-point[1])*scale];
  const ringPath=ring=>'M '+ring.map(v=>p(v).join(' ')).join(' L ')+' Z';
  const items=[`<path d="${ringPath(scene.site.boundary)}" fill="${scene.site.color}" stroke="#476052" stroke-width="1.3"/>`];
  for(const o of [...scene.objects].sort((a,b)=>(a.geometry.z+(a.geometry.height??a.geometry.radius??0))-(b.geometry.z+(b.geometry.height??b.geometry.radius??0)))){
    const g=o.geometry,c=o.material.color,title=`<title>${xml(o.name)} · ${xml(o.kind)}</title>`;let markup;
    if(g.type==='path'){const pts=g.closed?[...g.points,g.points[0]]:g.points;markup=`<path d="M ${pts.map(v=>p(v).join(' ')).join(' L ')}" fill="none" stroke="${c}" stroke-width="${g.width*scale}" stroke-linejoin="round" stroke-linecap="round">${title}</path>`;}
    else if(g.type==='sphere'||g.type==='cylinder'){const [x,y]=p([g.x,g.y]);markup=`<circle cx="${x}" cy="${y}" r="${g.radius*scale}" fill="${c}" stroke="#405447" stroke-width="0.5">${title}</circle>`;}
    else {const shape=footprint(g);markup=`<path d="${[shape.points,...shape.holes].map(ringPath).join(' ')}" fill="${c}" fill-rule="evenodd" stroke="#405447" stroke-width="0.6">${title}</path>`;}
    items.push(`<g id="${xml(o.id)}" data-kind="${xml(o.kind)}">${markup}</g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width)}" height="${round(height)}" viewBox="0 0 ${round(width)} ${round(height)}" role="img"><title>${xml(scene.name)} · 实际模型平面</title><rect width="100%" height="100%" fill="#f7faf8"/>${items.join('')}<text x="50" y="${height-44}" font-size="18" font-family="sans-serif">${xml(scene.name)}</text><text x="50" y="${height-20}" font-size="13" font-family="sans-serif">单位 m · 同源模型平面投影 · 非施工图或专业批准</text></svg>\n`;
}
