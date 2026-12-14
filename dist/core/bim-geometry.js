/** BIM geometry in metres; world Z up. No project, exchange or UI dependencies.
 * Circular surfaces use 32 facets for display and convex SAT; quantities are
 * analytic. Clearance results are explicitly broad-phase candidates, not a
 * certified minimum distance. IFC writes the analytic profiles separately.
 */
import earcut from '../vendor/earcut.js';

export const BIM_CIRCLE_SEGMENTS = 32;
const EPS = 1e-9;
const BOX_FACES = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
const copy = value => structuredClone(value);
const add = (a,b) => a.map((v,i)=>v+b[i]);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const mul = (a,s) => a.map(v=>v*s);
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = a => Math.hypot(...a);
const unit = a => { const n=norm(a); return n>EPS?mul(a,1/n):null; };
const distance = (a,b) => norm(sub(a,b));
const mean = points => points[0].map((_,i)=>points.reduce((s,p)=>s+p[i],0)/points.length);
const plain = (v,label) => { if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+' 必须是普通对象'); return v; };
const allowed = (v,keys,label) => { plain(v,label); for(const key of Object.keys(v))if(!keys.includes(key))throw new TypeError(label+' 含未知字段 '+key); };
const finite = (v,label,min=-10000,max=10000) => { if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(label+' 必须是 '+min+' 至 '+max+' 范围内的有限数字'); return Object.is(v,-0)?0:v; };
const positive = (v,label) => finite(v,label,1e-6,10000);
const point = (v,dim,label) => { if(!Array.isArray(v)||v.length!==dim)throw new TypeError(label+' 必须为 '+dim+' 维坐标'); return v.map((x,i)=>finite(x,label+'.'+i)); };
const orient = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const signedArea = ring => ring.reduce((s,p,i)=>{const q=ring[(i+1)%ring.length]; return s+p[0]*q[1]-q[0]*p[1];},0)/2;
const perimeter = ring => ring.reduce((s,p,i)=>s+distance(p,ring[(i+1)%ring.length]),0);
const onSegment = (p,a,b) => Math.abs(orient(a,b,p))<=EPS&&p[0]>=Math.min(a[0],b[0])-EPS&&p[0]<=Math.max(a[0],b[0])+EPS&&p[1]>=Math.min(a[1],b[1])-EPS&&p[1]<=Math.max(a[1],b[1])+EPS;
function segmentsIntersect(a,b,c,d){
  const x=orient(a,b,c),y=orient(a,b,d),z=orient(c,d,a),w=orient(c,d,b);
  if(((x>EPS&&y<-EPS)||(x<-EPS&&y>EPS))&&((z>EPS&&w<-EPS)||(z<-EPS&&w>EPS)))return true;
  return (Math.abs(x)<=EPS&&onSegment(c,a,b))||(Math.abs(y)<=EPS&&onSegment(d,a,b))||(Math.abs(z)<=EPS&&onSegment(a,c,d))||(Math.abs(w)<=EPS&&onSegment(b,c,d));
}
function insideRing(p,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j],b=ring[i]; if(onSegment(p,a,b))return false;
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }return inside;
}
function normalizeRing(value,label,clockwise=false){
  if(!Array.isArray(value)||value.length<3||value.length>256)throw new RangeError(label+' 须为 3–256 个顶点的闭合轮廓（不重复末点）');
  const ring=value.map((p,i)=>point(p,2,label+'.'+i));
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length],c=ring[(i+2)%ring.length];
    if(distance(a,b)<=EPS)throw new RangeError(label+' 含重复相邻顶点或重复末点');
    if(Math.abs(orient(a,b,c))<=EPS&&dot(sub(a,b),sub(c,b))>EPS)throw new RangeError(label+' 有回折重叠的边');
    for(let j=i+1;j<ring.length;j++)if(j!==i+1&&!(i===0&&j===ring.length-1)&&segmentsIntersect(a,b,ring[j],ring[(j+1)%ring.length]))throw new RangeError(label+' 自相交');
  }
  const area=signedArea(ring); if(Math.abs(area)<=EPS)throw new RangeError(label+' 面积为零');
  if((area<0)!==clockwise)ring.reverse();
  return ring;
}
function ringsTouch(a,b){return a.some((p,i)=>b.some((q,j)=>segmentsIntersect(p,a[(i+1)%a.length],q,b[(j+1)%b.length])));}

