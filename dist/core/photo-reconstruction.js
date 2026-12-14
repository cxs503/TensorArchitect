/** Evidence-bound, parametric survey reconstruction. All geometry is millimetres,
 * Z up. Defaults are hypotheses, never measurements or a construction approval.
 * This is a constrained half-turn stair tool, not photogrammetry or code checking.
 */
import earcut from '../vendor/earcut.js';

export const PHOTO_STAIR_FORMAT='tensorarchitect-photo-stair';
export const PHOTO_STAIR_VERSION=1;
export const PHOTO_STAIR_PARAMETER_DEFS=Object.freeze({
  totalRise:{label:'总高差',unit:'mm',min:400,max:15000,default:4200},
  riserCount1:{label:'第一跑踢面数',unit:'count',min:2,max:48,default:14},
  riserCount2:{label:'第二跑踢面数',unit:'count',min:2,max:48,default:14},
  treadDepth:{label:'踏步进深',unit:'mm',min:150,max:600,default:300},
  flightWidth:{label:'梯段几何宽',unit:'mm',min:500,max:5000,default:1500},
  landingDepth:{label:'中间平台进深',unit:'mm',min:500,max:5000,default:1500},
  centralWallThickness:{label:'中央墙厚',unit:'mm',min:60,max:1000,default:200},
  wallHeight:{label:'中央墙顶标高',unit:'mm',min:500,max:20000,default:5100},
  waistThickness:{label:'梯板斜底竖向偏置',unit:'mm',min:80,max:600,default:200},
  landingThickness:{label:'平台总厚',unit:'mm',min:80,max:600,default:220},
  guardHeight:{label:'栏杆顶扁条中心高',unit:'mm',min:500,max:1800,default:1100},
  handrailHeight:{label:'独立扶手中心高',unit:'mm',min:400,max:1600,default:900},
  railTopWidth:{label:'栏杆顶扁条宽',unit:'mm',min:10,max:150,default:40},
  railThickness:{label:'栏杆顶扁条厚',unit:'mm',min:3,max:80,default:10},
  barThickness:{label:'竖杆沿栏杆方向厚',unit:'mm',min:3,max:60,default:10},
  barDepth:{label:'竖杆横向深',unit:'mm',min:10,max:150,default:40},
  barSpacing:{label:'竖杆轴线间距上限',unit:'mm',min:30,max:300,default:90},
  stoneThickness:{label:'石材面层厚',unit:'mm',min:5,max:80,default:30},
});
export const PHOTO_STAIR_VIEWS=Object.freeze(['plan','elevation','section','railing','isometric']);
const EPS=1e-7;
const xml=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const num=n=>Number(n.toFixed(5));
const cleanText=(v,label,max=500)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))throw new TypeError(label+' 需要有界非空文本');return v.trim();};
const plain=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+' 必须为普通对象');return v;};
function keys(v,allowed,label){plain(v,label);for(const k of Object.keys(v))if(!allowed.includes(k))throw new TypeError(label+' 未知字段 '+k);}
function id(v,label){const result=cleanText(v,label,100);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result))throw new TypeError(label+' 格式无效');return result;}
function finite(v,label,min,max){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(label+' 应为 '+min+' 至 '+max+' 的有限数');return Object.is(v,-0)?0:v;}
function signature(values){const s=JSON.stringify(values);let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return 'geometry-v1-'+(h>>>0).toString(16).padStart(8,'0');}
const defaultEvidence=[
  ['P01','mmexport1796693333241.jpg','外部总览，红圈标记目标楼梯',true],
  ['P02','mmexport1796693522217.jpg','第一跑底部近景：石材踏步、栏杆和墙侧扶手',true],
  ['P03','mmexport1796693526667.jpg','沿梯段向中间平台观察，较低独立扶手可见',true],
  ['P04','mmexport1796693529851.jpg','中平台观察两跑及中央高墙，支持折返拓扑',true],
  ['P05','mmexport1796693532729.jpg','平台栏杆直角转角及石材地面',true],
  ['P06','mmexport1796693535869.jpg','远距离空间总览',true],
  ['P07','mmexport1796693538669.jpg','木格柜背景的尺照，扁条可见宽约38–40 mm；未确认属于本楼梯',false],
  ['P08','mmexport1796693541713.jpg','木格柜背景的竖杆尺照，有透视视差，不可直接读取本楼梯净距',false],
].map(([id,fileName,description,locationVerified])=>({id,fileName,kind:'photo',description,locationVerified}));

export function createPhotoStairProject(){return normalizePhotoStairProject({format:PHOTO_STAIR_FORMAT,version:1,id:'photo-stair-001',name:'既有楼梯照片重建 · 测绘复核稿',units:'mm',topology:'half-turn',parameters:Object.fromEntries(Object.entries(PHOTO_STAIR_PARAMETER_DEFS).map(([key,d])=>[key,{value:d.default,status:'assumed',source:'初始几何假设；待现场复测，非照片实测值',evidenceIds:[]}])),evidence:structuredClone(defaultEvidence)});}

