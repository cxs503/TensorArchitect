/** Source-bound sketch candidates. Recognition never approves dimensions or design.
 * Pixel/CAD geometry stays editable until explicit scale and construction inputs
 * are confirmed. No example project, layout template, or inferred storey is used.
 */
import {normalizeBuildingProject,SPACE_KINDS} from './building-project.js';
import {emptyBimData} from './bim-schema.js';
import {emptyAuthoringData} from './bim-authoring.js';

export const SKETCH_INTAKE_VERSION='1.0.0';
export const SKETCH_CANDIDATE_FORMAT='tensorarchitect-sketch-candidate';
export const SKETCH_MAX_IMAGE_BYTES=512*1024;
export const SKETCH_MAX_DXF_BYTES=1024*1024;
const UNITS={m:1,mm:.001,cm:.01,ft:.3048,in:.0254};
const DIST_EPS=1e-9;
const obj=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+'必须是普通对象');return v;};
const keys=(v,allowed,label)=>{obj(v,label);for(const k of Object.keys(v))if(!allowed.includes(k))throw new TypeError(label+'含未知字段 '+k);};
const text=(v,label,max=1000,empty=false)=>{if(typeof v!=='string'||v.length>max||!empty&&!v.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))throw new TypeError(label+'文本无效');return v.trim();};
const num=(v,label,min=-1e7,max=1e7)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(label+'超出有限范围');return Object.is(v,-0)?0:v;};
const bool=(v,label)=>{if(typeof v!=='boolean')throw new TypeError(label+'须为布尔值');return v;};
const choice=(v,values,label)=>{if(!values.includes(v))throw new RangeError(label+'不在支持范围');return v;};
const array=(v,label,max=400)=>{if(!Array.isArray(v)||v.length>max)throw new RangeError(label+'数组超限');return v;};
const id=(v,label)=>{const s=text(v,label,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['constructor','prototype','__proto__'].includes(s))throw new TypeError(label+'无效');return s;};
const sha=(v,label)=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))throw new TypeError(label+'须为 SHA-256');return v;};
const point=(v,label)=>{if(!Array.isArray(v)||v.length!==2)throw new TypeError(label+'须为二维坐标');return v.map(n=>num(n,label));};
const dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const area=ring=>ring.reduce((s,p,i)=>{const q=ring[(i+1)%ring.length];return s+p[0]*q[1]-q[0]*p[1];},0)/2;
function polygon(v,label){const ring=array(v,label,256).map(p=>point(p,label));if(ring.length&&dist(ring[0],ring.at(-1))<DIST_EPS)ring.pop();if(ring.length<3||Math.abs(area(ring))<DIST_EPS)throw new RangeError(label+'须有非零面积');return ring;}
function metadata(v){const out={selected:bool(v.selected??true,'候选选择')};if(v.confidence!==undefined)out.confidence=num(v.confidence,'识别置信度',0,1);if(v.evidence!==undefined)out.evidence=text(v.evidence,'来源观察',500,true);return out;}

export async function sketchSHA256(value){const bytes=typeof value==='string'?new TextEncoder().encode(value):value;if(!(bytes instanceof Uint8Array))throw new TypeError('摘要输入须为文本或 Uint8Array');return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}

function normalizeSource(source){
  keys(source,['name','mime','sha256','originalSHA256','width','height','units','bounds'],'草图来源');
  const out={name:text(source.name,'来源文件名',240),mime:choice(source.mime,['image/png','image/jpeg','application/dxf','text/plain','application/json'],'来源类型'),sha256:sha(source.sha256,'来源摘要'),width:num(source.width,'来源宽度',Number.MIN_VALUE,1e7),height:num(source.height,'来源高度',Number.MIN_VALUE,1e7),units:choice(source.units??'px',['px','unknown',...Object.keys(UNITS)],'来源单位')};
  if(source.originalSHA256!==undefined)out.originalSHA256=sha(source.originalSHA256,'原始文件摘要');
  if(source.bounds!==undefined){keys(source.bounds,['min','max'],'来源范围');out.bounds={min:point(source.bounds.min,'范围最小值'),max:point(source.bounds.max,'范围最大值')};if(out.bounds.min.some((v,i)=>v>out.bounds.max[i]))throw new RangeError('来源范围次序错误');}
  if(out.mime.startsWith('image/')&&(out.units!=='px'||out.width>4096||out.height>4096||!Number.isInteger(out.width)||!Number.isInteger(out.height)))throw new RangeError('图像来源须为有效像素尺寸，单边不超过 4096');
  return out;
}