function transverseBores(input,segment){
  if(!Array.isArray(input)||input.length>32)throw new RangeError('横向圆孔最多 32 处');
  if(!input.length)return [];
  if(segment.section!=='rectangle'||segment.wallThickness||segment.start[2]!==segment.end[2])
    throw new RangeError('横向圆孔仅适用于水平、实心的矩形梁');
  const length=distance(segment.start,segment.end),out=[],ids=new Set();
  for(const value of input){
    allowed(value,['id','station','offsetZ','diameter'],'横向圆孔');
    if(typeof value.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value.id)||ids.has(value.id))throw new RangeError('圆孔须有唯一的有效编号');
    const bore={id:value.id,station:finite(value.station,'圆孔沿轴里程'),offsetZ:finite(value.offsetZ,'相对梁轴的孔心高差'),diameter:positive(value.diameter,'孔径')};
    const r=bore.diameter/2;
    if(bore.station-r<=EPS||bore.station+r>=length-EPS||Math.abs(bore.offsetZ)+r>=segment.height/2-EPS)throw new RangeError('圆孔须完全位于梁侧面轮廓内部');
    if(out.some(b=>Math.hypot(bore.station-b.station,bore.offsetZ-b.offsetZ)<=r+b.diameter/2+EPS))throw new RangeError('梁内圆孔不得相交或相切');
    ids.add(bore.id);out.push(bore);
  }
  return out;
}

/** Strict, canonical geometry validation, shared with the schema normalizer. */
export function normalizeBimGeometry(input){
  plain(input,'构件几何');
  if(input.kind==='box'){
    allowed(input,['kind','x','y','z','width','depth','height','rotation'],'长方体几何');
    return {kind:'box',x:finite(input.x,'x'),y:finite(input.y,'y'),z:finite(input.z,'z'),width:positive(input.width,'宽度'),depth:positive(input.depth,'深度'),height:positive(input.height,'高度'),rotation:finite(input.rotation??0,'旋转角',-360,360)};
  }
  if(input.kind==='extrusion'){
    allowed(input,['kind','profile','holes','z','height'],'拉伸几何');
    const profile=normalizeRing(input.profile,'外轮廓');
    if(!Array.isArray(input.holes??[])||(input.holes??[]).length>32)throw new RangeError('孔洞须为最多 32 个轮廓的数组');
    const holes=(input.holes??[]).map((ring,i)=>normalizeRing(ring,'孔洞 '+i,true));
    if(profile.length+holes.reduce((s,r)=>s+r.length,0)>1024)throw new RangeError('拉伸轮廓总顶点不能超过 1024');
    for(let i=0;i<holes.length;i++){
      const h=holes[i];if(!insideRing(h[0],profile)||ringsTouch(profile,h))throw new RangeError('孔洞必须严格位于外轮廓内部且不接触外边');
      for(let j=0;j<i;j++)if(ringsTouch(h,holes[j])||insideRing(h[0],holes[j])||insideRing(holes[j][0],h))throw new RangeError('孔洞之间不得重叠、接触或嵌套');
    }
    if(Math.abs(signedArea(profile))-holes.reduce((s,h)=>s+Math.abs(signedArea(h)),0)<=EPS)throw new RangeError('拉伸净截面面积必须大于零');
    return {kind:'extrusion',profile,holes,z:finite(input.z,'底标高'),height:positive(input.height,'拉伸高度')};
  }
  if(input.kind==='segment'){
    if(!['rectangle','circle'].includes(input.section))throw new RangeError('截面仅支持 rectangle 或 circle');
    allowed(input,['kind','start','end','section',...(input.section==='circle'?['diameter']:['width','height']),'wallThickness','transverseBores'],'线性构件几何');
    const start=point(input.start,3,'起点'),end=point(input.end,3,'终点');
    if(distance(start,end)<1e-6)throw new RangeError('线性构件起终点不能重合');
    const g={kind:'segment',start,end,section:input.section};
    if(g.section==='circle')g.diameter=positive(input.diameter,'外径');
    else {g.width=positive(input.width,'截面宽');g.height=positive(input.height,'截面高');}
    g.wallThickness=finite(input.wallThickness??0,'壁厚',0,10000);
    const min=g.section==='circle'?g.diameter:Math.min(g.width,g.height);
    if(g.wallThickness>0&&2*g.wallThickness>=min-1e-9)throw new RangeError('壁厚必须小于最小截面尺寸的一半；实心使用零壁厚');
    if(input.transverseBores!==undefined){
      const bores=transverseBores(input.transverseBores,g);
      if(bores.length)g.transverseBores=bores;
    }
    return g;
  }
  throw new RangeError('不支持的构件几何 kind');
}

