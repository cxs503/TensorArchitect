/** Canonical building project. All lengths are metres; x/y are horizontal and z is up.
 * Rectangular, axis-aligned planning geometry is intentionally explicit. Statutory
 * area, fire safety, structure and MEP approvals are never inferred from this model.
 */
import {solveOrthogonalLayout} from './building-spatial-solver.js';
import {measureBuildingAreaQuality} from './building-area-policy.js';
import {deriveStairGeometry} from './building-stairs.js';
import {normalizeBimData} from './bim-schema.js';
import {deriveAuthoringObjects,authoringObjectRefs,authoringClearHeight} from './bim-authoring.js';
export {LayoutFeasibilityError} from './building-spatial-solver.js';
export const BUILDING_PROJECT_VERSION='0.6.0';
export const BUILDING_FORMAT='tensorarchitect-building';
export const SPACE_KINDS=['office','meeting','lobby','service','circulation','stair','lift','residential','storage','other'];
export const LAYOUT_STRATEGIES=['horizontal','vertical','perimeter'];
const EPS=1e-7,MAX_OBJECTS=2400,MAX_VERSIONS=20;
const clone=value=>structuredClone(value);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const round=value=>Math.round(value*1e10)/1e10;
const rectOverlap=(a,b)=>Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>EPS&&Math.min(a.y+a.depth,b.y+b.depth)-Math.max(a.y,b.y)>EPS;
const within=(r,w,d)=>r.x>=-EPS&&r.y>=-EPS&&r.x+r.width<=w+EPS&&r.y+r.depth<=d+EPS;
const listNames=['buildings','levels','spaces','walls','openings','program'];
const obj=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+' 必须是普通对象');return v;};
const keys=(v,allowed,label)=>{obj(v,label);for(const k of Object.keys(v))if(!allowed.includes(k))throw new TypeError(label+' 含未知字段 '+k);};
const num=(v,label,min=-1e5,max=1e5,integer=false)=>{if(typeof v!=='number'||!Number.isFinite(v))throw new TypeError(label+' 必须是有限数字');if(v<min||v>max||(integer&&!Number.isInteger(v)))throw new RangeError(label+' 超出允许范围 '+min+'–'+max);return Object.is(v,-0)?0:v;};
const str=(v,label,max=200,empty=false)=>{if(typeof v!=='string'||v.length>max||(!empty&&!v.trim()))throw new TypeError(label+' 必须是有效文本');return v.trim();};
const id=(v,label)=>{const s=str(v,label,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s))throw new TypeError(label+' 不是有效的稳定 ID');return s;};
const bool=(v,label)=>{if(typeof v!=='boolean')throw new TypeError(label+' 必须是布尔值');return v;};
const choice=(v,options,label)=>{if(!options.includes(v))throw new RangeError(label+' 不在支持范围');return v;};
const named=(v,label)=>({id:id(v.id,label+'.id'),name:str(v.name,label+'.name')});
const array=(v,label,max=MAX_OBJECTS)=>{if(!Array.isArray(v)||v.length>max)throw new RangeError(label+' 必须是有界数组，最多 '+max+' 项');return v;};
const color=(v,label)=>{if(typeof v!=='string'||!/^#[0-9a-fA-F]{6}$/.test(v))throw new TypeError(label+' 必须为 #RRGGBB');return v.toLowerCase();};
const timestamp=()=>new Date().toISOString();
const newId=prefix=>prefix+'-'+(globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));

function boundedJSON(value,label,depth=0,counter={n:0}){
  if(++counter.n>15000||depth>22)throw new RangeError(label+' 记录过大');
  if(value===null||typeof value==='boolean')return value;
  if(typeof value==='number')return num(value,label,-1e15,1e15);
  if(typeof value==='string')return str(value,label,30000,true);
  if(Array.isArray(value))return array(value,label,1000).map((v,i)=>boundedJSON(v,label+'.'+i,depth+1,counter));
  obj(value,label);const out={};for(const [k,v] of Object.entries(value)){
    if(/^(?:api[-_]?key|authorization|access[-_]?token|service[-_]?token|secret|password|token)$/i.test(k))throw new TypeError(label+' 不能保存凭据字段');
    if(['__proto__','constructor','prototype'].includes(k))throw new TypeError(label+' 不能包含原型字段');
    out[k]=boundedJSON(v,label+'.'+k,depth+1,counter);
  }return out;
}

/** Portable design intent only. Derived checks and catalogue data are never persisted as facts. */
export function normalizeDesignProfile(input){
  if(input==null)return null;
  keys(input,['typeId','inputs','mixedUses','axes','sourceCaseId'],'类型任务书');
  const primitives=(value,label)=>{obj(value,label);if(Object.keys(value).length>64)throw new RangeError(label+' 最多64项');const out={};for(const [k,v] of Object.entries(value)){id(k,label+'字段');if(/^(?:__proto__|constructor|prototype|api[-_]?key|authorization|access[-_]?token|service[-_]?token|secret|password|token)$/i.test(k))throw new TypeError(label+' 不能保存凭据或原型字段');out[k]=typeof v==='number'?num(v,label+'.'+k,-1e8,1e8):typeof v==='boolean'?v:str(v,label+'.'+k,1000,true);}return out;};
  const typeId=id(input.typeId,'建筑类型 ID'),inputs=primitives(input.inputs??{},'类型输入');
  const mixedUses=array(input.mixedUses??[],'混合用途',8).map((v,i)=>{keys(v,['typeId','share','inputs'],'混合用途 '+i);return {typeId:id(v.typeId,'用途类型 ID'),share:num(v.share,'用途分配比例',Number.MIN_VALUE,1),inputs:primitives(v.inputs??(v.typeId===typeId?inputs:{}),'用途输入')};});
  if(mixedUses.length&&(new Set(mixedUses.map(v=>v.typeId)).size!==mixedUses.length||!mixedUses.some(v=>v.typeId===typeId)||Math.abs(mixedUses.reduce((sum,v)=>sum+v.share,0)-1)>1e-6))throw new RangeError('混合用途须包含主类型、不重复且分配比例合计为1');
  const axes={};obj(input.axes??{},'谱系维度');if(Object.keys(input.axes??{}).length>12)throw new RangeError('谱系维度过多');for(const [k,v] of Object.entries(input.axes??{})){id(k,'谱系维度 ID');if(['__proto__','constructor','prototype'].includes(k))throw new TypeError('谱系维度 ID 无效');axes[k]=Array.isArray(v)?array(v,'维度选项',20).map(t=>id(t,'维度选项 ID')):id(v,'维度选项 ID');}
  return {typeId,inputs,mixedUses,axes,sourceCaseId:input.sourceCaseId==null?null:id(input.sourceCaseId,'案例 ID')};
}

/** Strict schema and reference validation. Design conflicts remain visible in analyzeBuildingProject. */
export function normalizeBuildingProject(input,{snapshot=false}={}){
  keys(input,['format','schemaVersion','units','id','name','revision','brief','designProfile','site',...listNames,'constraints','appearance','provenance','issues','versions','designRuns','bim'],'建筑项目');
  if(input.format!==BUILDING_FORMAT||![1,2].includes(input.schemaVersion)||input.units!=='m'||(input.schemaVersion===1&&input.bim!==undefined)||(input.schemaVersion===2&&input.bim==null))throw new RangeError('建筑项目格式须为 tensorarchitect-building、units=m；schemaVersion=1 不含 BIM，schemaVersion=2 必须包含 BIM');
  const p={format:BUILDING_FORMAT,schemaVersion:input.schemaVersion,units:'m',...named(input,'项目'),revision:num(input.revision,'项目版本',1,1e9,true)};
  const a=input.brief;keys(a,['use','intent','location'],'任务书');p.brief={use:str(a.use,'建筑用途',80),intent:str(a.intent,'设计意图',6000,true),location:str(a.location,'地点说明',500,true)};
  if(input.designProfile!=null)p.designProfile=normalizeDesignProfile(input.designProfile);
  const s=input.site;keys(s,['id','name','width','depth','northDegrees','setbacks'],'场地');keys(s.setbacks,['north','south','east','west'],'退界');
  p.site={...named(s,'场地'),width:num(s.width,'场地宽',2,10000),depth:num(s.depth,'场地深',2,10000),northDegrees:num(s.northDegrees,'真北方向',0,360),setbacks:{}};
  for(const side of ['north','south','east','west'])p.site.setbacks[side]=num(s.setbacks[side],side+'退界',0,1000);
  if(s.setbacks.west+s.setbacks.east>=s.width-EPS||s.setbacks.south+s.setbacks.north>=s.depth-EPS)throw new RangeError('退界后没有可用的场地范围');
  const ids=new Set([p.id,p.site.id]);if(ids.size!==2)throw new RangeError('项目和场地 ID 不得重复');
  const unique=(v,label)=>{if(ids.has(v))throw new RangeError(label+' ID '+v+' 重复');ids.add(v);};
  p.buildings=array(input.buildings,'建筑',20).map((b,i)=>{const l='建筑 '+i;keys(b,['id','name','x','y','width','depth','locked'],l);const r={...named(b,l),x:num(b.x,l+'.x',0,10000),y:num(b.y,l+'.y',0,10000),width:num(b.width,l+'.width',2,1000),depth:num(b.depth,l+'.depth',2,1000),locked:bool(b.locked,l+'.locked')};unique(r.id,l);if(!within(r,s.width,s.depth))throw new RangeError(r.id+' 超出场地边界');return r;});
  if(!p.buildings.length)throw new RangeError('项目至少需要一栋建筑');
  const bm=new Map(p.buildings.map(b=>[b.id,b]));
  p.levels=array(input.levels,'楼层',100).map((l,i)=>{keys(l,['id','buildingId','name','elevation','height','slabThickness','locked'],'楼层 '+i);const r={...named(l,'楼层 '+i),buildingId:id(l.buildingId,'所属建筑'),elevation:num(l.elevation,'楼面标高',-100,500),height:num(l.height,'层高',2,20),slabThickness:num(l.slabThickness,'楼板厚度',.05,1.5),locked:bool(l.locked,'楼层锁定')};unique(r.id,'楼层');if(!bm.has(r.buildingId))throw new RangeError(r.id+' 引用了不存在的建筑');if(r.slabThickness>=r.height-.5)throw new RangeError(r.id+' 楼板厚度与层高不符');return r;});
  if(!p.levels.length)throw new RangeError('项目至少需要一层');
  const lm=new Map(p.levels.map(l=>[l.id,l]));
  p.program=array(input.program,'空间需求',100).map((v,i)=>{keys(v,['id','name','kind','count','targetArea','minArea'],'空间需求 '+i);const r={...named(v,'空间需求 '+i),kind:choice(v.kind,SPACE_KINDS,'空间用途'),count:num(v.count,'需求数量',0,200,true),targetArea:num(v.targetArea,'目标净面积',1,5000),minArea:num(v.minArea,'最低净面积',.5,5000)};unique(r.id,'空间需求');if(r.minArea>r.targetArea)throw new RangeError(r.id+' 最低净面积不能超过目标面积');return r;});
  const pm=new Map(p.program.map(v=>[v.id,v]));
  p.spaces=array(input.spaces,'空间',500).map((v,i)=>{keys(v,['id','levelId','programId','name','kind','x','y','width','depth','locked'],'空间 '+i);const r={...named(v,'空间 '+i),levelId:id(v.levelId,'空间楼层'),programId:v.programId===null?null:id(v.programId,'空间需求 ID'),kind:choice(v.kind,SPACE_KINDS,'空间用途'),x:num(v.x,'空间 x',0,1000),y:num(v.y,'空间 y',0,1000),width:num(v.width,'空间净宽',.2,1000),depth:num(v.depth,'空间净深',.2,1000),locked:bool(v.locked,'空间锁定')};unique(r.id,'空间');const level=lm.get(r.levelId);if(!level)throw new RangeError(r.id+' 引用了不存在的楼层');if(r.programId!==null&&!pm.has(r.programId))throw new RangeError(r.id+' 引用了不存在的空间需求');const building=bm.get(level.buildingId);if(!within(r,building.width,building.depth))throw new RangeError(r.id+' 超出建筑平面边界');return r;});
  p.walls=array(input.walls,'墙',1200).map((v,i)=>{keys(v,['id','levelId','name','x1','y1','x2','y2','thickness','height','heightMode','kind','locked'],'墙 '+i);const r={...named(v,'墙 '+i),levelId:id(v.levelId,'墙所属楼层'),x1:num(v.x1,'墙 x1',0,1000),y1:num(v.y1,'墙 y1',0,1000),x2:num(v.x2,'墙 x2',0,1000),y2:num(v.y2,'墙 y2',0,1000),thickness:num(v.thickness,'墙厚',.05,1.5),height:v.heightMode==='level'?authoringClearHeight({...p,bim:input.bim},v.levelId):num(v.height,'墙高',.2,20),...(v.heightMode===undefined?{}:{heightMode:choice(v.heightMode,['level','fixed'],'墙高模式')}),kind:choice(v.kind,['external','internal'],'墙类型'),locked:bool(v.locked,'墙锁定')};unique(r.id,'墙');const level=lm.get(r.levelId);if(!level)throw new RangeError(r.id+' 引用了不存在的楼层');const b=bm.get(level.buildingId);const dx=Math.abs(r.x2-r.x1),dy=Math.abs(r.y2-r.y1);if((dx<EPS)===(dy<EPS))throw new RangeError(r.id+' 必须是非零轴对齐墙段');if(wallLength(r)<.05)throw new RangeError(r.id+' 墙段过短');if(!within(wallBounds(r),b.width,b.depth))throw new RangeError(r.id+' 墙厚范围超出建筑边界');if(r.height>(r.heightMode==='level'?authoringClearHeight({...p,bim:input.bim},r.levelId):level.height-level.slabThickness)+EPS)throw new RangeError(r.id+' 墙顶超出楼板底面');return r;});
  const wm=new Map(p.walls.map(w=>[w.id,w]));
  p.openings=array(input.openings,'门窗',1200).map((v,i)=>{keys(v,['id','wallId','name','kind','offset','width','height','sill','locked'],'门窗 '+i);const r={...named(v,'门窗 '+i),wallId:id(v.wallId,'宿主墙'),kind:choice(v.kind,['door','window'],'门窗类型'),offset:num(v.offset,'门窗距墙起点',0,1000),width:num(v.width,'洞口宽',.2,20),height:num(v.height,'洞口高',.2,20),sill:num(v.sill,'洞口底标高',0,20),locked:bool(v.locked,'门窗锁定')};unique(r.id,'门窗');const w=wm.get(r.wallId);if(!w)throw new RangeError(r.id+' 引用了不存在的宿主墙');if(r.offset+r.width>wallLength(w)+EPS||r.sill+r.height>w.height+EPS)throw new RangeError(r.id+' 洞口超出宿主墙边界');if(r.kind==='door'&&r.sill>EPS)throw new RangeError(r.id+' 门洞底应与楼面齐平');return r;});
  if(p.spaces.length+p.walls.length+p.openings.length>MAX_OBJECTS)throw new RangeError('项目构件总数超过当前有界编辑范围');
  const c=input.constraints;keys(c,['maxHeight','maxFloorAreaRatio','maxCoverage','minCorridorWidth'],'项目阈值');p.constraints={maxHeight:num(c.maxHeight,'高度上限',2,500),maxFloorAreaRatio:num(c.maxFloorAreaRatio,'容积率上限',.01,50),maxCoverage:num(c.maxCoverage,'覆盖率上限',.01,1),minCorridorWidth:num(c.minCorridorWidth,'走道净宽目标',.5,10)};
  keys(input.appearance,['wall','roof','glazing','accent'],'外观');p.appearance=Object.fromEntries(['wall','roof','glazing','accent'].map(k=>[k,color(input.appearance[k],k)]));
  const pr=input.provenance;keys(pr,['kind','reference','note','geometryReviewed'],'输入来源');p.provenance={kind:str(pr.kind,'来源类型',80),reference:str(pr.reference,'来源',1000,true),note:str(pr.note,'备注',3000,true),geometryReviewed:bool(pr.geometryReviewed,'几何复核')};
  p.issues=array(input.issues??[],'协同问题',300).map((v,i)=>{keys(v,['id','title','discipline','status','note','objectIds'],'协同问题 '+i);return {id:id(v.id,'问题 ID'),title:str(v.title,'问题标题',240),discipline:str(v.discipline,'问题专业',60),status:choice(v.status,['open','resolved','accepted'],'问题状态'),note:str(v.note,'问题记录',3000,true),objectIds:array(v.objectIds,'问题关联对象',100).map(x=>id(x,'关联对象 ID'))};});
  if(new Set(p.issues.map(v=>v.id)).size!==p.issues.length)throw new RangeError('协同问题 ID 重复');
  p.designRuns=array(input.designRuns??[],'设计记录',30).map((v,i)=>boundedJSON(obj(v,'设计记录'),'设计记录 '+i));
  if(input.schemaVersion===2)p.bim=normalizeBimData(input.bim,p);
  p.versions=array(input.versions??[],'项目版本',MAX_VERSIONS).map(v=>{if(snapshot)throw new RangeError('版本快照中不能嵌套版本');keys(v,['id','name','createdAt','sourceRevision','snapshot'],'保存版本');return {id:id(v.id,'版本 ID'),name:str(v.name,'版本名称',120),createdAt:str(v.createdAt,'保存时间',40),sourceRevision:num(v.sourceRevision,'源版本',1,1e9,true),snapshot:normalizeBuildingProject(v.snapshot,{snapshot:true})};});
  if(new Set(p.versions.map(v=>v.id)).size!==p.versions.length)throw new RangeError('保存版本 ID 重复');
  return p;
}

export function validateBuildingProject(input,options){return normalizeBuildingProject(input,options);}
export function wallLength(w){return Math.hypot(w.x2-w.x1,w.y2-w.y1);}
/** Butt-ended wall extents: adjoining wall junction overlap is allowed; clear spaces cannot overlap them. */
export function wallBounds(w){return Math.abs(w.x2-w.x1)>EPS?{x:Math.min(w.x1,w.x2),y:w.y1-w.thickness/2,width:Math.abs(w.x2-w.x1),depth:w.thickness}:{x:w.x1-w.thickness/2,y:Math.min(w.y1,w.y2),width:w.thickness,depth:Math.abs(w.y2-w.y1)};}
export function openingSegment(w,o){const n=wallLength(w),dx=(w.x2-w.x1)/n,dy=(w.y2-w.y1)/n;return {x1:w.x1+dx*o.offset,y1:w.y1+dy*o.offset,x2:w.x1+dx*(o.offset+o.width),y2:w.y1+dy*(o.offset+o.width)};}

/** Deterministic identity for stale-response protection; not a security signature. */
export function buildingProjectKey(input){const p=normalizeBuildingProject(input);delete p.versions;delete p.designRuns;delete p.issues;delete p.provenance;const text=JSON.stringify(p);let h=0xcbf29ce484222325n;for(let i=0;i<text.length;i++){h^=BigInt(text.charCodeAt(i));h=BigInt.asUintN(64,h*0x100000001b3n);}return 'building-v1:'+text.length+':'+h.toString(16).padStart(16,'0');}

function near(a,b){return Math.abs(a-b)<1e-5;}
function touchesDoor(space,wall,opening){
  const e=openingSegment(wall,opening),half=wall.thickness/2;
  if(near(e.y1,e.y2))return (near(space.y,e.y1+half)||near(space.y+space.depth,e.y1-half))&&Math.min(space.x+space.width,Math.max(e.x1,e.x2))-Math.max(space.x,Math.min(e.x1,e.x2))>opening.width-EPS*10;
  return (near(space.x,e.x1+half)||near(space.x+space.width,e.x1-half))&&Math.min(space.y+space.depth,Math.max(e.y1,e.y2))-Math.max(space.y,Math.min(e.y1,e.y2))>opening.width-EPS*10;
}
function enclosedSpace(space,walls){
  const edges=[{axis:'x',fixed:space.y,start:space.x,end:space.x+space.width,side:-1},{axis:'x',fixed:space.y+space.depth,start:space.x,end:space.x+space.width,side:1},{axis:'y',fixed:space.x,start:space.y,end:space.y+space.depth,side:-1},{axis:'y',fixed:space.x+space.width,start:space.y,end:space.y+space.depth,side:1}];
  return edges.every(edge=>{
    const spans=walls.filter(w=>edge.axis==='x'?near(w.y1,w.y2)&&near(w.y1-edge.side*w.thickness/2,edge.fixed):near(w.x1,w.x2)&&near(w.x1-edge.side*w.thickness/2,edge.fixed)).map(w=>edge.axis==='x'?[Math.min(w.x1,w.x2),Math.max(w.x1,w.x2)]:[Math.min(w.y1,w.y2),Math.max(w.y1,w.y2)]).sort((a,b)=>a[0]-b[0]);
    let covered=edge.start;for(const [a,b] of spans){if(b<covered-EPS)continue;if(a>covered+EPS)break;covered=Math.max(covered,b);if(covered>=edge.end-EPS)return true;}return false;
  });
}
function enclosedBuilding(building,walls){
  const boxes=walls.filter(w=>w.kind==='external').map(wallBounds),edges=[['x',0,building.depth],['x',building.width,building.depth],['y',0,building.width],['y',building.depth,building.width]];
  return edges.every(([axis,value,length])=>{
    const spans=boxes.filter(b=>axis==='x'?(near(b.x,value)||near(b.x+b.width,value)):(near(b.y,value)||near(b.y+b.depth,value))).map(b=>axis==='x'?[b.y,b.y+b.depth]:[b.x,b.x+b.width]).sort((a,b)=>a[0]-b[0]);
    let covered=0;for(const [a,b] of spans){if(b<covered-EPS)continue;if(a>covered+EPS)break;covered=Math.max(covered,b);if(covered>=length-EPS)return true;}return false;
  });
}
function issue(code,title,status,message,objectIds=[],source='geometry',severity){return {id:code+':'+objectIds.join(':'),code,title,status,severity:severity??(status==='fail'?'error':status==='warning'?'warning':'info'),message,objectIds,source};}

/** Measured geometric quantities and explicit project checks, without claiming statutory compliance. */
export function analyzeBuildingProject(input){
  const p=normalizeBuildingProject(input),checks=[],bm=new Map(p.buildings.map(b=>[b.id,b])),lm=new Map(p.levels.map(l=>[l.id,l])),wm=new Map(p.walls.map(w=>[w.id,w]));
  const stairGeometry=deriveStairGeometry(p),designQuality=measureBuildingAreaQuality(p);
  const byLevel=id=>p.spaces.filter(s=>s.levelId===id),wallByLevel=id=>p.walls.filter(w=>w.levelId===id);
  for(let i=0;i<p.buildings.length;i++)for(let j=i+1;j<p.buildings.length;j++)if(rectOverlap(p.buildings[i],p.buildings[j]))checks.push(issue('building-overlap','建筑体量相交','fail','建筑平面范围重叠；尚不支持多体量叠合',[p.buildings[i].id,p.buildings[j].id]));
  for(const b of p.buildings){const ls=p.levels.filter(l=>l.buildingId===b.id).sort((a,c)=>a.elevation-c.elevation);if(!ls.length)checks.push(issue('building-empty','建筑缺少楼层','fail','建筑尚无楼层',[b.id]));
    const pass=b.x>=p.site.setbacks.west-EPS&&b.y>=p.site.setbacks.south-EPS&&b.x+b.width<=p.site.width-p.site.setbacks.east+EPS&&b.y+b.depth<=p.site.depth-p.site.setbacks.north+EPS;
    checks.push(issue('setback','用户设定退界',pass?'pass':'fail',pass?'建筑位于用户设定的退界范围内':'建筑侵入用户设定的退界；该阈值不是自动读取的法定规划条件',[b.id],'project-requirement'));
    for(let i=0;i<ls.length-1;i++){const a=ls[i],n=ls[i+1],top=a.elevation+a.height;if(top>n.elevation+EPS)checks.push(issue('level-overlap','楼层竖向相交','fail','下层顶面高于上一层楼面',[a.id,n.id]));else if(!near(top,n.elevation))checks.push(issue('level-gap','楼层标高不连续','warning','相邻楼层间存在未建模的竖向间隔',[a.id,n.id]));}
    if(ls.length>1){const base=byLevel(ls[0].id).filter(s=>['stair','lift'].includes(s.kind));if(!base.length)checks.push(issue('core-missing','竖向交通预留','fail','多层建筑尚未设置楼梯或电梯预留空间',[b.id]));for(const l of ls.slice(1))for(const s of base){const matching=byLevel(l.id).some(t=>t.kind===s.kind&&near(t.x,s.x)&&near(t.y,s.y)&&near(t.width,s.width)&&near(t.depth,s.depth));checks.push(issue('core-alignment','竖向交通预留对齐',matching?'pass':'fail',matching?'对应预留空间逐层对齐':'上层缺少同位置、同尺寸的竖向交通预留',[s.id,l.id]));}}
  }
  const connectivity=new Map();
  for(const l of [...p.levels].sort((a,b)=>a.buildingId.localeCompare(b.buildingId)||a.elevation-b.elevation)){const spaces=byLevel(l.id),walls=wallByLevel(l.id),doors=p.openings.filter(o=>o.kind==='door'&&wm.get(o.wallId).levelId===l.id),adj=new Map(spaces.map(s=>[s.id,new Set()])),exits=new Set();
    if(!spaces.length)checks.push(issue('level-empty','楼层未布置空间','fail','该楼层尚未布置可核对的使用空间',[l.id]));
    if(!enclosedBuilding(bm.get(l.buildingId),walls))checks.push(issue('building-enclosure','建筑外包围未完成','fail','该层实际外墙没有完整覆盖建筑包络；包络调整后需同步修改构件或明确重新布局',[l.id]));
    for(let i=0;i<spaces.length;i++)for(let j=i+1;j<spaces.length;j++)if(rectOverlap(spaces[i],spaces[j]))checks.push(issue('space-overlap','净空间重叠','fail','两个净空间占据相同平面范围',[spaces[i].id,spaces[j].id]));
    for(const s of spaces)for(const w of walls)if(rectOverlap(s,wallBounds(w)))checks.push(issue('wall-space-overlap','净空间侵入墙体','fail','净使用空间与实体墙厚范围相交',[s.id,w.id]));
    for(const s of spaces)if(!enclosedSpace(s,walls))checks.push(issue('space-enclosure','净空间边界未闭合','fail','净空间边界缺少相应墙面；房间编辑后需同步修改构件',[s.id]));
    for(let i=0;i<walls.length;i++)for(let j=i+1;j<walls.length;j++){const a=walls[i],b=walls[j],horizontal=near(a.y1,a.y2)&&near(b.y1,b.y2)&&near(a.y1,b.y1),vertical=near(a.x1,a.x2)&&near(b.x1,b.x2)&&near(a.x1,b.x1);if((horizontal&&Math.min(Math.max(a.x1,a.x2),Math.max(b.x1,b.x2))-Math.max(Math.min(a.x1,a.x2),Math.min(b.x1,b.x2))>EPS)||(vertical&&Math.min(Math.max(a.y1,a.y2),Math.max(b.y1,b.y2))-Math.max(Math.min(a.y1,a.y2),Math.min(b.y1,b.y2))>EPS))checks.push(issue('wall-overlap','重复或重叠墙段','fail','共线墙段有重复长度，应合并或重新分段',[a.id,b.id]));}
    const hasLower=p.levels.some(v=>v.buildingId===l.buildingId&&v.elevation<l.elevation-EPS);
    for(const d of doors){const w=wm.get(d.wallId),connected=spaces.filter(s=>touchesDoor(s,w,d));if(w.kind==='external'){if(!hasLower)for(const s of connected)exits.add(s.id);else checks.push(issue('upper-exterior-door','上层外门接续','warning','上层外门不自动作为到达地面的连接；室外平台和楼梯未建模',[d.id]));if(!connected.length)checks.push(issue('door-orphan','外门未接入空间','fail','外门与当前空间边界没有完整对应',[d.id]));}else if(connected.length!==2)checks.push(issue('door-orphan','内门未连接两侧空间','fail','门洞应完整落在两侧净空间的公共墙面上',[d.id,...connected.map(s=>s.id)]));
      for(const a of connected)for(const b of connected)if(a.id!==b.id)adj.get(a.id).add(b.id);
    }
    // A matching reservation is insufficient: only a successfully derived stair
    // with actual flights, landing, opening and headroom can connect levels.
    const lower=p.levels.filter(v=>v.buildingId===l.buildingId&&v.elevation<l.elevation).sort((a,b)=>b.elevation-a.elevation)[0];
    const roots=new Set(exits);if(lower)for(const stair of stairGeometry.stairs.filter(v=>v.fromLevelId===lower.id&&v.toLevelId===l.id))if(connectivity.get(stair.lowerSpaceId))roots.add(stair.upperSpaceId);
    // Analyze levels in ascending elevation below; direct exterior doors remain visible if imported on an upper floor.
    const visited=new Set(roots),queue=[...roots];while(queue.length){const a=queue.shift();for(const b of adj.get(a)??[])if(!visited.has(b)){visited.add(b);queue.push(b);}}
    for(const s of spaces){connectivity.set(s.id,visited.has(s.id));checks.push(issue('space-access','门连接图可达性',visited.has(s.id)?'pass':'fail',visited.has(s.id)?'通过已建模门洞与实际派生楼梯连接到外门；未计算法规疏散距离':'尚无连续的已建模门洞及实际楼梯路径到外门',[s.id]));if(s.kind==='circulation'){const width=Math.min(s.width,s.depth),pass=width>=p.constraints.minCorridorWidth-EPS;checks.push(issue('corridor-width','用户走道净宽目标',pass?'pass':'fail','几何净宽 '+round(width)+' m；用户目标 '+p.constraints.minCorridorWidth+' m',[s.id],'project-requirement'));}}
  }
  for(const w of p.walls){const os=p.openings.filter(o=>o.wallId===w.id);for(let i=0;i<os.length;i++)for(let j=i+1;j<os.length;j++){const a=os[i],b=os[j];if(Math.min(a.offset+a.width,b.offset+b.width)-Math.max(a.offset,b.offset)>EPS&&Math.min(a.sill+a.height,b.sill+b.height)-Math.max(a.sill,b.sill)>EPS)checks.push(issue('opening-overlap','同墙洞口重叠','fail','同一宿主墙上的洞口重叠',[a.id,b.id]));}}
  const levelMetrics=p.levels.map(l=>{const b=bm.get(l.buildingId),ss=byLevel(l.id);return {id:l.id,name:l.name,buildingId:b.id,grossArea:b.width*b.depth,netArea:ss.reduce((a,s)=>a+s.width*s.depth,0),spaceCount:ss.length,height:l.height,elevation:l.elevation};});
  const programs=p.program.map(q=>{const related=p.spaces.filter(s=>s.programId===q.id),ss=related.filter(s=>s.kind===q.kind),mismatched=related.filter(s=>s.kind!==q.kind),undersized=ss.filter(s=>s.width*s.depth<q.minArea-EPS);if(mismatched.length)checks.push(issue('program-kind','空间用途与任务书不符','fail','需求用途改变后，现有空间用途尚未协调',[q.id,...mismatched.map(s=>s.id)],'project-requirement'));const r={id:q.id,name:q.name,requiredCount:q.count,actualCount:ss.length,targetArea:q.targetArea,minArea:q.minArea,totalTargetArea:q.count*q.targetArea,totalActualArea:ss.reduce((a,s)=>a+s.width*s.depth,0),shortfallCount:Math.max(0,q.count-ss.length),undersizedIds:undersized.map(s=>s.id)};checks.push(issue('program-count','空间需求数量',ss.length===q.count?'pass':'fail',q.name+'：需求 '+q.count+' 间，已布置 '+ss.length+' 间',[q.id],'project-requirement'));checks.push(issue('program-area','空间最低净面积',undersized.length?'fail':'pass',undersized.length?q.name+' 有 '+undersized.length+' 间低于用户最低净面积':q.name+' 已布置空间达到用户最低净面积',[q.id,...r.undersizedIds],'project-requirement'));if(r.totalActualArea<r.totalTargetArea-EPS)checks.push(issue('program-target','空间目标面积','warning',q.name+' 净面积总量低于任务书目标；最低值和目标值分别核对',[q.id],'project-requirement'));return r;});
  const siteArea=p.site.width*p.site.depth,footprintArea=p.buildings.reduce((a,b)=>a+b.width*b.depth,0),grossFloorArea=levelMetrics.reduce((a,l)=>a+l.grossArea,0),netSpaceArea=p.spaces.reduce((a,s)=>a+s.width*s.depth,0),buildingHeight=Math.max(...p.levels.map(l=>l.elevation+l.height))-Math.min(0,...p.levels.map(l=>l.elevation));
  const summary={siteArea,footprintArea,grossFloorArea,netSpaceArea,circulationArea:p.spaces.filter(s=>s.kind==='circulation').reduce((a,s)=>a+s.width*s.depth,0),buildingHeight,floorAreaRatio:grossFloorArea/siteArea,coverage:footprintArea/siteArea,spaceCount:p.spaces.length,levelCount:p.levels.length,buildingCount:p.buildings.length,doorCount:p.openings.filter(o=>o.kind==='door').length,windowCount:p.openings.filter(o=>o.kind==='window').length};
  for(const [code,title,value,limit] of [['height','用户高度上限',buildingHeight,p.constraints.maxHeight],['floor-area-ratio','几何容积率代理上限',summary.floorAreaRatio,p.constraints.maxFloorAreaRatio],['coverage','几何覆盖率上限',summary.coverage,p.constraints.maxCoverage]])checks.push(issue(code,title,value<=limit+EPS?'pass':'fail','计算值 '+round(value)+'；用户阈值 '+limit,[],'project-requirement'));
  if(!p.provenance.geometryReviewed)checks.push(issue('survey-review','项目输入复核','pending','尚未记录实际场地、尺寸与源资料的人工复核',[],'unconfigured-professional-review'));
  for(const [code,title,message] of [['statutory-planning','法定规划条件','需核对红线、法定退界、面积计算口径、日照与项目批准文件'],['fire-review','消防与疏散','尚未完成防火分区、疏散距离、楼梯构造、出口数量与消防专业审查'],['accessibility','无障碍','尚未完成无障碍通行、坡度、回转空间与设施审查'],['structure','结构专业','尚未完成结构布置、荷载、抗震、构件设计与基础计算'],['mep','机电协同',p.bim?'BIM 工作台可检查机电实体与几何碰撞；系统连通、容量、水力/热力/电气计算及专业复核仍未完成':'尚未接入真实机电系统、管线净高及综合碰撞'],['construction-details','施工图深度','当前矩形模型与图纸不含完整节点、材料做法或专业签审']])checks.push(issue(code,title,'pending',message,[],'unconfigured-professional-review'));
  const userIssues=p.issues.map(v=>issue('coordination-'+v.id,v.title,v.status==='resolved'?'pass':v.status==='accepted'?'pending':'warning',v.note,v.objectIds,'project-requirement'));
  checks.push(...stairGeometry.checks,...designQuality.issues.map(v=>issue(v.code,'任务书目标拟合',v.status,v.message,v.objectIds,v.source)),...userIssues);
  const authored=deriveAuthoringObjects(p),authSpaces=authored.filter(o=>o.category==='space');
  if(p.bim?.authoring){
    summary.netSpaceArea+=authSpaces.reduce((s,o)=>s+o.mesh.quantities.area,0);summary.spaceCount+=authSpaces.length;summary.doorCount+=p.bim.authoring.openings.filter(o=>o.kind==='door').length;summary.windowCount+=p.bim.authoring.openings.filter(o=>o.kind==='window').length;
    summary.authoringNetSpaceArea=authSpaces.reduce((s,o)=>s+o.mesh.quantities.area,0);summary.envelopeAreaBasis='rectangular planning envelope; authored clear-space area reported separately';
    for(const metric of levelMetrics){const rooms=authSpaces.filter(s=>s.levelId===metric.id);metric.netArea+=rooms.reduce((s,o)=>s+o.mesh.quantities.area,0);metric.spaceCount+=rooms.length;}
    for(const check of checks){const levelId=check.objectIds?.[0],rooms=authSpaces.filter(s=>s.levelId===levelId);if(check.code==='level-empty'&&rooms.length){check.status='pass';check.severity='info';check.message='该层含 '+rooms.length+' 个经过几何验证的自由平面空间';}
      if(check.code==='building-enclosure'&&rooms.length){const walls=p.bim.authoring.walls.filter(w=>w.levelId===levelId&&w.kind==='external'),referenced=new Set(rooms.flatMap(r=>[...r.boundary,...r.holeBoundaries.flat()].map(e=>e.wallId)));if(walls.length>=3&&walls.every(w=>referenced.has(w.id))){check.status='pass';check.severity='info';check.message='外墙与庭院墙环闭合，自由空间按宿主墙内表面重建；规划面积仍采用显式包络代理';}}
    }
    for(const room of authSpaces)checks.push(issue('authoring-access','自由空间通行复核','pending','自由空间的门洞可定位；跨空间/跨楼层通行图和法规疏散距离仍须专项复核',[room.id],'unconfigured-professional-review'));
  }
  const issues=checks.filter(c=>c.status!=='pass');summary.errorCount=issues.filter(v=>v.severity==='error').length;summary.warningCount=issues.filter(v=>v.status==='warning').length;summary.pendingCount=issues.filter(v=>v.status==='pending').length;summary.geometryValid=!checks.some(c=>c.status==='fail'&&c.source==='geometry');summary.readyForCoordination=summary.errorCount===0;summary.engineeringApproved=false;
  summary.designTargetFit=designQuality.status;summary.stairGeometryReady=stairGeometry.summary.geometryComplete;summary.stairCount=stairGeometry.stairs.length;summary.stairOpeningCount=stairGeometry.openings.length;
  return {summary,designQuality,stairGeometry:stairGeometry.summary,levels:levelMetrics,spaces:p.spaces.map(s=>({id:s.id,name:s.name,levelId:s.levelId,programId:s.programId,kind:s.kind,area:s.width*s.depth,targetArea:p.program.find(v=>v.id===s.programId)?.targetArea??null,minArea:p.program.find(v=>v.id===s.programId)?.minArea??null,connected:connectivity.get(s.id)??false})),program:programs,checks,issues};
}

function lockedDifference(before,after){
  const am=new Map(listNames.filter(k=>k!=='program').flatMap(k=>after[k].map(v=>[v.id,v]))),levelBuilding=new Map(before.levels.map(l=>[l.id,l.buildingId])),wallLevel=new Map(before.walls.map(w=>[w.id,w.levelId]));
  const lockedBuildings=new Set(before.buildings.filter(b=>b.locked).map(b=>b.id)),lockedLevels=new Set(before.levels.filter(l=>l.locked||lockedBuildings.has(l.buildingId)).map(l=>l.id)),lockedWalls=new Set(before.walls.filter(w=>w.locked||lockedLevels.has(w.levelId)).map(w=>w.id));
  for(const element of before.bim?.elements??[]){
    if(!element.locked&&!lockedLevels.has(element.levelId))continue;
    const next=after.bim?.elements.find(v=>v.id===element.id),oldLevel=before.levels.find(l=>l.id===element.levelId),newLevel=after.levels.find(l=>l.id===element.levelId);
    if(!equal(element,next)||!equal(oldLevel,newLevel)||!equal(before.buildings.find(b=>b.id===oldLevel?.buildingId),after.buildings.find(b=>b.id===oldLevel?.buildingId)))return element.id;
  }
  for(const object of authoringObjectRefs(before)){
    const host=before.bim.authoring.walls.find(w=>w.id===object.hostId);if(!object.locked&&!lockedLevels.has(object.levelId)&&!host?.locked)continue;
    const next=authoringObjectRefs(after).find(o=>o.id===object.id),oldLevel=before.levels.find(l=>l.id===object.levelId),newLevel=after.levels.find(l=>l.id===object.levelId);
    if(!equal(object,next)||!equal(oldLevel,newLevel)||!equal(before.buildings.find(b=>b.id===oldLevel?.buildingId),after.buildings.find(b=>b.id===oldLevel?.buildingId)))return object.id;
  }
  for(const collection of ['buildings','levels','spaces','walls','openings'])for(const object of before[collection]){
    const parentLevel=object.levelId??(object.wallId?wallLevel.get(object.wallId):undefined),isLocked=object.locked||(collection==='levels'&&lockedBuildings.has(object.buildingId))||lockedLevels.has(parentLevel)||lockedWalls.has(object.wallId);
    if(isLocked&&!equal(object,am.get(object.id)))return object.id;
    if(isLocked){const levelId=collection==='levels'?object.id:parentLevel,beforeLevel=before.levels.find(l=>l.id===levelId),afterLevel=after.levels.find(l=>l.id===levelId),pick=(v,fields)=>v?Object.fromEntries(fields.map(k=>[k,v[k]])):null;if(beforeLevel&&!equal(pick(beforeLevel,['buildingId','elevation','height','slabThickness']),pick(afterLevel,['buildingId','elevation','height','slabThickness'])))return object.id;const buildingId=object.buildingId??beforeLevel?.buildingId;if(buildingId&&!equal(pick(before.buildings.find(b=>b.id===buildingId),['x','y','width','depth']),pick(after.buildings.find(b=>b.id===buildingId),['x','y','width','depth'])))return object.id;}
    if(collection==='openings'&&object.locked){const bw=before.walls.find(w=>w.id===object.wallId),aw=after.walls.find(w=>w.id===object.wallId);if(!equal(bw,aw))return object.id;}
  }
  for(const object of after.spaces.concat(after.walls))if(lockedLevels.has(object.levelId)&&!before.spaces.concat(before.walls).some(v=>v.id===object.id))return object.levelId;
  for(const object of after.openings)if(lockedWalls.has(object.wallId)&&!before.openings.some(v=>v.id===object.id))return object.wallId;
  for(const l of after.levels)if(lockedBuildings.has(l.buildingId)&&!before.levels.some(v=>v.id===l.id))return l.buildingId;
  return null;
}

function normalizeLayoutParameters(p,options={}){
  keys(options,['strategy','corridorWidth','programOrder','roomWeights'],'布局参数');
  const strategy=choice(options.strategy??'horizontal',LAYOUT_STRATEGIES,'布局策略'),corridorWidth=num(options.corridorWidth??2.4,'走道净宽',1.2,4.5),programOrder=options.programOrder??p.program.map(v=>v.id),roomWeights=options.roomWeights??{};
  array(programOrder,'空间排序',100);if(programOrder.length!==p.program.length||new Set(programOrder).size!==p.program.length||programOrder.some(v=>!p.program.some(q=>q.id===v)))throw new RangeError('空间排序必须恰好包含全部空间需求 ID 各一次');
  obj(roomWeights,'空间面积权重');for(const [key,value] of Object.entries(roomWeights)){if(!p.program.some(q=>q.id===key))throw new RangeError('面积权重引用了未知需求 '+key);num(value,'面积权重 '+key,.65,1.5);}
  return {strategy,corridorWidth,programOrder:[...programOrder],roomWeights:{...roomWeights}};
}

function makeLayout(p,parameters){
  const out=clone(p);out.spaces=[];out.walls=[];out.openings=[];
  const solution=solveOrthogonalLayout(p,parameters),single=parameters.strategy==='perimeter',transpose=parameters.strategy==='vertical';
  const t=.2,outer=.3;
  for(const plan of solution.levels){
    const level=plan.level,L=plan.length,D=plan.depth,coreWidth=plan.coreWidth,wallHeight=level.height-level.slabThickness;
    const point=(a,c)=>transpose?{x:c,y:a}:{x:a,y:c};
    const addSpace=(data,x,y,width,depth)=>{const xy=point(x,y),s={id:data.id,levelId:level.id,programId:data.programId??null,name:data.name,kind:data.kind,x:round(xy.x),y:round(xy.y),width:round(transpose?depth:width),depth:round(transpose?width:depth),locked:false};out.spaces.push(s);return s;};
    const addWall=(suffix,name,a1,b1,a2,b2,thickness,kind)=>{const p1=point(a1,b1),p2=point(a2,b2),w={id:level.id+'-W-'+suffix,levelId:level.id,name,x1:round(p1.x),y1:round(p1.y),x2:round(p2.x),y2:round(p2.y),thickness,height:wallHeight,kind,locked:false};out.walls.push(w);return w;};
    const addOpening=(suffix,wall,kind,offset,width,height,sill=0)=>{const o={id:level.id+'-'+suffix,wallId:wall.id,name:(kind==='door'?'门 ':'窗 ')+suffix,kind,offset:round(offset),width:round(width),height:round(height),sill:round(sill),locked:false};out.openings.push(o);return o;};
    const ext={south:addWall('S','外墙 A',0,outer/2,L,outer/2,outer,'external'),north:addWall('N','外墙 B',0,D-outer/2,L,D-outer/2,outer,'external'),west:addWall('W','外墙 C',outer/2,outer,outer/2,D-outer,outer,'external'),east:addWall('E','外墙 D',L-outer/2,outer,L-outer/2,D-outer,outer,'external')};
    const corridorY=single?outer:outer+plan.rows[0].rowDepth+t,corridorEnd=corridorY+parameters.corridorWidth;
    addSpace({id:level.id+'-CIRC',name:'公共走道',kind:'circulation'},outer,corridorY,L-2*outer,parameters.corridorWidth);
    const lowWall=single?null:addWall('C-A','走道分隔墙 A',outer,corridorY-t/2,L-outer,corridorY-t/2,t,'internal');
    const highWall=addWall('C-B','走道分隔墙 B',outer,corridorEnd+t/2,L-outer,corridorEnd+t/2,t,'internal');
    for(let index=0;index<plan.rows.length;index++){
      const row=plan.rows[index],isLower=!single&&index===0,rowY=isLower?outer:corridorEnd+t,mainWall=isLower?lowWall:highWall,outerWall=isLower?ext.south:ext.north;
      const leftCore=single||index===0,rightCore=single||index===1;
      const zoneX=outer+(leftCore?coreWidth+t:0),zoneWidth=L-2*outer-(leftCore?coreWidth+t:0)-(rightCore?coreWidth+t:0);
      for(const [present,atLeft,label] of [[leftCore,true,'A'],[rightCore,false,'B']])if(present){
        const x=atLeft?outer:L-outer-coreWidth;
        addSpace({id:level.id+'-STAIR-'+label,name:'楼梯预留 '+label,kind:'stair'},x,rowY,coreWidth,row.rowDepth);
        const boundary=atLeft?x+coreWidth+t/2:x-t/2;
        addWall('CORE-'+label,'楼梯分隔墙 '+label,boundary,rowY,boundary,rowY+row.rowDepth,t,'internal');
        addOpening('D-STAIR-'+label,mainWall,'door',x-outer+(coreWidth-1.2)/2,1.2,Math.min(2.2,wallHeight));
      }
      const bandY=isLower?rowY:rowY+row.rowDepth-row.depth;
      let doorWall=mainWall,doorWallStart=outer;
      if(row.foyerDepth>EPS){
        const boundary=isLower?bandY+row.depth+t/2:bandY-t/2,foyerY=isLower?bandY+row.depth+t:rowY;
        doorWall=addWall('FOYER-'+row.side,'共享前厅分隔墙 '+row.side,zoneX,boundary,zoneX+zoneWidth,boundary,t,'internal');doorWallStart=zoneX;
        addSpace({id:level.id+'-FOYER-'+row.side,name:'未分配共享前厅 '+row.side+' · 非任务书房间',kind:'lobby'},zoneX,foyerY,zoneWidth,row.foyerDepth);
        const doorWidth=Math.min(1.2,zoneWidth-.2);
        addOpening('D-FOYER-'+row.side,mainWall,'door',zoneX-outer+(zoneWidth-doorWidth)/2,doorWidth,Math.min(2.2,wallHeight));
      }
      const cells=[...row.rooms];
      if(row.reserveWidth>EPS)cells.push({id:level.id+'-RESERVE-'+row.side,name:'待分配备用空间 '+row.side+' · 非任务书房间',kind:'other',programId:null,width:row.reserveWidth});
      let x=zoneX;
      cells.forEach((data,cellIndex)=>{
        const width=data.width;
        addSpace(data,x,bandY,width,row.depth);
        const doorWidth=Math.min(1.2,width-.2);
        addOpening('D-'+data.id.replace(level.id+'-',''),doorWall,'door',x-doorWallStart+(width-doorWidth)/2,doorWidth,Math.min(2.2,wallHeight));
        if(data.programId!==null&&data.kind!=='service'&&data.kind!=='storage'){
          const windowWidth=Math.min(2.4,width-.3);
          addOpening('WIN-'+data.id.replace(level.id+'-',''),outerWall,'window',x+(width-windowWidth)/2,windowWidth,Math.min(1.6,wallHeight-1),.9);
        }
        x+=width;
        if(cellIndex<cells.length-1){addWall('P-'+row.side+'-'+cellIndex,'分隔墙 '+row.side+' '+(cellIndex+1),x+t/2,bandY,x+t/2,bandY+row.depth,t,'internal');x+=t;}
      });
    }
    const isGround=!p.levels.some(l=>l.buildingId===level.buildingId&&l.elevation<level.elevation-EPS);
    if(isGround){const doorWidth=Math.min(1.4,parameters.corridorWidth-.2),offset=corridorY-outer+(parameters.corridorWidth-doorWidth)/2;addOpening('EXIT-A',ext.west,'door',offset,doorWidth,Math.min(2.2,wallHeight));addOpening('EXIT-B',ext.east,'door',offset,doorWidth,Math.min(2.2,wallHeight));}
  }
  for(const collection of ['spaces','walls','openings']){const before=new Map(p[collection].map(v=>[v.id,v]));for(const v of out[collection])if(before.has(v.id))v.locked=before.get(v.id).locked;}
  out.revision=p.revision+1;out.provenance.geometryReviewed=false;return normalizeBuildingProject(out);
}

/** Model/tool-facing parameter executor. It never changes site, program, thresholds or physical level inputs. */
export function generateBuildingLayout(input,options={}){
  const p=normalizeBuildingProject(input),parameters=normalizeLayoutParameters(p,options),out=makeLayout(p,parameters),locked=lockedDifference(p,out);
  if(locked)throw new RangeError('布局将改变锁定对象 '+locked+'，请保留该对象或由操作者明确解锁');
  const fatal=analyzeBuildingProject(out).checks.filter(v=>v.status==='fail'&&['geometry','stair-geometry'].includes(v.source));if(fatal.length)throw new RangeError('布局几何未通过：'+fatal.slice(0,3).map(v=>v.message+' ['+v.objectIds.join(',')+']').join('；'));
  return out;
}

/** Explicit human operation: change envelope/level controls and regenerate atomically.
 * The model-facing generator cannot invoke this operation or change these controls.
 */
export function reconfigureBuildingLayout(input,options={}){
  keys(options,['buildingUpdates','levelUpdates','parameters','expectedKey'],'重新布局请求');
  const before=normalizeBuildingProject(input);if(options.expectedKey!==undefined&&options.expectedKey!==buildingProjectKey(before))throw new RangeError('重新布局起点已过期');
  const draft=clone(before);
  for(const [key,collection,allowed] of [['buildingUpdates','buildings',['name','x','y','width','depth']],['levelUpdates','levels',['name','elevation','height','slabThickness']]]){
    const seen=new Set();for(const update of array(options[key]??[],key,100)){keys(update,['id','changes'],'控制参数修改');id(update.id,'控制对象 ID');if(seen.has(update.id))throw new RangeError('同一控制对象不得重复修改');seen.add(update.id);keys(update.changes,allowed,'控制字段');const target=draft[collection].find(v=>v.id===update.id);if(!target)throw new RangeError('控制对象不存在 '+update.id);Object.assign(target,clone(update.changes));}
  }
  draft.spaces=[];draft.walls=[];draft.openings=[];
  // The intermediate control model intentionally has no base objects. Validate
  // BIM references against the finished regenerated model, not this transient
  // empty state. Final normalization still refuses orphaned assignments/issues.
  const bim=draft.bim;if(bim){delete draft.bim;draft.schemaVersion=1;}
  const controls=normalizeBuildingProject(draft),out=makeLayout(controls,normalizeLayoutParameters(controls,options.parameters??{}));
  if(bim){out.schemaVersion=2;out.bim=bim;}
  for(const collection of ['spaces','walls','openings']){const originals=new Map(before[collection].map(v=>[v.id,v]));for(const object of out[collection])if(originals.has(object.id))object.locked=originals.get(object.id).locked;}
  const locked=lockedDifference(before,out);if(locked)throw new RangeError('重新布局会改变锁定对象 '+locked+'；原项目未修改');
  const normalized=normalizeBuildingProject(out),fatal=analyzeBuildingProject(normalized).checks.filter(v=>v.status==='fail'&&['geometry','stair-geometry'].includes(v.source));if(fatal.length)throw new RangeError('重新布局几何未通过：'+fatal[0].message);
  normalized.revision=before.revision+1;normalized.provenance.geometryReviewed=false;return normalized;
}

export function generateBuildingAlternatives(input){
  const p=normalizeBuildingProject(input),baseKey=buildingProjectKey(p),programOrder=p.program.map(v=>v.id);
  const variants=[{id:'layout-horizontal',name:'中央走道 · 双侧布房',intent:'以水平公共走道连接两侧空间，保留两端竖向交通预留。',parameters:{strategy:'horizontal',corridorWidth:2.4,programOrder,roomWeights:{}}},{id:'layout-vertical',name:'纵向组织 · 分区布房',intent:'转为竖向公共走道，比较不同进深与房间宽深比。',parameters:{strategy:'vertical',corridorWidth:2.4,programOrder:[...programOrder].reverse(),roomWeights:{}}},{id:'layout-perimeter',name:'沿边交通 · 连续空间',intent:'走道沿建筑一侧布置，比较单侧布房的进深与面积取舍。',parameters:{strategy:'perimeter',corridorWidth:2.6,programOrder,roomWeights:{}}}];
  return variants.map(v=>{try{const project=generateBuildingLayout(p,v.parameters);return {...v,baseKey,source:'deterministic-layout',project,analysis:analyzeBuildingProject(project),applicable:true,blockedReason:null};}catch(error){return {...v,baseKey,source:'deterministic-layout',project:null,analysis:null,applicable:false,blockedReason:error.message};}});
}

export function applyBuildingAlternative(input,alternative){
  const p=normalizeBuildingProject(input);obj(alternative,'候选方案');if(alternative.baseKey!==buildingProjectKey(p))throw new RangeError('候选方案的设计起点已经变化，请重新生成');
  if(!['deterministic-layout','model-generated'].includes(alternative.source))throw new RangeError('候选来源不受支持');
  const out=normalizeBuildingProject(alternative.project),locked=lockedDifference(p,out);if(locked)throw new RangeError('候选改变锁定对象 '+locked);
  for(const key of ['id','units','schemaVersion','bim','site','buildings','levels','program','constraints','brief','designProfile'])if(!equal(p[key],out[key]))throw new RangeError('候选不能改变项目控制输入 '+key);
  out.issues=p.issues;out.versions=p.versions;out.designRuns=p.designRuns;
  const errors=analyzeBuildingProject(out).checks.filter(v=>v.status==='fail'&&['geometry','stair-geometry'].includes(v.source));if(errors.length)throw new RangeError('候选存在几何错误：'+errors[0].message);
  const quality=measureBuildingAreaQuality(out);if(!quality.readyForDesignReview)throw new RangeError('候选未通过原任务书目标拟合：'+(quality.issues[0]?.message??'尚无可验收的空间需求'));
  out.revision=p.revision+1;out.provenance={...p.provenance,geometryReviewed:false};return out;
}

/** Atomic explicit edits. A lock toggle is an operator action, not a permitted model command. */
export function applyBuildingCommands(input,commands,{expectedKey,allowUnlock=false}={}){
  const before=normalizeBuildingProject(input);if(expectedKey!==undefined&&expectedKey!==buildingProjectKey(before))throw new RangeError('修改起点已过期');
  array(commands,'项目命令',200);const out=clone(before);
  for(const command of commands){keys(command,['op','collection','id','value','changes'],'项目命令');const collection=command.collection;if(![...listNames,'issues'].includes(collection))throw new RangeError('不支持的对象集合');const index=out[collection].findIndex(v=>v.id===command.id);
    if(command.op==='add'){if(index!==-1)throw new RangeError('新增对象 ID 已存在');out[collection].push(clone(command.value));}
    else if(command.op==='update'){if(index<0)throw new RangeError('修改对象不存在');obj(command.changes,'修改字段');if('id'in command.changes)throw new RangeError('稳定 ID 不能改写');if('locked'in command.changes&&!allowUnlock)throw new RangeError('锁定状态须由操作者明确修改');Object.assign(out[collection][index],clone(command.changes));}
    else if(command.op==='remove'){if(index<0)throw new RangeError('删除对象不存在');out[collection].splice(index,1);}
    else throw new RangeError('不支持的项目命令');
  }
  const normalized=normalizeBuildingProject(out),lockBase=clone(before);if(allowUnlock)for(const c of commands)if(c.op==='update'&&c.changes?.locked===false){const target=lockBase[c.collection]?.find(v=>v.id===c.id);if(target)target.locked=false;}
  const locked=lockedDifference(lockBase,normalized);if(locked)throw new RangeError('命令改变锁定对象 '+locked);normalized.revision=before.revision+1;normalized.provenance.geometryReviewed=false;return normalized;
}

export function saveBuildingVersion(input,name){const p=normalizeBuildingProject(input);if(p.versions.length>=MAX_VERSIONS)throw new RangeError('项目文件已保存 20 个命名版本，已有版本不会自动删除。请保留完整备份后另建项目副本；项目库仍会记录后续自动修订。');const snapshot=clone(p);snapshot.versions=[];snapshot.designRuns=[];const version={id:newId('version'),name:str(name,'版本名称',120),createdAt:timestamp(),sourceRevision:p.revision,snapshot};p.versions=[...p.versions,version];return normalizeBuildingProject(p);}
export function restoreBuildingVersion(input,versionId){const p=normalizeBuildingProject(input),v=p.versions.find(x=>x.id===versionId);if(!v)throw new RangeError('保存版本不存在');const out=clone(v.snapshot);out.id=p.id;out.revision=p.revision+1;out.versions=p.versions;out.designRuns=p.designRuns;out.issues=p.issues;out.provenance.geometryReviewed=false;return normalizeBuildingProject(out);}

/** Synthetic dimensional fixture, never an assertion about a real site or project approval. */
export function createBuildingProject(options={}){
  keys(options,['name','floorCount','width','depth'],'新建项目选项');const floorCount=num(options.floorCount??2,'层数',1,12,true),width=num(options.width??28,'建筑宽',12,80),depth=num(options.depth??18,'建筑深',12,80);
  const p={format:BUILDING_FORMAT,schemaVersion:1,units:'m',id:'building-project-example',name:options.name??'多层办公建筑 · 全流程验证样例',revision:1,
    brief:{use:'office',intent:'围绕明确的空间任务书，比较交通组织、房间比例、面积满足度和立面表达。',location:'合成场地；请在实际项目中填写源资料和地点。'},
    site:{id:'SITE01',name:'矩形场地 · 验证用',width:Math.max(60,width+24),depth:Math.max(44,depth+24),northDegrees:0,setbacks:{north:6,south:6,east:6,west:6}},
    buildings:[{id:'B01',name:'办公楼',x:12,y:12,width,depth,locked:false}],
    levels:Array.from({length:floorCount},(_,i)=>({id:'L'+String(i+1).padStart(2,'0'),buildingId:'B01',name:(i+1)+'层',elevation:i*3.6,height:3.6,slabThickness:.25,locked:false})),spaces:[],walls:[],openings:[],
    program:[{id:'P-OFFICE',name:'办公空间',kind:'office',count:floorCount*3,targetArea:58,minArea:40},{id:'P-MEETING',name:'会议空间',kind:'meeting',count:floorCount*2,targetArea:45,minArea:25},{id:'P-SERVICE',name:'服务空间',kind:'service',count:floorCount,targetArea:30,minArea:18}],
    constraints:{maxHeight:45,maxFloorAreaRatio:2,maxCoverage:.45,minCorridorWidth:1.8},appearance:{wall:'#e8e1d5',roof:'#5f706b',glazing:'#9fb8bc',accent:'#b56e4b'},
    provenance:{kind:'validation-example',reference:'明确尺寸的两层矩形办公楼软件验证样例',note:'不对应客户项目、规划批准或专业签审；楼梯由预留空间和明确的内置几何假设派生，仍需专业复核。',geometryReviewed:false},issues:[],versions:[],designRuns:[]};
  const normalized=normalizeBuildingProject(p),laidOut=makeLayout(normalized,{strategy:'horizontal',corridorWidth:2.4,programOrder:p.program.map(v=>v.id),roomWeights:{}});laidOut.revision=1;return laidOut;
}