export function normalizePhotoStairProject(input){
  keys(input,['format','version','id','name','units','topology','parameters','evidence','review'],'照片楼梯项目');
  if(input.format!==PHOTO_STAIR_FORMAT||input.version!==1||input.units!=='mm')throw new TypeError('楼梯项目需要版本 1 和毫米单位。');
  if(input.topology!=='half-turn')throw new TypeError('当前模型仅支持双跑折返楼梯（half-turn）。其他楼梯的照片、测绘图和核查记录可在本项目资料区保存。');
  if(!Array.isArray(input.evidence)||input.evidence.length>80)throw new RangeError('证据记录最多80项');
  const evidenceIds=new Set();
  const evidence=input.evidence.map(e=>{keys(e,['id','fileName','kind','description','locationVerified','sha256'],'证据');const eid=id(e.id,'证据ID');if(evidenceIds.has(eid))throw new TypeError('证据ID重复');evidenceIds.add(eid);if(!['photo','measurement'].includes(e.kind)||typeof e.locationVerified!=='boolean')throw new TypeError('证据类型或部位核实状态无效');const fileName=cleanText(e.fileName,'证据文件名',240);if(/[\\/]/.test(fileName))throw new TypeError('证据文件名不能含路径');if(e.sha256!==undefined&&!/^[a-f0-9]{64}$/i.test(e.sha256))throw new TypeError('证据摘要必须是SHA-256');return {id:eid,fileName,kind:e.kind,description:cleanText(e.description,'证据说明',1600),locationVerified:e.locationVerified,...(e.sha256?{sha256:e.sha256.toLowerCase()}:{})};});
  const eMap=new Map(evidence.map(e=>[e.id,e]));
  keys(input.parameters,Object.keys(PHOTO_STAIR_PARAMETER_DEFS),'参数');
  const parameters={};
  for(const [key,def] of Object.entries(PHOTO_STAIR_PARAMETER_DEFS)){
    const p=input.parameters[key];keys(p,['value','status','source','evidenceIds'],def.label);
    const value=finite(p.value,def.label,def.min,def.max);if(def.unit==='count'&&!Number.isInteger(value))throw new RangeError(def.label+' 必须为整数');
    if(!['assumed','photo-estimated','measured'].includes(p.status))throw new TypeError(def.label+' 证据状态无效');
    if(!Array.isArray(p.evidenceIds)||p.evidenceIds.length>20||new Set(p.evidenceIds).size!==p.evidenceIds.length||p.evidenceIds.some(e=>!eMap.has(e)))throw new TypeError(def.label+' 证据引用缺失或重复');
    if(p.status==='measured'&&!p.evidenceIds.some(e=>eMap.get(e).kind==='measurement'&&eMap.get(e).locationVerified))throw new TypeError(def.label+' 实测状态需要已核实部位的现场测量记录');
    if(p.status==='photo-estimated'&&!p.evidenceIds.some(e=>eMap.get(e).kind==='photo'))throw new TypeError(def.label+' 照片估读需要照片引用');
    parameters[key]={value,status:p.status,source:cleanText(p.source,def.label+' 来源',1200),evidenceIds:[...p.evidenceIds]};
  }
  const v=Object.fromEntries(Object.entries(parameters).map(([k,p])=>[k,p.value])),riserHeight=v.totalRise/(v.riserCount1+v.riserCount2);
  if(riserHeight<50||riserHeight>400)throw new RangeError('参数组合产生的踢面高应在50–400 mm几何范围内；此范围不是规范合规判据');
  if(v.barSpacing<=v.barThickness)throw new RangeError('竖杆轴距必须大于竖杆厚');
  if(v.stoneThickness>=v.waistThickness||v.stoneThickness>=v.landingThickness||v.stoneThickness>=riserHeight)throw new RangeError('面层必须薄于梯板偏置、平台厚和踢面高');
  if(v.handrailHeight>=v.guardHeight)throw new RangeError('本照片拓扑的独立扶手应低于栏杆顶');
  if(v.wallHeight<v.totalRise)throw new RangeError('中央高墙应至少到达上层楼面');
  const run1=(v.riserCount1-1)*v.treadDepth,run2=(v.riserCount2-1)*v.treadDepth;
  if(run1>22000||run2>22000)throw new RangeError('梯段水平长度超出本工具工作范围');
  if(v.riserCount1*riserHeight<=v.landingThickness)throw new RangeError('中平台标高必须高于其板厚；此组合无法生成有效支承参考体');
  if(v.landingThickness<=riserHeight+v.stoneThickness)throw new RangeError('当前连续梯板/平台连接需要平台厚大于踢面高加面层厚；请复核该构造参数');
  const minActualPitch=Math.min(...[run1,run2,v.landingDepth,2*v.flightWidth+v.centralWallThickness].map(length=>length/Math.ceil(length/v.barSpacing)));
  if(v.barDepth+v.barThickness>2*minActualPitch+EPS)throw new RangeError('栏杆扁条截面过深或间距过密，会使转角共用杆与邻杆相交；请复核截面/间距');
  const geometryFingerprint=signature(v),snapshot=JSON.stringify(v),evidenceSnapshot=JSON.stringify({parameters,evidence}),prior=input.review;
  const measured=Object.values(parameters).filter(p=>p.status==='measured').length,photoEstimated=Object.values(parameters).filter(p=>p.status==='photo-estimated').length;
  const stale=!!(prior&&typeof prior==='object'&&(prior.previousReviewStale===true||(typeof prior.parameterSnapshot==='string'&&prior.parameterSnapshot!==snapshot)||(typeof prior.geometryFingerprint==='string'&&prior.geometryFingerprint!==geometryFingerprint)||(typeof prior.evidenceSnapshot==='string'&&prior.evidenceSnapshot!==evidenceSnapshot)));
  const review={status:'survey-review-draft',constructionReady:false,engineeringApproved:false,geometryFingerprint,parameterSnapshot:snapshot,evidenceSnapshot,previousReviewStale:stale,
    counts:{total:Object.keys(parameters).length,measured,photoEstimated,assumed:Object.keys(parameters).length-measured-photoEstimated},
    unresolvedParameters:Object.entries(parameters).filter(([,p])=>p.status!=='measured').map(([k])=>k),
    unverifiedEvidence:evidence.filter(e=>!e.locationVerified).map(e=>e.id),
    requiredMeasurements:['现场总高差及中平台标高','两跑完整踢面数、连续踏高/踏深、梯段净宽','平台进深、转角、中央墙和周边净空','栏杆高、杆件截面/净距、扶手高及连接位置','可见底面及平台厚度；隐蔽连接另行核查'],
    excludedScope:['未执行SfM/MVS摄影测量或像素级相机配准','未恢复配筋、锚栓、焊缝、隐蔽支承或材料强度','未执行结构承载、疏散、消防、无障碍或法定规范验算'],
    notice:'照片约束参数化测绘复核稿；全部未核实尺寸均需现场复测。不得直接施工。'};
  return {format:PHOTO_STAIR_FORMAT,version:1,id:id(input.id,'项目ID'),name:cleanText(input.name,'项目名',180),units:'mm',topology:'half-turn',parameters,evidence,review};
}
export function photoStairReview(input){return normalizePhotoStairProject(input).review;}
const values=p=>Object.fromEntries(Object.entries(p.parameters).map(([k,v])=>[k,v.value]));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function orient(vertices,faces){const volume6=faces.reduce((s,f)=>s+dot(vertices[f[0]],cross(vertices[f[1]],vertices[f[2]])),0);if(volume6<0)return faces.map(([a,b,c])=>[a,c,b]);return faces;}
function extrusion(profile,vector){
  const n=profile.length,vertices=[...profile.map(p=>p.map(num)),...profile.map(p=>p.map((x,i)=>num(x+vector[i])))];
  const normal=cross(sub(profile[1],profile[0]),sub(profile[2],profile[1]));let axis=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  // Stair rings can start with collinear triples; choose the first usable plane normal.
  if(Math.hypot(...normal)<EPS){for(let i=2;i<n;i++){const q=cross(sub(profile[1],profile[0]),sub(profile[i],profile[0]));if(Math.hypot(...q)>EPS){axis=q.map(Math.abs).indexOf(Math.max(...q.map(Math.abs)));break;}}}
  const axes=[0,1,2].filter(i=>i!==axis),flat=profile.flatMap(p=>axes.map(i=>p[i])),tris=earcut(flat),faces=[];
  for(let i=0;i<tris.length;i+=3){let f=tris.slice(i,i+3);if(dot(cross(sub(profile[f[1]],profile[f[0]]),sub(profile[f[2]],profile[f[0]])),vector)<0)f=[f[0],f[2],f[1]];faces.push([f[0]+n,f[1]+n,f[2]+n],[f[2],f[1],f[0]]);}
  // Order side faces consistently with the cap normal. Ring order may differ from earcut.
  let ringNormal=[0,0,0];for(let i=0;i<n;i++){const c=cross(profile[i],profile[(i+1)%n]);ringNormal=ringNormal.map((v,j)=>v+c[j]);}
  const forward=dot(ringNormal,vector)>0;
  for(let i=0;i<n;i++){const j=(i+1)%n;const pair=forward?[[i,j,j+n],[i,j+n,i+n]]:[[j,i,i+n],[j,i+n,j+n]];faces.push(...pair);}
  return {vertices,faces:orient(vertices,faces),solid:{type:'extrusion',profile:profile.map(p=>p.map(num)),vector:vector.map(num)}};
}
function box(x,y,z,w,d,h){return extrusion([[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]],[0,0,h]);}
/** Boundary of the union of coplanar, axis-aligned rectangles. Used only for
 * shared guard posts: two perpendicular flat bars become one concave solid,
 * retaining their visible footprint without coincident internal surfaces. */