/** Bounds of nonempty finite vertices; useful for the model descriptor registry. */
export function geometryBounds(vertices){
  if(!Array.isArray(vertices)||!vertices.length)throw new RangeError('不能计算空网格的边界');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const p of vertices)for(let i=0;i<3;i++){if(!Number.isFinite(p[i]))throw new TypeError('非有限网格坐标');min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
  return {min,max};
}

/** Existing buildingMesh uses four CCW lower vertices followed by upper four. */
export function boxPart(points){
  if(!Array.isArray(points)||points.length!==8)throw new TypeError('盒体需要八个有序顶点');
  const vertices=points.map(p=>{if(!Array.isArray(p)||p.length!==3)throw new TypeError('盒体顶点必须为三维坐标');return p.map(v=>finite(v,'世界盒体顶点',-100000,100000));});
  return {vertices,faces:BOX_FACES.map(f=>[...f]),bounds:geometryBounds(vertices)};
}

function triangularPrism(a,b,c,toWorld,length){
  if(orient(a,b,c)<0)[b,c]=[c,b];
  const ring=[a,b,c],vertices=[...ring.map(p=>toWorld(p[0],p[1],0)),...ring.map(p=>toWorld(p[0],p[1],length))];
  const faces=[[0,2,1],[3,4,5],[0,1,4,3],[1,2,5,4],[2,0,3,5]];
  return {vertices,faces,bounds:geometryBounds(vertices)};
}
function profileMesh(profile,holes,length,toWorld){
  const rings=[profile,...holes],points=rings.flat(),starts=[],flat=[];
  let n=0;for(let i=0;i<rings.length;i++){if(i)starts.push(n);for(const p of rings[i]){flat.push(...p);n++;}}
  const triangulation=earcut(flat,starts,2),triangles=[];
  let triangleArea=0;
  for(let i=0;i<triangulation.length;i+=3){let [a,b,c]=triangulation.slice(i,i+3);if(orient(points[a],points[b],points[c])<0)[b,c]=[c,b];const area=orient(points[a],points[b],points[c])/2;if(area<=EPS)continue;triangles.push([a,b,c]);triangleArea+=area;}
  const targetArea=Math.abs(signedArea(profile))-holes.reduce((s,h)=>s+Math.abs(signedArea(h)),0);
  if(Math.abs(triangleArea-targetArea)>Math.max(1e-7,targetArea*1e-9))throw new RangeError('轮廓三角化未完整覆盖净截面，未输出不完整几何');
  const vertices=[...points.map(p=>toWorld(p[0],p[1],0)),...points.map(p=>toWorld(p[0],p[1],length))],faces=[];
  for(const [a,b,c] of triangles)faces.push([c,b,a],[a+n,b+n,c+n]);
  let index=0;for(const ring of rings){for(let i=0;i<ring.length;i++){const a=index+i,b=index+(i+1)%ring.length;faces.push([a,b,b+n,a+n]);}index+=ring.length;}
  const parts=triangles.map(([a,b,c])=>triangularPrism(points[a],points[b],points[c],toWorld,length));
  return {vertices,faces,parts,bounds:geometryBounds(vertices)};
}
function rectangularRing(width,height){return [[-width/2,-height/2],[width/2,-height/2],[width/2,height/2],[-width/2,height/2]];}
function circleRing(radius,clockwise=false){const ring=Array.from({length:BIM_CIRCLE_SEGMENTS},(_,i)=>{const a=i*Math.PI*2/BIM_CIRCLE_SEGMENTS;return [Math.cos(a)*radius,Math.sin(a)*radius];});return clockwise?ring.reverse():ring;}