/** Empty is intentional: displaying a source is not extracting its geometry. */
export function createSketchCandidate(source){return normalizeSketchCandidate({format:SKETCH_CANDIDATE_FORMAT,version:1,source,coordinates:source.mime?.startsWith('image/')?'image-pixels-top-left':'cad-xy',walls:[],spaces:[],openings:[],outline:[],diagnostics:[],recognition:{status:'manual',executed:false}});}

export function normalizeSketchCandidate(input){
  keys(input,['format','version','source','coordinates','walls','spaces','openings','outline','diagnostics','recognition'],'草图候选');
  if(input.format!==SKETCH_CANDIDATE_FORMAT||input.version!==1)throw new RangeError('草图候选格式版本无效');
  const source=normalizeSource(input.source),coordinates=choice(input.coordinates,['image-pixels-top-left','cad-xy'],'坐标系');
  if(source.mime.startsWith('image/')&&coordinates!=='image-pixels-top-left')throw new RangeError('图像候选须保留左上原点像素坐标');
  const ids=new Set(),named=(v,label)=>{const value=id(v.id,label+' ID');if(ids.has(value))throw new RangeError('候选 ID 重复 '+value);ids.add(value);return value;};
  const checkPoint=p=>{if(coordinates==='image-pixels-top-left'&&(p[0]<0||p[1]<0||p[0]>source.width||p[1]>source.height))throw new RangeError('候选坐标超出源图像范围');return p;};
  const walls=array(input.walls??[],'候选墙',400).map(v=>{keys(v,['id','start','end','kind','selected','layer','confidence','evidence'],'候选墙');const start=checkPoint(point(v.start,'墙起点')),end=checkPoint(point(v.end,'墙终点'));if(dist(start,end)<DIST_EPS)throw new RangeError('候选墙长度为零');return {id:named(v,'墙'),start,end,kind:choice(v.kind??'unknown',['unknown','external','internal'],'墙类别'),...metadata(v),...(v.layer!==undefined?{layer:text(v.layer,'图层',240,true)}:{})};});
  const wm=new Map(walls.map(w=>[w.id,w]));
  const spaces=array(input.spaces??[],'候选房间',100).map(v=>{keys(v,['id','name','polygon','kind','selected','confidence','evidence'],'候选房间');return {id:named(v,'房间'),name:text(v.name??v.id,'房间名称',160),polygon:polygon(v.polygon,'房间轮廓').map(checkPoint),kind:choice(v.kind??'other',SPACE_KINDS,'房间用途'),...metadata(v)};});
  const openings=array(input.openings??[],'候选门窗',200).map(v=>{keys(v,['id','wallId','kind','offset','width','selected','confidence','evidence'],'候选门窗');const wallId=id(v.wallId,'门窗宿主'),wall=wm.get(wallId);if(!wall)throw new RangeError('门窗宿主墙不存在');const offset=num(v.offset,'洞口偏移',0),width=num(v.width,'洞口宽度',Number.MIN_VALUE);if(offset+width>dist(wall.start,wall.end)+1e-6)throw new RangeError('候选洞口超出宿主墙');return {id:named(v,'门窗'),wallId,kind:choice(v.kind,['door','window'],'洞口类别'),offset,width,...metadata(v)};});
  const outline=input.outline?.length?polygon(input.outline,'楼板边界').map(checkPoint):[];
  const diagnostics=array(input.diagnostics??[],'诊断',100).map(v=>{keys(v,['code','message'],'诊断');return {code:id(v.code,'诊断代码'),message:text(v.message,'诊断内容',1200)};});
  const r=input.recognition??{status:'manual',executed:false};keys(r,['status','executed','provider','model','requestId','sourceSHA256'],'识别记录');
  const recognition={status:choice(r.status,['manual','dxf','candidate','unreadable','not-a-plan','unconfigured','failed'],'识别状态'),executed:bool(r.executed,'识别执行')};
  for(const field of ['provider','model','requestId'])if(r[field]!==undefined&&r[field]!==null)recognition[field]=text(r[field],field,180);
  if(r.sourceSHA256!==undefined){recognition.sourceSHA256=sha(r.sourceSHA256,'识别来源摘要');if(r.sourceSHA256!==source.sha256)throw new RangeError('识别记录与源图摘要不匹配');}
  if(JSON.stringify(input).length>350000)throw new RangeError('草图候选超过 350 KB');
  return {format:SKETCH_CANDIDATE_FORMAT,version:1,source,coordinates,walls,spaces,openings,outline,diagnostics,recognition};
}