function unionRectangleRing(rects){
  const xs=[...new Set(rects.flatMap(r=>[r.min[0],r.max[0]]))].sort((a,b)=>a-b),ys=[...new Set(rects.flatMap(r=>[r.min[1],r.max[1]]))].sort((a,b)=>a-b),edges=new Map(),key=p=>p.join(',');
  const add=(a,b)=>{const forward=key(a)+'|'+key(b),reverse=key(b)+'|'+key(a);if(edges.has(reverse))edges.delete(reverse);else edges.set(forward,{a,b});};
  for(let i=0;i<xs.length-1;i++)for(let j=0;j<ys.length-1;j++){const x=(xs[i]+xs[i+1])/2,y=(ys[j]+ys[j+1])/2;if(!rects.some(r=>x>r.min[0]-EPS&&x<r.max[0]+EPS&&y>r.min[1]-EPS&&y<r.max[1]+EPS))continue;const ring=[[xs[i],ys[j]],[xs[i+1],ys[j]],[xs[i+1],ys[j+1]],[xs[i],ys[j+1]]];for(let k=0;k<4;k++)add(ring[k],ring[(k+1)%4]);}
  const next=new Map([...edges.values()].map(e=>[key(e.a),e.b])),start=edges.values().next().value?.a;if(!start)throw new RangeError('栏杆共用截面为空');const ring=[start];let point=next.get(key(start));while(point&&key(point)!==key(start)&&ring.length<=edges.size){ring.push(point);point=next.get(key(point));}if(!point||ring.length!==edges.size)throw new RangeError('栏杆共用截面不是单个闭合边界');
  return ring.filter((p,i)=>{const a=ring[(i+ring.length-1)%ring.length],b=ring[(i+1)%ring.length];return Math.abs((p[0]-a[0])*(b[1]-p[1])-(p[1]-a[1])*(b[0]-p[0]))>EPS;});
}
function consolidateSharedPosts(objects){
  const groups=new Map(),remove=new Set();let mergedPosts=0,absorbedBars=0;
  for(const o of objects.filter(o=>o.kind==='guard-bar')){const b={min:[0,1,2].map(i=>Math.min(...o.vertices.map(v=>v[i]))),max:[0,1,2].map(i=>Math.max(...o.vertices.map(v=>v[i])))},key=[0,1].map(i=>num((b.min[i]+b.max[i])/2)).join(':');if(!groups.has(key))groups.set(key,[]);groups.get(key).push({o,b});}
  for(const group of groups.values())if(group.length>1){const sameFootprint=group.every(g=>[0,1].every(i=>Math.abs(g.b.min[i]-group[0].b.min[i])<1e-5&&Math.abs(g.b.max[i]-group[0].b.max[i])<1e-5)),sameHeights=group.every(g=>Math.abs(g.b.min[2]-group[0].b.min[2])<1e-5&&Math.abs(g.b.max[2]-group[0].b.max[2])<1e-5);if(!sameFootprint&&!sameHeights)throw new RangeError('栏杆共用端杆需要分层截面合并，超出本工具构造范围');const intervals=group.map(g=>[g.b.min[2],g.b.max[2]]).sort((a,b)=>a[0]-b[0]);let top=intervals[0][1];for(const [lo,hi] of intervals.slice(1)){if(lo>top+1e-5)throw new RangeError('栏杆端杆高度存在空隙，不能合并为连续杆件');top=Math.max(top,hi);}const bottom=intervals[0][0],ring=unionRectangleRing(group.map(g=>g.b)),first=group[0].o;Object.assign(first,extrusion(ring.map(p=>[...p,bottom]),[0,0,top-bottom]));first.name='栏杆共用端杆（相邻段几何并集）';first.mergedFrom=group.map(g=>g.o.id);for(const g of group.slice(1))remove.add(g.o.id);mergedPosts++;absorbedBars+=group.length-1;}
  // Adjacent handrail runs can also refer to the very same bracket at their
  // common endpoint; retain one semantic object rather than double-count it.
  const brackets=new Map();let absorbedBrackets=0;for(const o of objects.filter(o=>o.kind==='bracket-reference')){const key=o.vertices.map(v=>v.map(num).join(',')).sort().join('|');if(brackets.has(key)){const first=brackets.get(key);first.mergedFrom??=[first.id];first.mergedFrom.push(o.id);remove.add(o.id);absorbedBrackets++;}else brackets.set(key,o);}
  for(let i=objects.length-1;i>=0;i--)if(remove.has(objects[i].id))objects.splice(i,1);
  return {mergedPosts,absorbedBars,absorbedBrackets};
}
function beam(a,b,width,thickness){const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);if(l<EPS)throw new RangeError('扶手水平投影不得为零');const u=[-dy/l*width/2,dx/l*width/2,0],v=[0,0,thickness/2],profile=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([s,t])=>a.map((x,i)=>x+s*u[i]+t*v[i]));return extrusion(profile,sub(b,a));}
function flightRing(n,t,h,z,waist,stone){const r=[[0,z+h-stone]];for(let i=1;i<n-1;i++){r.push([i*t,z+i*h-stone],[i*t,z+(i+1)*h-stone]);}r.push([(n-1)*t,z+(n-1)*h-stone],[(n-1)*t,z+(n-1)*h-waist],[0,z-waist]);return r;}