/** World-space mesh, nonoverlapping convex cells, and analytic quantities. */
export function elementGeometry(element,project){
  const g=normalizeBimGeometry(element.geometry),level=project.levels?.find(l=>l.id===element.levelId);
  if(!level)throw new RangeError('BIM 构件所属楼层不存在');
  const building=project.buildings?.find(b=>b.id===level.buildingId);if(!building)throw new RangeError('BIM 构件所属建筑不存在');
  const origin=[finite(building.x,'建筑 x'),finite(building.y,'建筑 y'),finite(level.elevation,'楼面标高')];
  let mesh,length,area,grossVolume,netVolume,surfaceArea;
  if(g.kind==='box'){
    const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r),transform=(x,y,z)=>add(origin,[g.x+x*c-y*s,g.y+x*s+y*c,g.z+z]);
    const vertices=[[0,0,0],[g.width,0,0],[g.width,g.depth,0],[0,g.depth,0],[0,0,g.height],[g.width,0,g.height],[g.width,g.depth,g.height],[0,g.depth,g.height]].map(p=>transform(...p));
    const part=boxPart(vertices);mesh={...part,parts:[part]};length=g.height;area=g.width*g.depth;grossVolume=netVolume=area*g.height;surfaceArea=2*(area+g.width*g.height+g.depth*g.height);
  }else if(g.kind==='extrusion'){
    area=Math.abs(signedArea(g.profile))-g.holes.reduce((s,h)=>s+Math.abs(signedArea(h)),0);length=g.height;
    grossVolume=Math.abs(signedArea(g.profile))*g.height;netVolume=area*g.height;surfaceArea=2*area+[g.profile,...g.holes].reduce((s,r)=>s+perimeter(r),0)*g.height;
    mesh=profileMesh(g.profile,g.holes,g.height,(x,y,z)=>add(origin,[x,y,g.z+z]));
  }else{
    const direction=unit(sub(g.end,g.start));length=distance(g.start,g.end);
    const reference=Math.abs(direction[2])>0.99?[0,1,0]:[0,0,1],xAxis=unit(cross(reference,direction)),yAxis=cross(direction,xAxis),start=add(origin,g.start);
    const toWorld=(x,y,z)=>add(start,add(add(mul(xAxis,x),mul(yAxis,y)),mul(direction,z)));
    let profile,holes=[],outerArea,innerArea=0,perimeterTotal;
    if(g.section==='circle'){
      const radius=g.diameter/2,inner=g.wallThickness?radius-g.wallThickness:0;profile=circleRing(radius);if(inner)holes=[circleRing(inner,true)];
      outerArea=Math.PI*radius*radius;innerArea=Math.PI*inner*inner;perimeterTotal=2*Math.PI*(radius+inner);
    }else{
      profile=rectangularRing(g.width,g.height);outerArea=g.width*g.height;perimeterTotal=2*(g.width+g.height);
      if(g.wallThickness){const iw=g.width-2*g.wallThickness,ih=g.height-2*g.wallThickness;holes=[rectangularRing(iw,ih).reverse()];innerArea=iw*ih;perimeterTotal+=2*(iw+ih);}
    }
    area=outerArea-innerArea;grossVolume=outerArea*length;netVolume=area*length;surfaceArea=2*area+perimeterTotal*length;
    if(g.transverseBores){
      const half=g.height/2,side=[[0,-half],[length,-half],[length,half],[0,half]];
      const rings=g.transverseBores.map(b=>circleRing(b.diameter/2,true).map(([x,y])=>[b.station+x,b.offsetZ+y]));
      // The longitudinal side and vertical axis have their outward normal toward -xAxis.
      mesh=profileMesh(side,rings,g.width,(station,z,depth)=>toWorld(g.width/2-depth,z,station));
      for(const bore of g.transverseBores){
        const disk=Math.PI*(bore.diameter/2)**2;
        netVolume-=disk*g.width;
        surfaceArea+=Math.PI*bore.diameter*g.width-2*disk;
      }
    }else mesh=profileMesh(profile,holes,length,toWorld);
  }
  return {...mesh,quantities:{length,area,grossVolume,netVolume,surfaceArea},tessellation:g.kind==='segment'&&(g.section==='circle'||g.transverseBores)?{method:'inscribed-regular-polygon',segments:BIM_CIRCLE_SEGMENTS,quantities:'analytic-circle'}:null};
}