/** Only explicit units or a user-confirmed known segment establish scale. */
export function calibrateSketchCandidate(input,calibration){
  const c=normalizeSketchCandidate(input);keys(calibration,['unit','start','end','metres','confirmed'],'比例确认');
  if(calibration.confirmed!==true)throw new RangeError('请明确确认比例或已知长度');
  if(calibration.unit!==undefined){if(c.coordinates==='image-pixels-top-left')throw new RangeError('像素草图须使用图上两点和实际长度定标');if(['start','end','metres'].some(k=>calibration[k]!==undefined))throw new RangeError('只能选择一种比例确认方法');const unit=choice(calibration.unit,Object.keys(UNITS),'确认单位');return {method:'unit',unit,metresPerUnit:UNITS[unit],confirmed:true};}
  const start=point(calibration.start,'定标起点'),end=point(calibration.end,'定标终点'),d=dist(start,end),metres=num(calibration.metres,'实际长度（米）',.001,10000);
  if(d<1e-8)throw new RangeError('定标两点不能重合');
  if(c.coordinates==='image-pixels-top-left'&&[start,end].some(p=>p[0]<0||p[1]<0||p[0]>c.source.width||p[1]>c.source.height))throw new RangeError('定标点超出图像范围');
  const scale=metres/d;if(scale<1e-9||scale>1e5)throw new RangeError('定标比例超出范围');
  return {method:'segment',start,end,metres,sourceDistance:d,metresPerUnit:scale,confirmed:true};
}

/** Bounded ASCII DXF: supported lines stay unselected until their role is reviewed.
 * Curves, OCS, 3D coordinates and blocks are reported, never silently flattened.
 */