export function buildPhotoStairModel(input){
  const p=normalizePhotoStairProject(input),v=values(p),h=v.totalRise/(v.riserCount1+v.riserCount2),mid=v.riserCount1*h,L1=(v.riserCount1-1)*v.treadDepth,L2=(v.riserCount2-1)*v.treadDepth,W=2*v.flightWidth+v.centralWallThickness,x2=v.flightWidth+v.centralWallThickness,upperY=L1-L2,objects=[];
  const add=(id,name,kind,geometry,color='#b6b3a9',parameterKeys=[])=>{objects.push({id,name,kind,...geometry,color,assumed:kind.endsWith('-reference')||Object.values(p.parameters).some(q=>q.status!=='measured'),parameterKeys,evidenceIds:['P01','P02','P03','P04','P05','P06'].filter(e=>p.evidence.some(x=>x.id===e))});};
  function flight(index,x,y,direction,n,z){
    const ring=flightRing(n,v.treadDepth,h,z,v.waistThickness,v.stoneThickness).map(([u,w])=>[x,y+direction*u,w]);
    add('flight-'+index,'第'+index+'跑梯板（斜底参考构造）','flight',extrusion(ring,[v.flightWidth,0,0]),'#b4b0a5',['totalRise','riserCount'+index,'treadDepth','flightWidth','waistThickness']);
    const object=objects.at(-1);object.faceColors=object.faces.map(f=>{const pts=f.map(i=>object.vertices[i]),normal=cross(sub(pts[1],pts[0]),sub(pts[2],pts[0])),localY=direction*(pts.reduce((s,a)=>s+a[1],0)/3-y);return Math.abs(normal[0])<EPS&&Math.abs(normal[2])<EPS&&Math.abs(normal[1])>EPS&&localY>EPS&&localY<(n-1)*v.treadDepth-EPS?'#d1cec4':object.color;});
    object.surfaceFinishNote='中间踢面使用石材表面分色，不据此推断隐蔽粘结层；末级踢面由平台前缘构成。';
    for(let i=0;i<n-1;i++){const yy=y+direction*i*v.treadDepth,ymin=Math.min(yy,yy+direction*v.treadDepth);add('flight-'+index+'-tread-'+(i+1),'第'+index+'跑踏面'+(i+1),'stone-tread',box(x,ymin,z+(i+1)*h-v.stoneThickness,v.flightWidth,v.treadDepth,v.stoneThickness),'#d1cec4',['totalRise','treadDepth','flightWidth','stoneThickness']);}
  }
  flight(1,0,0,1,v.riserCount1,0);flight(2,x2,L1,-1,v.riserCount2,mid);
  function landing(id,x,y,z,w,d){add(id,'中间/楼层平台参考体','landing',box(x,y,z-v.landingThickness,w,d,v.landingThickness-v.stoneThickness),'#b4b0a5',['landingThickness','landingDepth']);add(id+'-stone','平台石材面层','stone-landing',box(x,y,z-v.stoneThickness,w,d,v.stoneThickness),'#d1cec4',['stoneThickness','landingDepth']);}
  landing('landing-middle',0,L1,mid,W,v.landingDepth);landing('landing-lower',0,-v.landingDepth,0,v.flightWidth,v.landingDepth);landing('landing-upper',x2,upperY-v.landingDepth,v.totalRise,v.flightWidth,v.landingDepth);
  add('central-wall','中央高墙（范围及厚度推定）','wall',box(v.flightWidth,Math.min(0,upperY),0,v.centralWallThickness,L1-Math.min(0,upperY),v.wallHeight),'#c0bba9',['centralWallThickness','wallHeight','treadDepth']);
  // One reference support occupies the wall line under the landing. Its dimensions
  // are explicitly tied to authored wall/landing parameters, not hidden reinforcement.
  add('landing-support-reference','平台下可见竖向支承的推定占位','support-reference',box(v.flightWidth,L1,0,v.centralWallThickness,v.centralWallThickness,mid-v.landingThickness),'#b4b0a5',['centralWallThickness','landingThickness','totalRise']);
  const guardPaths=[
    ['flight-1',[0,0,h],[0,L1,mid]],
    ['middle-side-1',[0,L1,mid],[0,L1+v.landingDepth,mid]],
    ['middle-front',[0,L1+v.landingDepth,mid],[W,L1+v.landingDepth,mid]],
    ['middle-side-2',[W,L1+v.landingDepth,mid],[W,L1,mid]],
    ['flight-2',[W,L1,mid+h],[W,upperY,v.totalRise]],
    ['upper-side',[W,upperY,v.totalRise],[W,upperY-v.landingDepth,v.totalRise]],
  ];
  // End transitions keep the upper rail continuous at the nosing/landing junctions.
  const transition=[['second-start',[W,L1,mid+v.guardHeight],[W,L1,mid+h+v.guardHeight]]];
  for(const [tag,a,b] of guardPaths){
    const along=Math.hypot(b[0]-a[0],b[1]-a[1]),count=Math.ceil(along/v.barSpacing),actual=along/count;
    add('guard-'+tag+'-top','栏杆顶扁条 '+tag,'guard-top',beam(a.map((x,i)=>x+(i===2?v.guardHeight:0)),b.map((x,i)=>x+(i===2?v.guardHeight:0)),v.railTopWidth,v.railThickness),'#383c3b',['guardHeight','railTopWidth','railThickness']);
    // A bottom rail is visible as a continuous sloping strip in the photos.
    add('guard-'+tag+'-base','栏杆下沿 '+tag,'guard-base',beam(a.map((x,i)=>x+(i===2?30:0)),b.map((x,i)=>x+(i===2?30:0)),v.barDepth,v.railThickness),'#434746',['barDepth','railThickness']);
    for(let i=0;i<=count;i++){const f=i/count,q=a.map((x,j)=>x+(b[j]-x)*f),dx=b[0]-a[0],dy=b[1]-a[1],w=Math.abs(dx)>Math.abs(dy)?v.barThickness:v.barDepth,d=Math.abs(dx)>Math.abs(dy)?v.barDepth:v.barThickness;
      add('guard-'+tag+'-bar-'+i,'栏杆竖杆 '+tag+' '+i,'guard-bar',box(q[0]-w/2,q[1]-d/2,q[2]+30,w,d,v.guardHeight-30),'#414544',['guardHeight','barThickness','barDepth','barSpacing']);}
    const offset=tag==='middle-front'?[-0,-75,0]:tag.includes('2')||tag==='upper-side'?[-75,0,0]:[75,0,0];
    const aa=a.map((x,i)=>x+offset[i]+(i===2?v.handrailHeight:0)),bb=b.map((x,i)=>x+offset[i]+(i===2?v.handrailHeight:0));
    if(tag==='middle-side-1')bb[1]-=75;
    if(tag==='middle-front'){aa[0]+=75;bb[0]-=75;}
    if(tag==='middle-side-2')aa[1]-=75;
    add('handrail-'+tag,'内侧较低独立扶手 '+tag,'handrail',beam(aa,bb,v.railTopWidth,v.railThickness),'#444846',['handrailHeight','railTopWidth','railThickness']);
    for(let i=0;i<=Math.ceil(along/1200);i++){const f=i/Math.ceil(along/1200),q=a.map((x,j)=>x+(b[j]-x)*f+(j===2?v.handrailHeight:0)),end=q.map((x,j)=>x+offset[j]);add('handrail-'+tag+'-bracket-'+i,'扶手连接位置占位','bracket-reference',beam(q,end,v.railThickness,v.railThickness),'#555956',['railThickness','handrailHeight']);}
    void actual;
  }
  for(const [tag,a,b] of transition){const x=a[0]===0?75:W-75,z=a[2]-v.guardHeight+v.handrailHeight;add('handrail-transition-'+tag,'独立扶手起步连接推定','handrail',box(x-v.railTopWidth/2,a[1]-v.railThickness/2,z,v.railTopWidth,v.railThickness,b[2]-a[2]),'#444846',['handrailHeight','totalRise']);}
  // Wall-side handrails run along both flights, with a wrap at the central wall end.
  for(const [tag,a,b] of [['wall-1',[v.flightWidth-75,0,h],[v.flightWidth-75,L1,mid]],['wall-2',[x2+75,L1,mid+h],[x2+75,upperY,v.totalRise]]])add('handrail-'+tag,'中央墙侧扶手 '+tag,'wall-handrail',beam(a.map((x,i)=>x+(i===2?v.handrailHeight:0)),b.map((x,i)=>x+(i===2?v.handrailHeight:0)),v.railTopWidth,v.railThickness),'#4a4d49',['handrailHeight','railTopWidth']);
  add('handrail-wall-wrap','中平台中央墙端绕行扶手（推定）','wall-handrail',beam([v.flightWidth-75,L1+75,mid+v.handrailHeight],[x2+75,L1+75,mid+v.handrailHeight],v.railTopWidth,v.railThickness),'#4a4d49',['handrailHeight','centralWallThickness']);
  add('handrail-wall-corner-1','墙端扶手水平回转连接','wall-handrail',beam([v.flightWidth-75,L1,mid+v.handrailHeight],[v.flightWidth-75,L1+75,mid+v.handrailHeight],v.railTopWidth,v.railThickness),'#4a4d49',['handrailHeight']);
  add('handrail-wall-corner-2','墙端扶手水平回转连接','wall-handrail',beam([x2+75,L1+75,mid+v.handrailHeight],[x2+75,L1,mid+v.handrailHeight],v.railTopWidth,v.railThickness),'#4a4d49',['handrailHeight']);
  add('handrail-wall-rise','墙侧扶手起步连接推定','wall-handrail',box(x2+75-v.railTopWidth/2,L1-v.railThickness/2,mid+v.handrailHeight,v.railTopWidth,v.railThickness,h),'#4a4d49',['handrailHeight','totalRise']);
  const sharedPosts=consolidateSharedPosts(objects);
  if(objects.length>2500)throw new RangeError('栏杆和踏步对象超出2500个上限');
  const all=objects.flatMap(o=>o.vertices),bounds={min:[0,1,2].map(i=>Math.min(...all.map(p=>p[i]))),max:[0,1,2].map(i=>Math.max(...all.map(p=>p[i])))};
  return {format:'tensorarchitect-photo-stair-model',version:1,units:'mm',coordinateSystem:'right-handed-z-up',name:p.name,objects,parameters:structuredClone(p.parameters),evidence:structuredClone(p.evidence),review:p.review,bounds,
    metrics:{totalRise:v.totalRise,midElevation:mid,riserHeight:h,riserCount1:v.riserCount1,riserCount2:v.riserCount2,treadCount1:v.riserCount1-1,treadCount2:v.riserCount2-1,run1:L1,run2:L2,upperStartY:upperY,overallWidth:W,flightWidth:v.flightWidth,landingDepth:v.landingDepth,barClearGapMaximum:v.barSpacing-v.barThickness,geometryFingerprint:p.review.geometryFingerprint,objects:objects.length,triangles:objects.reduce((n,o)=>n+o.faces.length,0),sharedPosts},
    constructionReady:false,engineeringApproved:false};
}