const boundsGap = (a,b) => Math.hypot(...a.min.map((v,i)=>Math.max(0,b.min[i]-a.max[i],v-b.max[i])));
const boundsOverlap = (a,b,tolerance=0) => a.min.every((v,i)=>Math.min(a.max[i],b.max[i])-Math.max(v,b.min[i])>tolerance);
function canonicalAxis(axis){
  const a=unit(axis);if(!a)return null;const first=a.find(v=>Math.abs(v)>1e-8);return first<0?mul(a,-1):a;
}
function uniqueAxes(axes){
  const out=[];for(const axis of axes){const a=canonicalAxis(axis);if(a&&!out.some(v=>Math.abs(dot(a,v))>1-1e-8))out.push(a);}return out;
}
function preparedPart(part){
  const vertices=part.vertices,faces=part.faces;
  if(!Array.isArray(vertices)||vertices.length<4||!Array.isArray(faces)||faces.length<4)throw new TypeError('碰撞部件须为闭合凸多面体');
  const edges=[],normals=[];
  for(const face of faces){const ps=face.map(i=>vertices[i]);if(ps.some(v=>!v)||ps.length<3)throw new RangeError('碰撞面索引无效');let normal=null;for(let i=1;i<ps.length-1&&!normal;i++)normal=unit(cross(sub(ps[i],ps[0]),sub(ps[i+1],ps[0])));if(normal)normals.push(normal);for(let i=0;i<ps.length;i++)edges.push(sub(ps[(i+1)%ps.length],ps[i]));}
  return {vertices,bounds:geometryBounds(vertices),normals:uniqueAxes(normals),edges:uniqueAxes(edges)};
}
function projection(vertices,axis){let min=Infinity,max=-Infinity;for(const p of vertices){const d=dot(p,axis);min=Math.min(min,d);max=Math.max(max,d);}return [min,max];}
function convexIntersection(a,b,tolerance){
  if(!boundsOverlap(a.bounds,b.bounds,tolerance))return null;
  const axes=uniqueAxes([...a.normals,...b.normals,...a.edges.flatMap(x=>b.edges.map(y=>cross(x,y)))]);
  let penetration=Infinity;
  for(const axis of axes){const [amin,amax]=projection(a.vertices,axis),[bmin,bmax]=projection(b.vertices,axis);if(Math.min(amax,bmax)-Math.max(amin,bmin)<=tolerance+EPS)return null;penetration=Math.min(penetration,amax-bmin,bmax-amin);}
  return {penetration,point:a.bounds.min.map((v,i)=>(Math.max(v,b.bounds.min[i])+Math.min(a.bounds.max[i],b.bounds.max[i]))/2)};
}
function clashId(a,b,kind){const text=[a,b].sort().join('\u0000')+'\u0000'+kind;let hash=0x811c9dc5;for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,0x01000193);}return 'clash-'+kind+'-'+(hash>>>0).toString(16).padStart(8,'0');}

/** Broad-phase sweep and prune; complete convex SAT for each candidate cell.
 * maxPairs bounds broad-phase object pairs and an additional bounded cell budget
 * prevents one heavily subdivided pair blocking the UI. Truncation is explicit.
 */