export function parseSketchDXF(raw,{name='sketch.dxf',sha256,unit}={}){
  if(typeof raw!=='string'||new TextEncoder().encode(raw).length>SKETCH_MAX_DXF_BYTES||raw.includes('\0'))throw new RangeError('DXF 须为不超过 1 MiB 的 ASCII 文本文件');
  const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/);while(lines.length&&!lines.at(-1).trim())lines.pop();if(lines.length%2)throw new RangeError('DXF 组码和值未成对');
  const pairs=[];for(let i=0;i<lines.length;i+=2){const token=lines[i].trim();if(!/^-?\d+$/.test(token))throw new RangeError('DXF 组码无效，行 '+(i+1));pairs.push([Number(token),lines[i+1].trim()]);}
  if(!pairs.some(([code,value])=>code===0&&value==='EOF'))throw new RangeError('DXF 缺少 EOF，文件可能不完整');
  let section='',detected='unknown',walls=[],diagnostics=[],count=0;const unsupported=new Map();
  const report=(kind)=>unsupported.set(kind,(unsupported.get(kind)||0)+1);
  const get=(record,code,fallback)=>{const p=record.find(v=>v[0]===code);if(!p)return fallback;const value=Number(p[1]);if(!p[1]||!Number.isFinite(value))throw new RangeError('DXF 数值无效，组码 '+code);return value;};
  const add=(a,b,layer)=>{if(dist(a,b)<DIST_EPS){report('zero-length');return;}if(walls.length>=400)throw new RangeError('DXF 支持的候选线段超过 400，请按楼层或图层拆分');walls.push({id:'dxf-wall-'+(++count),start:a,end:b,kind:'unknown',selected:false,layer,evidence:'DXF 原始线段；是否墙中心线及内外墙类别须人工确认。'});};
  for(let i=0;i<pairs.length;){const [code,value]=pairs[i];
    if(code===0&&value==='SECTION'){if(pairs[i+1]?.[0]!==2)throw new RangeError('DXF SECTION 缺少名称');section=pairs[i+1][1];i+=2;continue;}
    if(code===0&&value==='ENDSEC'){section='';i++;continue;}
    if(section==='HEADER'&&code===9&&value==='$INSUNITS'){const n=Number(pairs[i+1]?.[1]);detected=({1:'in',2:'ft',4:'mm',5:'cm',6:'m'})[n]??'unknown';i++;continue;}
    if(section!=='ENTITIES'||code!==0){i++;continue;}
    let j=i+1;while(j<pairs.length&&pairs[j][0]!==0)j++;const record=pairs.slice(i+1,j);i=j;
    const layer=record.find(p=>p[0]===8)?.[1]??'0';if(layer.length>240)throw new RangeError('DXF 图层名称过长');
    if(!['LINE','LWPOLYLINE'].includes(value)){report(value);continue;}
    if(Math.abs(get(record,210,0))>1e-12||Math.abs(get(record,220,0))>1e-12||Math.abs(get(record,230,1)-1)>1e-12){report(value+'-nonplanar-ocs');continue;}
    if(value==='LINE'){
      if(Math.abs(get(record,30,0))>1e-9||Math.abs(get(record,31,0))>1e-9){report('LINE-3D');continue;}
      const a=[get(record,10,NaN),get(record,20,NaN)],b=[get(record,11,NaN),get(record,21,NaN)];point(a,'DXF LINE');point(b,'DXF LINE');add(a,b,layer);
    }else{
      const bulges=record.filter(([k])=>k===42).map(([,v])=>{if(!v||!Number.isFinite(Number(v)))throw new RangeError('DXF bulge 数值无效');return Number(v);});
      if(Math.abs(get(record,38,0))>1e-9||Math.abs(get(record,39,0))>1e-9||bulges.some(v=>Math.abs(v)>1e-12)){report('LWPOLYLINE-curved-or-3D');continue;}
      if(record.some(([k,v])=>[40,41,43].includes(k)&&Number(v)!==0))report('LWPOLYLINE-width-not-wall-thickness');
      const vertices=[];let current=null;for(const [k,v]of record){if(k===10){if(current)vertices.push(current);current=[Number(v),NaN];}if(k===20){if(!current)throw new RangeError('DXF LWPOLYLINE 顶点次序无效');current[1]=Number(v);}}
      if(current)vertices.push(current);if(vertices.length<2)throw new RangeError('DXF LWPOLYLINE 顶点不足');vertices.forEach(p=>point(p,'DXF 多段线'));const declared=get(record,90,vertices.length);if(declared!==vertices.length)throw new RangeError('DXF LWPOLYLINE 顶点数量不一致');
      for(let k=1;k<vertices.length;k++)add(vertices[k-1],vertices[k],layer);if(get(record,70,0)&1)add(vertices.at(-1),vertices[0],layer);
    }
  }
  for(const [kind,n]of unsupported)diagnostics.push({code:'unsupported-entity',message:`${kind}：${n} 项未转换；请在 CAD 中拆解、改用支持的平面直线实体或手工补充。`});
  if(unsupported.size>80)throw new RangeError('DXF 不支持的实体类型过多');
  if(!walls.length)throw new RangeError('DXF 没有可转换的平面 LINE/LWPOLYLINE 直线；未生成替代模型。'+diagnostics.slice(0,5).map(x=>x.message).join(' '));
  const points=walls.flatMap(w=>[w.start,w.end]),min=[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1]))],max=[Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
  const units=unit===undefined?detected:choice(unit,Object.keys(UNITS),'DXF 指定单位');
  diagnostics.unshift({code:'select-wall-lines',message:'线段已保留原坐标，尚未认定为墙。请选择墙中心线图层或逐线选择，并确认内外墙类别。'});
  if(units==='unknown')diagnostics.push({code:'units-missing',message:'DXF 未提供受支持的 INSUNITS；请明确单位或用已知线段长度定标。'});
  return normalizeSketchCandidate({format:SKETCH_CANDIDATE_FORMAT,version:1,source:{name,mime:'application/dxf',sha256,width:Math.max(max[0]-min[0],1e-8),height:Math.max(max[1]-min[1],1e-8),units,bounds:{min,max}},coordinates:'cad-xy',walls,spaces:[],openings:[],outline:[],diagnostics,recognition:{status:'dxf',executed:false,sourceSHA256:sha256}});
}