/** Same parameter/geometry basis for vector drawings and mesh delivery. Views are
 * survey projections with explicit assumptions, not certified construction sheets. */
export function photoStairDrawing(input,view='plan'){
  if(!PHOTO_STAIR_VIEWS.includes(view))throw new TypeError('未知楼梯视图');const p=normalizePhotoStairProject(input),v=values(p),m=buildPhotoStairModel(p),q=m.metrics,lines=[],texts=[],dimensions=[];
  const line=(a,b,layer='GEOMETRY')=>lines.push({a:a.map(num),b:b.map(num),layer});
  const poly=(r,layer='GEOMETRY',closed=true)=>{for(let i=0;i<r.length-(closed?0:1);i++)line(r[i],r[(i+1)%r.length],layer);};
  const rect=(x,y,w,h,layer)=>poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],layer);
  const label=(at,text,layer='NOTES')=>texts.push({at:at.map(num),text,layer});
  const dim=(a,b,text,offset=300)=>dimensions.push({a,b,text,offset});
  const status=k=>p.parameters[k].status==='measured'?'[实测]':p.parameters[k].status==='photo-estimated'?'[照片估读]':'[推定]';
  const fmt=(n,k)=>num(n)+' '+status(k);
  if(view==='plan'){
    rect(0,0,v.flightWidth,q.run1);rect(v.flightWidth+v.centralWallThickness,q.upperStartY,v.flightWidth,q.run2);rect(0,q.run1,q.overallWidth,v.landingDepth);
    rect(0,-v.landingDepth,v.flightWidth,v.landingDepth,'ENVIRONMENT');rect(v.flightWidth+v.centralWallThickness,q.upperStartY-v.landingDepth,v.flightWidth,v.landingDepth,'ENVIRONMENT');
    rect(v.flightWidth,Math.min(0,q.upperStartY),v.centralWallThickness,q.run1-Math.min(0,q.upperStartY),'WALL');
    for(let i=0;i<v.riserCount1;i++)line([0,i*v.treadDepth],[v.flightWidth,i*v.treadDepth],'TREAD');
    for(let i=0;i<v.riserCount2;i++){const y=q.run1-i*v.treadDepth;line([v.flightWidth+v.centralWallThickness,y],[q.overallWidth,y],'TREAD');}
    // Project the actual railing centre lines, including the authored upper-floor
    // extension. Unequal flights have different start Y values; a shared minimum
    // would invent a left-side lower-floor guard and omit the upper extension.
    for(const o of m.objects.filter(o=>o.kind==='guard-top')){const s=o.solid,a=[0,1,2].map(j=>s.profile.reduce((sum,p)=>sum+p[j],0)/s.profile.length),b=a.map((x,j)=>x+s.vector[j]);line(a.slice(0,2),b.slice(0,2),'RAILING');}
    label([v.flightWidth*.5,q.run1*.5],'第一跑 ↑ '+v.riserCount1+'R');label([q.overallWidth-v.flightWidth*.5,q.run1*.5],'第二跑 ↓ '+v.riserCount2+'R');label([q.overallWidth/2,q.run1+v.landingDepth/2],'中平台 +'+num(q.midElevation)+' [推导]');
    dim([0,0],[q.overallWidth,0],num(q.overallWidth)+' [由参数推导]',-500);dim([0,0],[v.flightWidth,0],fmt(v.flightWidth,'flightWidth'),-240);dim([q.overallWidth,0],[q.overallWidth,q.run1],num(q.run1)+' [由踏深/级数推导]',500);dim([q.overallWidth,q.run1],[q.overallWidth,q.run1+v.landingDepth],fmt(v.landingDepth,'landingDepth'),500);
  }else if(view==='elevation'||view==='section'){
    const flight1=m.objects.find(o=>o.id==='flight-1'),flight2=m.objects.find(o=>o.id==='flight-2');poly(flight1.solid.profile.map(p=>[p[1],p[2]]),'CONCRETE');
    for(let i=1;i<v.riserCount1;i++)rect((i-1)*v.treadDepth,i*q.riserHeight-v.stoneThickness,v.treadDepth,v.stoneThickness,'STONE');
    rect(q.run1,q.midElevation-v.landingThickness,v.landingDepth,v.landingThickness,'CONCRETE');
    if(view==='elevation'){poly(flight2.solid.profile.map(p=>[p[1],p[2]]),'SECOND_FLIGHT');for(let i=1;i<v.riserCount2;i++)line([q.run1-(i-1)*v.treadDepth,q.midElevation+i*q.riserHeight],[q.run1-i*v.treadDepth,q.midElevation+i*q.riserHeight],'SECOND_FLIGHT');}
    line([-v.landingDepth,0],[q.run1+v.landingDepth,0],'DATUM');line([q.upperStartY-v.landingDepth,v.totalRise],[q.upperStartY,v.totalRise],'DATUM');
    if(view==='elevation')for(const o of m.objects.filter(o=>o.kind.startsWith('guard')&&o.id.includes('flight-1'))){const pts=o.vertices.map(p=>[p[1],p[2]]);if(o.kind==='guard-bar')rect(Math.min(...pts.map(a=>a[0])),Math.min(...pts.map(a=>a[1])),Math.max(...pts.map(a=>a[0]))-Math.min(...pts.map(a=>a[0])),Math.max(...pts.map(a=>a[1]))-Math.min(...pts.map(a=>a[1])),'RAILING');else line(pts[0],pts[4],'RAILING');}
    label([q.run1*.48,q.midElevation*.30],v.riserCount1+'R × '+num(q.riserHeight)+' / '+(v.riserCount1-1)+'T × '+v.treadDepth+' [参数推导]');
    label([q.run1+v.landingDepth/2,q.midElevation+180],'中平台 +'+num(q.midElevation));
    if(view==='section')label([q.run1*.55,-330],'阶梯面 / 连续斜底；厚度推定；未包含配筋及隐蔽节点');
    dim([0,0],[q.run1,0],num(q.run1)+' [推导]',-600);dim([q.run1+v.landingDepth,0],[q.run1+v.landingDepth,v.totalRise],fmt(v.totalRise,'totalRise'),500);
  }else if(view==='railing'){
    const length=Math.min(v.landingDepth,1800),count=Math.ceil(length/v.barSpacing),pitch=length/count;
    rect(0,v.guardHeight-v.railThickness/2,length,v.railThickness,'RAILING');rect(0,30-v.railThickness/2,length,v.railThickness,'RAILING');
    for(let i=0;i<=count;i++)rect(i*pitch-v.barThickness/2,30,v.barThickness,v.guardHeight-30,'RAILING');
    rect(0,v.handrailHeight-v.railThickness/2,length,v.railThickness,'HANDRAIL');
    dim([0,0],[0,v.guardHeight],fmt(v.guardHeight,'guardHeight'),-300);dim([length,0],[length,v.handrailHeight],fmt(v.handrailHeight,'handrailHeight'),300);dim([0,0],[pitch,0],num(pitch)+' 轴距 [由上限分配]',-180);
    label([length/2,-400],'竖杆 '+v.barThickness+' × '+v.barDepth+'；顶扁条 '+v.railTopWidth+' × '+v.railThickness+' [状态见参数表]');
    label([length/2,-520],'锚固、焊缝、基座与截面强度未设计；尺照部位归属待核实');
  }else{
    // Geometric wireframe projection, deliberately excluding the central high wall
    // from this review view so the two flights can be inspected.
    const proj=a=>[(a[0]-a[1])*.8660254,(a[0]+a[1])*.5+a[2]];
    for(const o of m.objects.filter(o=>o.kind!=='wall'&&o.kind!=='bracket-reference')){const edges=new Map();for(const f of o.faces){const normal=cross(sub(o.vertices[f[1]],o.vertices[f[0]]),sub(o.vertices[f[2]],o.vertices[f[0]])),length=Math.hypot(...normal),unit=normal.map(x=>x/length);for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3],key=[a,b].sort((x,y)=>x-y).join(':'),e=edges.get(key);if(e)e.normals.push(unit);else edges.set(key,{a,b,normals:[unit]});}}for(const e of edges.values())if(e.normals.length!==2||dot(e.normals[0],e.normals[1])<1-1e-7)line(proj(o.vertices[e.a]),proj(o.vertices[e.b]),o.kind.startsWith('guard')?'RAILING':'GEOMETRY');}
  }
  const points=[...lines.flatMap(l=>[l.a,l.b]),...texts.map(t=>t.at),...dimensions.flatMap(d=>[d.a,d.b])],bounds={min:[0,1].map(i=>Math.min(...points.map(p=>p[i]))),max:[0,1].map(i=>Math.max(...points.map(p=>p[i])))};
  return {view,title:{plan:'A-01 投影总平面',elevation:'A-02 楼梯侧向投影',section:'A-03 第一跑及平台剖面示意',railing:'A-04 栏杆立面及尺寸复核',isometric:'A-00 三维几何轴测'}[view],units:'mm',lines,texts,dimensions,bounds,review:p.review,parameters:p.parameters,modelFingerprint:p.review.geometryFingerprint};
}