export function geometryClashes(objects,{tolerance=0.001,clearance=0,maxPairs=250000,maxResults=2000}={}){
  finite(tolerance,'碰撞容差',0,10);finite(clearance,'净距候选阈值',0,100);finite(maxPairs,'最大检查对数',0,1000000);finite(maxResults,'最大结果数',0,10000);
  if(!Number.isInteger(maxPairs)||!Number.isInteger(maxResults))throw new RangeError('碰撞检查上限须为整数');
  if(!Array.isArray(objects)||objects.length>20000)throw new RangeError('碰撞对象须为有界数组');
  const seen=new Set(),prepared=[];
  for(const object of objects){if(typeof object.id!=='string'||seen.has(object.id))throw new RangeError('碰撞对象 ID 必须存在且唯一');seen.add(object.id);if(!object.parts?.length)continue;const parts=object.parts.map(preparedPart),bounds=object.bounds??geometryBounds(parts.flatMap(p=>p.vertices));prepared.push({id:object.id,parts,bounds});}
  prepared.sort((a,b)=>a.bounds.min[0]-b.bounds.min[0]||a.id.localeCompare(b.id));
  const clashes=[],maxPartPairs=Math.min(2000000,Math.max(1000,maxPairs*8));let testedPairs=0,partPairs=0,truncated=false;
  scan:for(let i=0;i<prepared.length;i++)for(let j=i+1;j<prepared.length;j++){
    const a=prepared[i],b=prepared[j];if(b.bounds.min[0]-a.bounds.max[0]>clearance+EPS)break;
    if(testedPairs>=maxPairs){truncated=true;break scan;}testedPairs++;
    const gap=boundsGap(a.bounds,b.bounds);if(gap>clearance+EPS)continue;
    let hit=null;
    if(boundsOverlap(a.bounds,b.bounds,tolerance)){
      for(const pa of a.parts){for(const pb of b.parts){if(!boundsOverlap(pa.bounds,pb.bounds,tolerance))continue;if(partPairs>=maxPartPairs){truncated=true;break scan;}partPairs++;const candidate=convexIntersection(pa,pb,tolerance);if(candidate&&(!hit||candidate.penetration>hit.penetration))hit=candidate;} }
    }
    if(hit||clearance>0){
      if(clashes.length>=maxResults){truncated=true;break scan;}
      const [aId,bId]=[a.id,b.id].sort(),kind=hit?'hard':'clearance';
      clashes.push({id:clashId(aId,bId,kind),aId,bId,kind,distance:hit?0:gap,penetration:hit?.penetration??null,point:hit?.point??a.bounds.min.map((v,k)=>(Math.max(v,b.bounds.min[k])+Math.min(a.bounds.max[k],b.bounds.max[k]))/2),method:hit?'convex-sat-faceted':'aabb-distance-lower-bound-candidate'});
    }
  }
  return {clashes,testedPairs,partPairs,truncated,method:'AABB sweep + complete convex SAT; circular surfaces have '+BIM_CIRCLE_SEGMENTS+' facets. Clearance distance is an AABB lower bound and requires review.',tolerance,clearance};
}

const pointKey = p => p.map(v=>Math.round(v/1e-8)).join(',');
const segmentKey = (a,b) => [pointKey(a),pointKey(b)].sort().join('|');
function boundaryFaces(object){
  if(object.faces?.length){
    if(object.faces[0]?.points)return object.faces.map(f=>f.points);
    if(object.vertices)return object.faces.map(face=>(face.indices??face).map(i=>object.vertices[i]));
  }
  // Internal shared cell faces cancel, so sections never display the convex
  // decomposition itself. Triangulation cells share identical coordinates.
  const cells=new Map();for(const part of object.parts??[])for(const face of part.faces){const points=face.map(i=>part.vertices[i]),key=points.map(pointKey).sort().join('|');if(cells.has(key))cells.delete(key);else cells.set(key,points);}return [...cells.values()];
}

/** Union of nonoverlapping convex-cell sections. Opposite cell boundaries may
 * overlap only partly (slabs split around a hole); split collinear intervals
 * before parity cancellation, instead of drawing internal decomposition seams.
 */