/** Conversion creates only reviewed geometry; no structural system or MEP is guessed. */
export function createBuildingFromSketch(input,options){
  const c=normalizeSketchCandidate(input);keys(options,['name','calibration','levelHeight','wallThickness','slabThickness','geometryConfirmed','openingHeights'],'建模确认');
  if(options.geometryConfirmed!==true)throw new RangeError('请先检查叠加候选并明确确认几何');
  const calibration=calibrateSketchCandidate(c,options.calibration),scale=calibration.metresPerUnit;
  const levelHeight=num(options.levelHeight,'确认层高（米）',2,20),wallThickness=num(options.wallThickness,'确认墙厚（米）',.05,1.5),slabThickness=num(options.slabThickness,'确认板厚（米）',.05,1.5);
  if(slabThickness>=levelHeight-.5)throw new RangeError('板厚与层高不符');
  const selected=c.walls.filter(w=>w.selected);if(!selected.length)throw new RangeError('请至少选择一条实际墙线，未生成模板建筑');
  if(selected.some(w=>w.kind==='unknown'))throw new RangeError('选中墙的内墙／外墙类别尚未确认');
  const wm=new Map(selected.map(w=>[w.id,w])),spaces=c.spaces.filter(s=>s.selected),openings=c.openings.filter(o=>o.selected);
  if(openings.some(o=>!wm.has(o.wallId)))throw new RangeError('选中门窗的宿主墙未选择');
  const convert=p=>[p[0]*scale,(c.coordinates==='image-pixels-top-left'?-p[1]:p[1])*scale];
  const points=[...selected.flatMap(w=>[w.start,w.end]),...spaces.flatMap(s=>s.polygon),...c.outline].map(convert),min=[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1]))],max=[Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
  const pad=wallThickness/2+.01,convertLocal=p=>{const q=convert(p);return [q[0]-min[0]+pad,q[1]-min[1]+pad];};
  const width=Math.max(2,max[0]-min[0]+2*pad),depth=Math.max(2,max[1]-min[1]+2*pad);if(width>1000||depth>1000)throw new RangeError('定标后的建筑范围超过 1000 米，请核对单位');
  const suffix=c.source.sha256.slice(0,16),pid='sketch-'+suffix,bid='sketch-building',lid='sketch-level';
  const bim=emptyBimData(),a=emptyAuthoringData();bim.authoring=a;bim.suppressedDerivedIds=['slab-'+lid];
  const nodes=new Map(),wallMap=new Map(),seenLines=new Set(),objectMap=[];
  function node(p){const q=convertLocal(p),key=q.map(v=>v.toFixed(9)).join(',');if(nodes.has(key))return nodes.get(key);const nodeId='sketch-node-'+(nodes.size+1);nodes.set(key,nodeId);a.nodes.push({id:nodeId,name:'草图控制点 '+nodes.size,buildingId:bid,x:q[0],y:q[1],locked:false});return nodeId;}
  for(const w of selected){const from=node(w.start),to=node(w.end),key=[from,to].sort().join('|');if(seenLines.has(key))throw new RangeError('选中墙线重复，请删除重复的边线或反向线');seenLines.add(key);const wallId='sketch-wall-'+(a.walls.length+1);wallMap.set(w.id,wallId);a.walls.push({id:wallId,name:w.id,levelId:lid,startNodeId:from,endNodeId:to,thickness:wallThickness,heightMode:'level',height:levelHeight-slabThickness,kind:w.kind,typeId:null,materialId:null,locked:false,phase:'new'});objectMap.push({candidateId:w.id,objectId:wallId});}
  const oh=options.openingHeights??{};obj(oh,'门窗竖向尺寸');for(const key of Object.keys(oh))if(!openings.some(o=>o.id===key))throw new RangeError('门窗竖向尺寸引用未选中洞口 '+key);
  for(const o of openings){const dimensions=oh[o.id];if(!dimensions)throw new RangeError('请确认门窗 '+o.id+' 的高度和窗台高度');keys(dimensions,['height','sill'],'门窗竖向尺寸');const height=num(dimensions.height,'洞口高度',.2,20),sill=num(dimensions.sill,'窗台高度',0,20);const objectId='sketch-opening-'+(a.openings.length+1);a.openings.push({id:objectId,name:o.id,wallId:wallMap.get(o.wallId),kind:o.kind,anchor:'start',offset:o.offset*scale,width:o.width*scale,height,sill,typeId:null,materialId:null,locked:false,phase:'new'});objectMap.push({candidateId:o.id,objectId});}
  for(const s of spaces){const objectId='sketch-room-'+(a.rooms.length+1),profile=s.polygon.map(convertLocal);a.rooms.push({id:objectId,name:s.name,levelId:lid,kind:s.kind,profile,holes:[],typeId:null,materialId:null,locked:false,phase:'new'});objectMap.push({candidateId:s.id,objectId});}
  if(c.outline.length)a.slabs.push({id:'sketch-slab',name:'已确认草图楼板边界',levelId:lid,category:'slab',profile:c.outline.map(convertLocal),holes:[],z:-slabThickness,attachment:'fixed',thickness:slabThickness,typeId:null,materialId:null,locked:false,phase:'new',replacesDerivedId:null});
  const notes=['源图候选与比例已由操作者确认；识别置信度不作为几何或工程验收。','场地矩形仅为导入对象的显示包围范围，非测绘红线；真北、退界和规划指标尚未确认。','项目阈值仅供现有编辑器容纳导入草案，不作为法规或项目设计依据。','只建立所选单层墙、房间及明确洞口；结构、机电、材料、造价与工程设计条件尚待补充。'];
  if(!c.outline.length)notes.push('尚无经确认的楼板外轮廓，自动矩形楼板已抑制，未生成替代板。');
  const p={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:pid,name:text(options.name??c.source.name.replace(/\.[^.]+$/,'')+' · 草图建模','项目名',160),revision:1,
    brief:{use:'other',intent:'从来源草图的已确认几何建立可继续编辑的单层模型。',location:'场地、地域与工程条件待确认'},
    site:{id:'sketch-site',name:'导入几何显示范围（非用地红线）',width,depth,northDegrees:0,setbacks:{north:0,south:0,east:0,west:0}},
    buildings:[{id:bid,name:'已确认草图几何',x:0,y:0,width,depth,locked:false}],levels:[{id:lid,name:'草图所示楼层',buildingId:bid,elevation:0,height:levelHeight,slabThickness,locked:false}],spaces:[],walls:[],openings:[],program:[],
    constraints:{maxHeight:500,maxFloorAreaRatio:50,maxCoverage:1,minCorridorWidth:.5},appearance:{wall:'#d9d4c9',roof:'#7a8588',glazing:'#9fb8bc',accent:'#b56e4b'},
    provenance:{kind:'confirmed-sketch-intake',reference:'sha256:'+c.source.sha256,note:notes.join('\n'),geometryReviewed:false},
    issues:notes.slice(1).map((note,i)=>({id:'sketch-review-'+(i+1),title:['场地与规划条件待确认','项目检查阈值待确认','专业设计与材料条件待补齐','楼板轮廓待确认'][i]??'草图待核验',discipline:'建筑',status:'open',note,objectIds:[]})),versions:[],
    designRuns:[{kind:'sketch-intake',version:SKETCH_INTAKE_VERSION,source:c.source,recognition:c.recognition,calibration,confirmedInputs:{levelHeight,wallThickness,slabThickness,geometryConfirmed:true,openingHeights:oh},sourceCoordinates:c.coordinates,localTransform:{metresPerUnit:scale,flipY:c.coordinates==='image-pixels-top-left',offset:[-min[0]+pad,-min[1]+pad]},objectMap,candidate:c,engineeringApproved:false}],bim};
  return normalizeBuildingProject(p);
}