export function exportPhotoStairSVG(input,view='plan'){
  const p=normalizePhotoStairProject(input),d=photoStairDrawing(p,view),pad=900,b={min:d.bounds.min.map(x=>x-pad),max:d.bounds.max.map(x=>x+pad)},w=b.max[0]-b.min[0],h=b.max[1]-b.min[1],scale=Math.min(1000/w,710/h),at=a=>[90+(a[0]-b.min[0])*scale,825-(a[1]-b.min[1])*scale];
  const line=(a,b,style='')=>`<line x1="${num(a[0])}" y1="${num(a[1])}" x2="${num(b[0])}" y2="${num(b[1])}" ${style}/>`;
  const pieces=d.lines.map(l=>line(at(l.a),at(l.b),`stroke="${l.layer==='RAILING'?'#45535c':'#263743'}" stroke-width="${l.layer==='SECOND_FLIGHT'?'.9':'1.3'}" ${l.layer==='SECOND_FLIGHT'?'stroke-dasharray="6 4"':''}`));
  for(const t of d.texts){const q=at(t.at);pieces.push(`<text x="${q[0]}" y="${q[1]}" text-anchor="middle" font-size="12" fill="#25435c">${xml(t.text)}</text>`);}
  for(const dim of d.dimensions){const a=at(dim.a),b=at(dim.b),horizontal=Math.abs(dim.a[1]-dim.b[1])<EPS,offset=dim.offset*scale,A=horizontal?[a[0],a[1]-offset]:[a[0]+offset,a[1]],B=horizontal?[b[0],b[1]-offset]:[b[0]+offset,b[1]];pieces.push(line(a,A,'stroke="#607a8c" stroke-width=".7"'),line(b,B,'stroke="#607a8c" stroke-width=".7"'),line(A,B,'stroke="#355a70" stroke-width="1"'));for(const q of [A,B])pieces.push(line([q[0]-4,q[1]+4],[q[0]+4,q[1]-4],'stroke="#355a70" stroke-width="1.5"'));const x=(A[0]+B[0])/2,y=(A[1]+B[1])/2;pieces.push(`<text x="${x}" y="${y-8}" text-anchor="middle" font-size="12" fill="#25435c" ${horizontal?'':`transform="rotate(-90 ${x} ${y})"`}>${xml(dim.text)}</text>`);}
  const params=Object.entries(PHOTO_STAIR_PARAMETER_DEFS).map(([key,def],i)=>`<text x="1145" y="${165+i*28}" font-size="13" fill="#253d4b">${xml(def.label)}: ${num(p.parameters[key].value)} ${def.unit==='count'?'级':'mm'} <tspan fill="${p.parameters[key].status==='measured'?'#176946':'#a85e19'}">${p.parameters[key].status==='measured'?'实测':p.parameters[key].status==='photo-estimated'?'照片估读':'推定'}</tspan></text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 1600 1131" role="img" aria-label="${xml(d.title)}"><rect width="1600" height="1131" fill="white"/><rect x="30" y="30" width="1540" height="1071" fill="none" stroke="#243b4a" stroke-width="2"/><text x="60" y="73" font-size="26" font-family="sans-serif" fill="#17354b">TensorArchitect | ${xml(d.title)}</text><text x="60" y="106" font-size="16" fill="#586b78">${xml(p.name)} · 单位 mm · 图示缩放，数值标注为准</text><g font-family="sans-serif">${pieces.join('')}</g><line x1="1110" y1="130" x2="1110" y2="905" stroke="#b8c6ce"/><text x="1145" y="136" font-size="17" fill="#17354b">同源参数与证据状态</text><g font-family="sans-serif">${params.join('')}</g><text x="1145" y="746" font-size="13" fill="#a85e19">推定参数不能作为现场测量。</text><text x="1145" y="776" font-size="13" fill="#a85e19">尺照P07/P08部位归属未核实。</text><text x="1145" y="806" font-size="13" fill="#586b78">${xml(p.review.geometryFingerprint)}</text><rect x="55" y="920" width="1490" height="102" fill="#fff5e7"/><text x="75" y="956" font-size="22" fill="#9d4e13">测绘复核稿 · 不得直接施工 / NOT FOR CONSTRUCTION</text><text x="75" y="989" font-size="16" fill="#694c36">照片约束参数化重建；未恢复隐蔽构造，未执行结构及法规审查。现场复测后需专业深化。</text><text x="60" y="1060" font-size="14" fill="#526977">${xml(d.title)} | mm | 参数版本 ${xml(p.review.geometryFingerprint)} | A3 | 摄影测量/相机配准未执行</text></svg>`;
}

export function exportPhotoStairOBJ(input){const m=buildPhotoStairModel(input),out=['# TensorArchitect photo stair survey reconstruction','# Units: mm; Z up; NOT FOR CONSTRUCTION','# '+m.review.geometryFingerprint];let offset=1;for(const o of m.objects){out.push('o '+o.id,'# '+o.name+'; color '+o.color);for(const v of o.vertices)out.push('v '+v.map(num).join(' '));for(const f of o.faces)out.push('f '+f.map(i=>i+offset).join(' '));offset+=o.vertices.length;}return out.join('\n')+'\n';}
export function exportPhotoStairDAE(input){const m=buildPhotoStairModel(input);const geometries=[],nodes=[],effects=[],materials=[];for(const o of m.objects){const rgba=[1,3,5].map(i=>parseInt(o.color.slice(i,i+2),16)/255),pos=o.vertices.flat().map(num).join(' ');geometries.push(`<geometry id="${o.id}-geo" name="${xml(o.name)}"><mesh><source id="${o.id}-pos"><float_array id="${o.id}-array" count="${o.vertices.length*3}">${pos}</float_array><technique_common><accessor source="#${o.id}-array" count="${o.vertices.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="${o.id}-verts"><input semantic="POSITION" source="#${o.id}-pos"/></vertices><triangles count="${o.faces.length}" material="${o.id}-mat"><input semantic="VERTEX" source="#${o.id}-verts" offset="0"/><p>${o.faces.flat().join(' ')}</p></triangles></mesh></geometry>`);effects.push(`<effect id="${o.id}-fx"><profile_COMMON><technique sid="common"><lambert><diffuse><color>${rgba.join(' ')} 1</color></diffuse></lambert></technique></profile_COMMON></effect>`);materials.push(`<material id="${o.id}-mat"><instance_effect url="#${o.id}-fx"/></material>`);nodes.push(`<node id="${o.id}" name="${xml(o.name)}"><instance_geometry url="#${o.id}-geo"><bind_material><technique_common><instance_material symbol="${o.id}-mat" target="#${o.id}-mat"/></technique_common></bind_material></instance_geometry></node>`);}return `<?xml version="1.0" encoding="utf-8"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><contributor><authoring_tool>TensorArchitect photo reconstruction</authoring_tool></contributor><created>2026-12-08T00:00:00Z</created><modified>2026-12-08T00:00:00Z</modified><unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset><library_effects>${effects.join('')}</library_effects><library_materials>${materials.join('')}</library_materials><library_geometries>${geometries.join('')}</library_geometries><library_visual_scenes><visual_scene id="SurveyDraft" name="NOT FOR CONSTRUCTION">${nodes.join('')}</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#SurveyDraft"/></scene></COLLADA>`;}

const dxfText=s=>String(s).replace(/[^\x20-\x7e]/g,c=>'\\U+'+c.charCodeAt(0).toString(16).padStart(4,'0')).replace(/[\r\n]/g,' ');
export function exportPhotoStairDXF(input){const p=normalizePhotoStairProject(input),drawings=['plan','elevation','section','railing'].map(view=>photoStairDrawing(p,view)),layers=[...new Set(['0','NOTES','DIMENSIONS',...drawings.flatMap(d=>d.lines.map(l=>d.view.toUpperCase()+'_'+l.layer))])],out=['0','SECTION','2','HEADER','9','$ACADVER','1','AC1015','9','$INSUNITS','70','4','9','$MEASUREMENT','70','1','0','ENDSEC','0','SECTION','2','TABLES','0','TABLE','2','LTYPE','5','10','70','1','0','LTYPE','2','CONTINUOUS','70','0','3','Solid line','72','65','73','0','40','0','0','ENDTAB','0','TABLE','2','LAYER','5','11','70',String(layers.length)];for(const layer of layers)out.push('0','LAYER','2',layer,'70','0','62',layer==='DIMENSIONS'?'4':'7','6','CONTINUOUS');out.push('0','ENDTAB','0','ENDSEC','0','SECTION','2','ENTITIES');const pair=(k,v)=>out.push(String(k),String(v));const text=(x,y,t,h=100)=>{pair(0,'TEXT');pair(8,'NOTES');pair(10,num(x));pair(20,num(y));pair(30,0);pair(40,h);pair(1,dxfText(t));};const line=(a,b,layer)=>{pair(0,'LINE');pair(8,layer);pair(10,num(a[0]));pair(20,num(a[1]));pair(30,0);pair(11,num(b[0]));pair(21,num(b[1]));pair(31,0);};let cursor=0;
  for(const d of drawings){const view=d.view,dx=cursor-d.bounds.min[0],transform=a=>[a[0]+dx,a[1]];for(const l of d.lines)line(transform(l.a),transform(l.b),view.toUpperCase()+'_'+l.layer);for(const t of d.texts)text(t.at[0]+dx,t.at[1],t.text,90);for(const dim of d.dimensions){const a=transform(dim.a),b=transform(dim.b),hor=Math.abs(a[1]-b[1])<EPS,A=hor?[a[0],a[1]+dim.offset]:[a[0]+dim.offset,a[1]],B=hor?[b[0],b[1]+dim.offset]:[b[0]+dim.offset,b[1]];line(a,A,'DIMENSIONS');line(b,B,'DIMENSIONS');line(A,B,'DIMENSIONS');text((A[0]+B[0])/2,(A[1]+B[1])/2+80,dim.text,90);}text(cursor,d.bounds.max[1]+1400,d.title,160);text(cursor,d.bounds.max[1]+1100,'SURVEY REVIEW DRAFT - NOT FOR CONSTRUCTION',130);text(cursor,d.bounds.max[1]+850,'Units mm. '+p.review.geometryFingerprint,100);text(cursor,d.bounds.min[1]-1000,'All unverified dimensions require site measurement. No structural or code approval.',90);cursor+=d.bounds.max[0]-d.bounds.min[0]+4200;}
  pair(0,'ENDSEC');pair(0,'EOF');return out.join('\n')+'\n';}