function unionSectionSegments(segments,coordinate,position){
  const other=[0,1,2].filter(i=>i!==coordinate),groups=new Map(),precision=1e-7;
  for(const [start,end] of segments){
    const a=other.map(i=>start[i]),b=other.map(i=>end[i]);let d=sub(b,a),length=norm(d);if(length<=EPS)continue;d=mul(d,1/length);if(d[0]<-EPS||(Math.abs(d[0])<=EPS&&d[1]<0))d=mul(d,-1);
    const offset=d[0]*a[1]-d[1]*a[0],key=[...d,offset].map(v=>Math.round(v/precision)).join(','),interval=[dot(a,d),dot(b,d)].sort((x,y)=>x-y);
    if(!groups.has(key))groups.set(key,{d,offset,intervals:[]});groups.get(key).intervals.push(interval);
  }
  const result=[];
  for(const {d,offset,intervals} of groups.values()){
    const ends=intervals.flat().sort((a,b)=>a-b),cuts=[];for(const t of ends)if(!cuts.length||t-cuts.at(-1)>precision)cuts.push(t);
    let current=null;
    const emit=()=>{if(!current)return;result.push(current.map(t=>{const p=[0,0,0];p[coordinate]=position;p[other[0]]=d[0]*t-d[1]*offset;p[other[1]]=d[1]*t+d[0]*offset;return p;}));current=null;};
    for(let i=0;i<cuts.length-1;i++){const mid=(cuts[i]+cuts[i+1])/2,count=intervals.filter(([a,b])=>a<mid+EPS&&b>mid-EPS).length;if(count%2){if(current&&Math.abs(current[1]-cuts[i])<precision)current[1]=cuts[i+1];else{emit();current=[cuts[i],cuts[i+1]];}}else emit();}emit();
  }
  return result;
}

/** Exact plane/face intersections of the displayed surfaces, in world metres. */
export function geometrySection(objects,{axis='z',position}={}){
  const coordinate={x:0,y:1,z:2}[axis];if(coordinate===undefined)throw new RangeError('剖面轴须为 x、y 或 z');finite(position,'剖面位置',-100000,100000);
  const result=[];
  for(const object of objects){
    if(object.parts?.length){
      const segments=object.parts.flatMap(part=>geometrySection([{id:object.id,vertices:part.vertices,faces:part.faces}],{axis,position})[0]?.segments??[]);
      const united=unionSectionSegments(segments,coordinate,position);if(united.length)result.push({id:object.id,segments:united});continue;
    }
    const segments=new Map(),coplanar=new Map();
    for(const face of boundaryFaces(object)){
      const distances=face.map(p=>p[coordinate]-position);
      if(distances.every(v=>Math.abs(v)<=EPS)){
        for(let i=0;i<face.length;i++){const a=face[i],b=face[(i+1)%face.length],key=segmentKey(a,b);if(coplanar.has(key))coplanar.delete(key);else coplanar.set(key,[a,b]);}continue;
      }
      const hits=[];
      for(let i=0;i<face.length;i++){
        const a=face[i],b=face[(i+1)%face.length],da=distances[i],db=distances[(i+1)%face.length];
        if(Math.abs(da)<=EPS)hits.push([...a]);
        if((da<-EPS&&db>EPS)||(da>EPS&&db<-EPS)){const t=da/(da-db),p=a.map((v,k)=>v+(b[k]-v)*t);p[coordinate]=position;hits.push(p);}
      }
      const unique=[...new Map(hits.map(p=>[pointKey(p),p])).values()];if(unique.length<2)continue;
      let best=null,length=0;for(let i=0;i<unique.length;i++)for(let j=i+1;j<unique.length;j++){const d=distance(unique[i],unique[j]);if(d>length){length=d;best=[unique[i],unique[j]];}}
      if(best&&length>EPS)segments.set(segmentKey(...best),best);
    }
    for(const [key,segment] of coplanar)segments.set(key,segment);
    if(segments.size)result.push({id:object.id,segments:[...segments.values()].map(copy)});
  }
  return result;
}
