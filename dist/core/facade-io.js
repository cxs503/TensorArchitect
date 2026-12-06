import { DEFAULT_SCENE, SCENE_ENGINE_VERSION, normalizeScene, sceneKey, sceneSurfaces, alignBaseline } from './facade-scene.js';
import { parseProject } from './project.js';
import { normalizeAppearance, normalizeDesignState, normalizeDesignHistory, compositionMetrics } from './design-agent.js';

const FORMAT='tensorarchitect-facade-project';
const MAX_PROJECT_BYTES=8*1024*1024,MAX_CSV_BYTES=1024*1024,MAX_SAVED=30;
const encoder=new TextEncoder();
const SHADE_FIELDS=['overhang','leftFin','rightFin'];
const CSV_COLUMNS=['id','name','u','v','width','height','glassSHGC','overhang','leftFin','rightFin','locked'];
const DIMENSIONS=new Set(['u','v','width','height','overhang','leftFin','rightFin']);
const clone=value=>JSON.parse(JSON.stringify(value));
const esc=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fixed=(value,digits=4)=>Number.isFinite(value)?String(Number(value.toFixed(digits))):'未计算';
const rawNumber=value=>Object.is(value,-0)?'0':String(value);
const dateNow=()=>new Date().toISOString();
const uid=prefix=>prefix+'-'+globalThis.crypto.randomUUID();

function object(value,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+'必须是普通对象。');
  return value;
}
function safeTree(value,depth=0){
  if(depth>24)throw new RangeError('文件数据嵌套过深。');
  if(typeof value==='number'&&!Number.isFinite(value))throw new TypeError('数据包含非有限数值。');
  if(['function','symbol','bigint','undefined'].includes(typeof value))throw new TypeError('数据包含不支持的类型。');
  if(value&&typeof value==='object'){
    if(!Array.isArray(value))object(value,'数据');
    for(const [key,child] of Object.entries(value)){
      if(['__proto__','constructor','prototype'].includes(key))throw new TypeError('数据包含不允许的属性。');
      safeTree(child,depth+1);
    }
  }
}
function boundedText(value,label,max=160,allowEmpty=false){
  if(typeof value!=='string'||value.length>max||(!allowEmpty&&!value.trim()))throw new TypeError(label+'必须是 '+(allowEmpty?'0':'1')+'–'+max+' 字符文本。');
  return value.trim();
}
function identifier(value,label){
  const s=boundedText(value,label,100);
  if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s))throw new TypeError(label+'格式不正确。');
  return s;
}
function timestamp(value,label){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw new TypeError(label+'必须为 UTC ISO 日期时间。');
  const normalized=new Date(value).toISOString(),expected=value.replace(/(?:\.(\d{1,3}))?Z$/,(_,digits)=>'.'+(digits??'').padEnd(3,'0')+'Z');
  if(normalized!==expected)throw new RangeError(label+'日期时间不存在。');
  return normalized;
}
function withinBytes(text,max,label){
  if(typeof text!=='string')throw new TypeError(label+'必须为文本。');
  if(text.length>max||encoder.encode(text).byteLength>max)throw new RangeError(label+'超过 '+Math.round(max/1024/1024)+' MB 限制。');
}
function canonical(value){
  safeTree(value);
  const encode=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(encode).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+encode(v[k])).join(',')+'}';
  return encode(value);
}
const canonicalFile=value=>canonical(value)+'\n';
async function digest(value){
  if(!globalThis.crypto?.subtle)throw new Error('交付清单需要安全上下文中的 Web Crypto SHA-256，请使用 HTTPS 或 localhost。');
  const bytes=typeof value==='string'?encoder.encode(value):value;
  const hash=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}

export function validateFacadeProject(input){
  object(input,'项目');safeTree(input);
  if(input.format!==FORMAT||input.schemaVersion!==2)throw new RangeError('请选择 v0.2 立面项目；v0.1 需使用显式迁移入口。');
  if(!Array.isArray(input.saved)||input.saved.length>MAX_SAVED)throw new RangeError('已保存方案须为数组，最多 '+MAX_SAVED+' 项。');
  const seen=new Set(),saved=input.saved.map((entry,i)=>{
    object(entry,'已保存方案');
    const id=identifier(entry.id,'方案 ID');
    if(seen.has(id))throw new RangeError('已保存方案 ID 重复。');seen.add(id);
    const scene=normalizeScene(entry.scene);
    return {id,name:boundedText(entry.name,'方案名称'),scene,design:normalizeDesignState(entry.design,scene),createdAt:timestamp(entry.createdAt,'方案时间')};
  });
  const current=normalizeScene(input.current),baseline=normalizeScene(input.baseline);
  const out={format:FORMAT,schemaVersion:2,id:identifier(input.id,'项目 ID'),name:boundedText(input.name,'项目名称'),current,baseline,
    currentDesign:normalizeDesignState(input.currentDesign,current),baselineDesign:normalizeDesignState(input.baselineDesign,baseline),
    saved,designRuns:normalizeDesignHistory(input.designRuns),updatedAt:timestamp(input.updatedAt,'项目时间')};
  withinBytes(JSON.stringify(out),MAX_PROJECT_BYTES,'项目文件');
  return out;
}
export function createFacadeProject(scene=DEFAULT_SCENE){
  const current=normalizeScene(scene);
  return validateFacadeProject({format:FORMAT,schemaVersion:2,id:uid('project'),name:current.name,current,baseline:clone(current),saved:[],updatedAt:dateNow()});
}
export function parseFacadeProject(text){
  withinBytes(text,MAX_PROJECT_BYTES,'项目文件');
  let parsed;try{parsed=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new SyntaxError('项目文件不是有效 JSON。');}
  return validateFacadeProject(parsed);
}
export function serializeFacadeProject(project){return JSON.stringify(validateFacadeProject(project),null,2)+'\n';}

/** Explicit, lossy migration of one legacy repeated facade; never a real-survey import. */
export function migrateLegacyProject(text){
  const old=parseProject(text),face=old.current.targetFacade,baseAzimuth={N:0,E:90,S:180,W:270}[face];
  const migrate=model=>{
    const s=clone(DEFAULT_SCENE),width=['N','S'].includes(face)?model.width:model.depth,bays=Math.ceil(width/4.5);
    if(bays*model.floors>48)throw new RangeError('旧模型的目标立面有 '+bays*model.floors+' 扇窗，超过 v0.2 的 48 窗上限；请先拆分，迁移不会丢弃窗。');
    const bay=width/bays,ww=bay*model.wwr[face]/.7,wh=model.floorHeight*.7,sill=model.floorHeight*.2;
    const azimuth=(baseAzimuth+model.rotation+360)%360,a=azimuth*Math.PI/180,r=model.rotation*Math.PI/180;
    const nx={N:0,E:1,S:0,W:-1}[face],nz={N:1,E:0,S:-1,W:0}[face];
    const cx=nx*model.width/2,cz=nz*model.depth/2;
    s.id='legacy-'+face;s.name=model.name+' · '+face+' 立面迁移';s.revision=1;
    s.facade={id:'F-'+face,name:face+' 立面',width,height:model.floors*model.floorHeight,azimuth,origin:{x:cx*Math.cos(r)+cz*Math.sin(r)+Math.cos(a)*width/2,y:0,z:-cx*Math.sin(r)+cz*Math.cos(r)-Math.sin(a)*width/2}};
    s.location={latitude:model.latitude,longitude:model.longitude,timezone:model.timezone};
    s.scenario={year:model.year,month:model.month,day:model.day,startHour:6,endHour:18,stepMinutes:15,dni:700};
    s.windows=[];
    for(let floor=0;floor<model.floors;floor++)for(let b=0;b<bays;b++)s.windows.push({id:'W-'+(floor+1)+'-'+(b+1),name:(floor+1)+' 层 '+(b+1)+' 号窗',u:b*bay+(bay-ww)/2,v:floor*model.floorHeight+sill,width:ww,height:wh,glassSHGC:model.glassSHGC,overhang:model.overhang[face],leftFin:model.fin[face],rightFin:model.fin[face],locked:false});
    s.obstacles=[];s.constraints.maxProjection=model.maxProjection;s.constraints.catalogue=[...new Set([0,...s.constraints.catalogue.filter(v=>v<=model.maxProjection),model.maxProjection])].sort((a,b)=>a-b);
    s.provenance={kind:'legacy-migration',reference:'v0.1 参数化模板的 '+face+' 立面',note:'由窗墙比和重复单元显式换算；未导入真实 CAD/BIM；无邻楼；旧采光指标不可迁移为天空可见比例。',geometryReviewed:false};
    return normalizeScene(s);
  };
  const project=createFacadeProject(migrate(old.current));
  project.name=old.name;project.baseline=migrate(old.baseline);
  project.saved=old.saved.map((entry,i)=>({id:'legacy-saved-'+(i+1),name:entry.name,scene:migrate(entry.model),createdAt:dateNow()}));
  return {project:validateFacadeProject(project),warnings:[
    '仅迁移当前选择的 '+face+' 立面；其他三面、屋顶和内部空间不进入 v0.2 场景。',
    '窗尺寸由 v0.1 重复窗单元和窗墙比公式换算，不是 CAD/BIM 或实测尺寸；尺寸复核状态已设为未复核。',
    '旧水平遮阳与两侧相同翼板被转换成逐窗尺寸；未带入周边建筑或其他立面的遮挡。',
    '工况显式设为旧模型设计日期 06:00–18:00、15 分钟、DNI 700 W/m²；结果必须重新计算。',
    '玻璃可见光透射比、房间深度、旧采光阈值及搜索锁定不对应 v0.2 指标；天空可见比例阈值采用 v0.2 默认值。',
    '基准与历史方案仅作为遮阳尺寸来源；比较时须在当前几何、材料、位置、工况和外部环境中重新计算。'
  ]};
}

function csvCell(value){
  const s=String(value??'');
  return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
}
function csvRows(rows){return rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';}
function readCSV(source){
  withinBytes(source,MAX_CSV_BYTES,'CSV 文件');
  const text=source.replace(/^\uFEFF/,''),rows=[];let row=[],cell='',quoted=false,closed=false,started=false;
  const endCell=()=>{row.push(cell);cell='';closed=false;started=false;};
  const endRow=()=>{endCell();if(row.some(x=>x.trim()!==''))rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
    if(closed&&c!==','&&c!=='\r'&&c!=='\n')throw new SyntaxError('CSV 引号后只能跟逗号或换行。');
    if(c==='"'){if(started||cell)throw new SyntaxError('CSV 未正确引用包含引号的字段。');quoted=true;started=true;}
    else if(c===',')endCell();
    else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;endRow();}
    else{cell+=c;started=true;}
  }
  if(quoted)throw new SyntaxError('CSV 存在未闭合引号。');
  if(cell||row.length||closed)endRow();
  if(rows.length<2)throw new RangeError('CSV 必须有表头和至少一扇窗。');
  return rows;
}
export function windowCsvTemplate(scene=DEFAULT_SCENE){
  return csvRows([CSV_COLUMNS,...normalizeScene(scene).windows.map(w=>CSV_COLUMNS.map(k=>w[k]))]);
}
export function importWindowCSV(text,input,{units='m'}={}){
  if(!['m','mm'].includes(units))throw new RangeError('CSV 单位必须显式为 m 或 mm。');
  const scene=normalizeScene(input),rows=readCSV(text),headers=rows.shift().map(x=>x.trim());
  if(headers.length!==CSV_COLUMNS.length||new Set(headers).size!==headers.length||CSV_COLUMNS.some(k=>!headers.includes(k)))throw new RangeError('CSV 表头必须恰好包含：'+CSV_COLUMNS.join(','));
  if(rows.length>48)throw new RangeError('CSV 最多包含 48 扇窗。');
  const scale=units==='mm'?.001:1;
  scene.windows=rows.map((cells,index)=>{
    if(cells.length!==headers.length)throw new RangeError('CSV 第 '+(index+2)+' 行列数不一致。');
    const row=Object.fromEntries(headers.map((key,i)=>[key,cells[i]])),w={id:row.id.trim(),name:row.name.trim()};
    for(const key of CSV_COLUMNS.filter(k=>!['id','name','locked'].includes(k))){
      const raw=row[key].trim();
      if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)||!Number.isFinite(Number(raw)))throw new TypeError('CSV 第 '+(index+2)+' 行 '+key+' 必须填写有限数字。');
      w[key]=Number(raw)*(DIMENSIONS.has(key)?scale:1);
    }
    const lock=row.locked.trim().toLowerCase();
    if(!['true','false','1','0'].includes(lock))throw new TypeError('CSV 第 '+(index+2)+' 行 locked 只接受 true/false/1/0。');
    w.locked=lock==='true'||lock==='1';return w;
  });
  scene.revision++;scene.provenance={kind:'window-csv',reference:'逐窗尺寸 CSV（原始单位 '+units+'）',note:'替换窗对象；立面边界、原点、方位、材料以外的工况及外部遮挡体沿用导入前场景。导入不代表已完成专业复核。',geometryReviewed:false};
  return {scene:normalizeScene(scene),warnings:[
    '已按 '+units+' 读取 '+rows.length+' 扇窗；所有几何尺寸已统一为米，SHGC 与 locked 不作单位换算。',
    '当前立面边界、原点、方位、位置、工况和外部遮挡体保留；请核对它们与尺寸来源一致。',
    '窗 ID 用于基准匹配；新增或改名 ID 会使基准比较不完整。导入后尺寸复核状态已重置。'
  ]};
}

export function exportFacadeOBJ(input){
  const s=normalizeScene(input),surfaces=sceneSurfaces(s);
  const lines=['# TensorArchitect facade workbench '+SCENE_ENGINE_VERSION,'# units: metres','# axes: x east, y up, z north; azimuth clockwise from north',
    '# u is rightwards when viewed from outside; v is up; n is outward','# facade origin: '+[s.facade.origin.x,s.facade.origin.y,s.facade.origin.z].map(rawNumber).join(' '),
    '# facade azimuth degrees: '+rawNumber(s.facade.azimuth),'# Shared sceneSurfaces mesh: wall openings are cut out; glazing and shades have zero thickness.',
    '# Not a solid fabrication/BIM model; no material library, construction detail or interoperability approval.'];
  let offset=0;
  for(const face of surfaces){
    lines.push('# surface-id '+face.id+'; owner-id '+face.ownerId+'; kind '+face.kind,'g '+face.id.replace(/[^A-Za-z0-9_.:-]/g,'_'));
    for(const p of face.points)lines.push('v '+[p.x,p.y,p.z].map(rawNumber).join(' '));
    lines.push('f '+face.points.map((_,i)=>offset+i+1).join(' '));offset+=face.points.length;
  }
  return lines.join('\n')+'\n';
}

/** Local u/v elevation plus an actual n/v section cut through the first window centre. */
export function exportFacadeDXF(input){
  const s=normalizeScene(input),rows=[],layers=[['TA_FACADE',7],['TA_WINDOW',4],['TA_SHADE',3],['TA_CONTEXT_PROJECTION',8],['TA_SECTION',6],['TA_DIMENSION',2],['TA_NOTE',7]];
  const pair=(code,value)=>rows.push(String(code),String(value));
  let handle=16;
  const nextHandle=()=>pair(5,(handle++).toString(16).toUpperCase());
  pair(0,'SECTION');pair(2,'HEADER');pair(9,'$ACADVER');pair(1,'AC1021');pair(9,'$INSUNITS');pair(70,6);pair(9,'$MEASUREMENT');pair(70,1);pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'TABLES');pair(0,'TABLE');pair(2,'LAYER');pair(5,'1');pair(330,'0');pair(100,'AcDbSymbolTable');pair(70,layers.length);
  for(const [name,color] of layers){pair(0,'LAYER');nextHandle();pair(330,'1');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbLayerTableRecord');pair(2,name);pair(70,0);pair(62,color);pair(6,'CONTINUOUS');}
  pair(0,'ENDTAB');pair(0,'ENDSEC');pair(0,'SECTION');pair(2,'ENTITIES');
  const poly=(points,layer,closed=false)=>{
    pair(0,'LWPOLYLINE');nextHandle();pair(100,'AcDbEntity');pair(8,layer);pair(100,'AcDbPolyline');pair(90,points.length);pair(70,closed?1:0);
    for(const [x,y] of points){pair(10,rawNumber(x));pair(20,rawNumber(y));}
  };
  const text=(x,y,value,height=.16,layer='TA_NOTE')=>{
    pair(0,'TEXT');nextHandle();pair(100,'AcDbEntity');pair(8,layer);pair(100,'AcDbText');pair(10,rawNumber(x));pair(20,rawNumber(y));pair(30,0);pair(40,rawNumber(height));pair(1,String(value).replace(/[\r\n\u0000-\u001f]/g,' '));pair(100,'AcDbText');
  };
  const dim=(x0,y0,x1,y1,label)=>{
    poly([[x0,y0],[x1,y1]],'TA_DIMENSION');
    const tick=Math.max(.05,Math.min(s.facade.width,s.facade.height)*.008);
    for(const [x,y] of [[x0,y0],[x1,y1]])poly([[x-tick,y-tick],[x+tick,y+tick]],'TA_DIMENSION');
    text((x0+x1)/2+.04,(y0+y1)/2+.08,label,.14,'TA_DIMENSION');
  };
  const f=s.facade,pad=Math.max(.6,f.width*.05),cutWindow=s.windows[0],cut=cutWindow.u+cutWindow.width/2,sectionX=f.width+pad*4;
  text(0,f.height+pad,'ELEVATION '+f.id+' | local u/v | units m',.24);
  poly([[0,0],[f.width,0],[f.width,f.height],[0,f.height]],'TA_FACADE',true);
  for(const w of s.windows){
    poly([[w.u,w.v],[w.u+w.width,w.v],[w.u+w.width,w.v+w.height],[w.u,w.v+w.height]],'TA_WINDOW',true);
    text(w.u+.06,w.v+w.height/2,w.id,.18);
    dim(w.u,w.v-.19,w.u+w.width,w.v-.19,fixed(w.width,5)+' m');
    dim(w.u+w.width+.13,w.v,w.u+w.width+.13,w.v+w.height,fixed(w.height,5)+' m');
    if(w.overhang)poly([[w.u,w.v+w.height],[w.u+w.width,w.v+w.height]],'TA_SHADE');
    if(w.leftFin)poly([[w.u,w.v],[w.u,w.v+w.height]],'TA_SHADE');
    if(w.rightFin)poly([[w.u+w.width,w.v],[w.u+w.width,w.v+w.height]],'TA_SHADE');
    text(w.u,w.v-.43,'OH/LF/RF '+[w.overhang,w.leftFin,w.rightFin].map(v=>fixed(v,5)).join('/')+' m',.12);
  }
  for(const b of s.obstacles){
    poly([[b.u,b.v],[b.u+b.width,b.v],[b.u+b.width,b.v+b.height],[b.u,b.v+b.height]],'TA_CONTEXT_PROJECTION',true);
    text(b.u,b.v+b.height+.15,b.id+' projection; n='+fixed(b.n)+' depth='+fixed(b.depth)+' m',.14);
  }
  dim(0,-pad,f.width,-pad,fixed(f.width,5)+' m overall');
  dim(-pad,0,-pad,f.height,fixed(f.height,5)+' m overall');
  poly([[cut,-.1],[cut,f.height+.1]],'TA_SECTION');text(cut+.1,f.height+.2,'A',.18);
  text(sectionX,f.height+pad,'SECTION A-A | u='+fixed(cut,5)+' m | n/v; n outward',.22);
  // Intersections use the same localPoints as the 3D mesh, including neighbours/context.
  const segments=new Set();
  for(const surface of sceneSurfaces(s)){
    const pts=surface.localPoints,intersections=[];
    if(pts.every(p=>Math.abs(p.u-cut)<1e-9)){
      poly(pts.map(p=>[sectionX+p.n,p.v]),'TA_SECTION',true);
      continue;
    }
    for(let i=0;i<pts.length;i++){
      const p=pts[i],q=pts[(i+1)%pts.length],dp=p.u-cut,dq=q.u-cut;
      if(Math.abs(dp)<1e-9)intersections.push([p.n,p.v]);
      if(dp*dq<0){const t=dp/(dp-dq);intersections.push([p.n+t*(q.n-p.n),p.v+t*(q.v-p.v)]);}
    }
    const unique=intersections.filter((p,i,a)=>a.findIndex(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<1e-9)===i);
    if(unique.length<2)continue;
    const ordered=unique.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    const key=JSON.stringify([ordered[0],ordered.at(-1)]);
    if(segments.has(key))continue;segments.add(key);
    poly([ordered[0],ordered.at(-1)].map(([n,v])=>[sectionX+n,v]),'TA_SECTION');
  }
  if(cutWindow.overhang>0)dim(sectionX,cutWindow.v+cutWindow.height+.3,sectionX+cutWindow.overhang,cutWindow.v+cutWindow.height+.3,fixed(cutWindow.overhang,5)+' m OH '+cutWindow.id);
  dim(sectionX-.3,cutWindow.v,sectionX-.3,cutWindow.v+cutWindow.height,fixed(cutWindow.height,5)+' m '+cutWindow.id);
  text(0,-pad-.45,'Dimensions are editable line/text annotations, not associative CAD DIMENSION entities.',.15);
  text(0,-pad-.7,'Elevation context is a projection; section includes only surfaces intersecting u='+fixed(cut,5)+' m. Zero-thickness shades.',.15);
  text(0,-pad-.95,'World origin (E,up,N): '+[f.origin.x,f.origin.y,f.origin.z].map(v=>fixed(v,6)).join(', ')+' m; facade azimuth '+fixed(f.azimuth)+' deg.',.15);
  text(0,-pad-1.2,'No structural details; no DWG/IFC semantics; professional software acceptance is not asserted.',.15);
  pair(0,'ENDSEC');pair(0,'EOF');return rows.join('\n')+'\n';
}

export function exportFacadeSVG(input){
  const s=normalizeScene(input),f=s.facade,W=1100,H=780,pad=100,scale=Math.min((W-2*pad)/f.width,(H-260)/f.height),left=(W-f.width*scale)/2,bottom=H-145;
  const x=u=>left+u*scale,y=v=>bottom-v*scale;
  const line=(u0,v0,u1,v1,color='#497079',dash='')=>'<line x1="'+fixed(x(u0))+'" y1="'+fixed(y(v0))+'" x2="'+fixed(x(u1))+'" y2="'+fixed(y(v1))+'" stroke="'+color+'" stroke-width="1.5"'+(dash?' stroke-dasharray="'+dash+'"':'')+'/>';
  const text=(px,py,value,size=13,anchor='middle')=>'<text x="'+fixed(px)+'" y="'+fixed(py)+'" text-anchor="'+anchor+'" font-size="'+size+'">'+esc(value)+'</text>';
  const parts=['<?xml version="1.0" encoding="UTF-8"?>','<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" aria-labelledby="title desc">',
    '<title id="title">'+esc(s.name)+' · 尺寸立面</title><desc id="desc">从室外正对立面；u 向右、v 向上，尺寸单位米。外挑以标注给出，外部遮挡体以虚线投影表示。此图不表示施工构造。</desc>',
    '<rect width="1100" height="780" fill="#f5f8f8"/><g font-family="sans-serif" fill="#173f47">',
    text(44,42,s.name,23,'start'),text(44,68,f.id+' · '+f.name+' · 方位 '+fixed(f.azimuth)+'° · 局部立面 u/v · m',14,'start'),
    '<rect x="'+fixed(x(0))+'" y="'+fixed(y(f.height))+'" width="'+fixed(f.width*scale)+'" height="'+fixed(f.height*scale)+'" fill="#e4ecec" stroke="#315a63" stroke-width="2"/>'];
  for(const b of s.obstacles){
    // Clip context projection to the elevation viewport; the original extent remains in the JSON/OBJ/DXF.
    const u0=Math.max(0,b.u),u1=Math.min(f.width,b.u+b.width),v0=Math.max(0,b.v),v1=Math.min(f.height,b.v+b.height);
    if(u1>u0&&v1>v0)parts.push('<rect x="'+fixed(x(u0))+'" y="'+fixed(y(v1))+'" width="'+fixed((u1-u0)*scale)+'" height="'+fixed((v1-v0)*scale)+'" fill="none" stroke="#8a818f" stroke-dasharray="6 4"/>',text(x((u0+u1)/2),y(v1)+14,b.id+' 投影',11));
  }
  for(const w of s.windows){
    parts.push('<rect data-window-id="'+esc(w.id)+'" x="'+fixed(x(w.u))+'" y="'+fixed(y(w.v+w.height))+'" width="'+fixed(w.width*scale)+'" height="'+fixed(w.height*scale)+'" fill="#c2e1eb" stroke="#3b7b8a" stroke-width="1.6"/>',
      text(x(w.u+w.width/2),y(w.v+w.height/2)-7,w.id,13),
      text(x(w.u+w.width/2),y(w.v+w.height/2)+11,fixed(w.width,5)+' × '+fixed(w.height,5)+' m',11),
      text(x(w.u+w.width/2),y(w.v)-8,'OH/L/R '+[w.overhang,w.leftFin,w.rightFin].map(v=>fixed(v,5)).join('/')+' m',9));
    if(w.overhang)parts.push(line(w.u,w.v+w.height,w.u+w.width,w.v+w.height,'#229885'));
    if(w.leftFin)parts.push(line(w.u,w.v,w.u,w.v+w.height,'#229885'));
    if(w.rightFin)parts.push(line(w.u+w.width,w.v,w.u+w.width,w.v+w.height,'#229885'));
  }
  const dy=bottom+28,dx=left-30;
  parts.push('<path d="M'+fixed(left)+' '+fixed(dy-6)+'v12 M'+fixed(left)+' '+fixed(dy)+'h'+fixed(f.width*scale)+' M'+fixed(x(f.width))+' '+fixed(dy-6)+'v12" fill="none" stroke="#315a63"/>',
    text(left+f.width*scale/2,dy+22,fixed(f.width,5)+' m',14),
    '<path d="M'+fixed(dx-6)+' '+fixed(bottom)+'h12 M'+fixed(dx)+' '+fixed(bottom)+'v-'+fixed(f.height*scale)+' M'+fixed(dx-6)+' '+fixed(y(f.height))+'h12" fill="none" stroke="#315a63"/>',
    text(dx-8,y(f.height/2),fixed(f.height,5)+' m',13,'end'),
    text(44,H-56,'OH/L/R = 水平遮阳 / 左翼板 / 右翼板外挑；窗宽高按输入尺寸标注。',13,'start'),
    text(44,H-32,'零厚度设计面；不含节点、连接、构造与专业验收。外部遮挡投影裁切到立面范围。',12,'start'),'</g></svg>');
  return parts.join('\n')+'\n';
}

/** Proportional elevation from actual editable apertures; finish graphics are not new physical geometry. */
export function exportDesignSVG(input,appearanceInput){
  const scene=normalizeScene(input),appearance=normalizeAppearance(appearanceInput,scene),f=scene.facade;
  const W=1100,H=760,pad=90,scale=Math.min((W-2*pad)/f.width,460/f.height),left=(W-f.width*scale)/2,bottom=580;
  const x=u=>left+u*scale,y=v=>bottom-v*scale;
  const text=(px,py,value,size=13,anchor='start')=>'<text x="'+fixed(px)+'" y="'+fixed(py)+'" font-size="'+size+'" text-anchor="'+anchor+'">'+esc(value)+'</text>';
  const line=(u0,v0,u1,v1,color,width=1,opacity=1)=>'<line x1="'+fixed(x(u0))+'" y1="'+fixed(y(v0))+'" x2="'+fixed(x(u1))+'" y2="'+fixed(y(v1))+'" stroke="'+color+'" stroke-width="'+width+'" opacity="'+opacity+'"/>';
  const accentIds=new Set(appearance.accentWindowIds),metrics=compositionMetrics(scene);
  const parts=['<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(scene.name)+' · 设计立面">',
    '<title>'+esc(scene.name)+' · 设计立面</title><desc>真实窗洞口位置、宽高和遮阳边线来自可编辑场景。颜色、墙面分格和窗框线条仅为设计意向，不改变求解器的物理材料。外挑深度以文字标注。</desc>',
    '<rect width="1100" height="760" fill="#f8f7f4"/><g font-family="sans-serif" fill="#303933">',
    text(44,43,scene.name+' · 设计立面',23),
    text(44,70,fixed(f.width)+' × '+fixed(f.height)+' m · '+f.id+' · 方位 '+fixed(f.azimuth)+'° · 洞口面积比 '+fixed(metrics.openingRatio*100,2)+'%'),
    '<rect x="'+fixed(x(0))+'" y="'+fixed(y(f.height))+'" width="'+fixed(f.width*scale)+'" height="'+fixed(f.height*scale)+'" fill="'+appearance.wall+'" stroke="'+appearance.frame+'" stroke-width="1.5"/>'];
  // Graphic finish joints are drawn behind apertures, without modifying the common solver mesh.
  const spacing=Math.max(.3,Math.max(f.width,f.height)/60);
  if(['horizontal','grid'].includes(appearance.pattern))for(let v=spacing;v<f.height-1e-9;v+=spacing)parts.push(line(0,v,f.width,v,appearance.accent,.75,.32));
  if(['vertical','grid'].includes(appearance.pattern))for(let u=spacing;u<f.width-1e-9;u+=spacing)parts.push(line(u,0,u,f.height,appearance.accent,.75,.32));
  for(const w of scene.windows){
    const frame=accentIds.has(w.id)?appearance.accent:appearance.frame;
    parts.push('<g data-window-id="'+esc(w.id)+'">',
      '<rect data-aperture="true" x="'+fixed(x(w.u))+'" y="'+fixed(y(w.v+w.height))+'" width="'+fixed(w.width*scale)+'" height="'+fixed(w.height*scale)+'" fill="'+appearance.glazing+'" stroke="'+frame+'" stroke-width="'+(accentIds.has(w.id)?5:2.5)+'"/>');
    if(w.overhang>0)parts.push(line(w.u,w.v+w.height,w.u+w.width,w.v+w.height,appearance.shade,5));
    if(w.leftFin>0)parts.push(line(w.u,w.v,w.u,w.v+w.height,appearance.shade,5));
    if(w.rightFin>0)parts.push(line(w.u+w.width,w.v,w.u+w.width,w.v+w.height,appearance.shade,5));
    if(w.width*scale>60&&w.height*scale>48){
      parts.push(text(x(w.u+w.width/2),y(w.v+w.height/2)-3,w.id,12,'middle'),
        text(x(w.u+w.width/2),y(w.v+w.height/2)+14,fixed(w.width)+' × '+fixed(w.height)+' m',10,'middle'),
        text(x(w.u+w.width/2),y(w.v)-9,'OH/L/R '+[w.overhang,w.leftFin,w.rightFin].map(v=>fixed(v)).join('/'),9,'middle'));
    }
    parts.push('</g>');
  }
  parts.push(text(W/2,608,fixed(f.width)+' m · 洞口比例和排列按实际输入绘制',12,'middle'));
  const labels={wall:'墙面',shade:'遮阳',frame:'窗框',glazing:'玻璃表达',accent:'重点色'};
  Object.keys(labels).forEach((key,index)=>parts.push('<rect x="'+(44+index*200)+'" y="632" width="22" height="22" rx="3" fill="'+appearance[key]+'" stroke="#abb3ab"/>',text(74+index*200,648,labels[key]+' '+appearance[key],12)));
  parts.push(text(44,686,'颜色、分格与窗框描线是视觉意向；未指定实际产品、构造、反射率或玻璃性能。',12),
    text(44,708,'OH/L/R 为遮阳外挑 m；本图不模拟光影。外部遮挡、尺寸与剖面见 facade.svg / facade.dxf。',12),
    text(44,730,'最终几何见 scene.json / facade.obj；工程指标须使用相同场景重新求解。',12),'</g></svg>');
  return parts.join('\n')+'\n';
}

function designRecord(project){
  return {format:'tensorarchitect-facade-design',schemaVersion:1,scene:clone(project.current),design:clone(project.currentDesign),
    composition:compositionMetrics(project.current),history:clone(project.designRuns),
    interpretation:{paletteAndPattern:'视觉意向；不是物理材料参数，不改变 SHGC 或求解器遮挡几何',
      composition:'面积比、窗宽高比和中心排列是几何描述，不是美学评分；尺寸类型和行列按 0.01 m 容差归组',
      scope:'单个竖直立面上的矩形窗及零厚度遮阳；不包含建筑平面、体量、构造或施工图',
      provenance:'模型运行元数据由服务记录；项目 JSON 可以编辑，不构成身份签名或专业审查'}};
}
export function exportDesignJSON(input){return canonicalFile(designRecord(validateFacadeProject(input)));}

/** An offline, escaped design brief accompanies the numeric engineering report. */
export function exportDesignNotes(input){
  const project=validateFacadeProject(input),design=project.currentDesign,scene=project.current,metrics=compositionMetrics(scene),run=design.provenance;
  const items=values=>values.length?'<ul>'+values.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'<p>未填写。</p>';
  const svg=exportDesignSVG(scene,design.appearance).replace(/^<\?xml[^>]*\?>\s*/,'');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><title>'+esc(project.name)+' · 设计说明</title>'+
    '<style>body{font:15px/1.7 system-ui,sans-serif;color:#303933;max-width:1100px;margin:40px auto;padding:0 28px}h1{font-size:30px}h2{margin-top:34px;font-size:21px}svg{width:100%;height:auto}table{border-collapse:collapse;width:100%;font-size:13px;margin:18px 0}th,td{border:1px solid #ccd2c9;padding:9px;text-align:left;overflow-wrap:anywhere}th{background:#f2f3ee}.scope{padding:16px;background:#f3f1e9}pre{white-space:pre-wrap;overflow-wrap:anywhere}@media print{svg,table{break-inside:avoid}}</style></head><body>'+
    '<h1>'+esc(design.name||project.name)+' · 设计说明</h1><p class="scope">'+(design.scope==='concept'?'概念立面：可调整未锁定的矩形窗洞口位置、尺寸与遮阳。':'既有立面改造：Agent 仅调整遮阳与外观意向。')+'本说明对应当前保存的真实场景；颜色、纹理和材料意向不代表物理材料性能、构造选型或专业验收。</p>'+
    '<h2>设计任务与意图</h2><p>'+esc(design.brief||'未填写设计任务。')+'</p><p>'+esc(design.intent||'未填写设计意图。')+'</p>'+svg+
    '<h2>构图依据</h2>'+table(['维度','设计说明'],[['节奏',design.composition.rhythm||'未填写'],['主次',design.composition.hierarchy||'未填写'],['比例',design.composition.proportion||'未填写']])+
    table(['真实几何描述','数值'],[['窗数量',metrics.windowCount],['立面面积 m²',fixed(metrics.facadeArea)],['洞口总面积 m²',fixed(metrics.windowArea)],['洞口面积比',fixed(metrics.openingRatio*100,2)+'%'],['平均窗宽高比',fixed(metrics.meanAspectRatio)],['宽高比极差',fixed(metrics.aspectRatioSpread)],['窗中心行 / 列数量',metrics.rowCount+' / '+metrics.columnCount],['宽 / 高尺寸类型数量',metrics.widthTypes+' / '+metrics.heightTypes]])+
    '<p>行列与尺寸类型按 0.01 m 容差归组。这些量用于核对设计描述，不构成审美优劣评分；构图文字保留设计者的判断。</p>'+
    '<h2>材料与配色意向</h2>'+items(design.appearance.materialIntent)+table(['表达部位','颜色'],Object.entries({墙面:design.appearance.wall,遮阳:design.appearance.shade,窗框:design.appearance.frame,玻璃表达:design.appearance.glazing,重点色:design.appearance.accent}))+
    '<p>墙面图案：'+esc(design.appearance.pattern)+'；重点窗：'+esc(design.appearance.accentWindowIds.join('、')||'无')+'。图案只在视觉层绘制，窗框为表达线条；实际材料参数仍以 scene.json 的逐窗 glassSHGC 为准。</p>'+
    '<h2>设计取舍</h2>'+items(design.tradeoffs)+'<h2>待验证事项</h2>'+items(design.unverified)+
    '<h2>当前可编辑尺寸</h2>'+table(['窗 ID','u / v m','宽 / 高 m','水平遮阳 / 左翼板 / 右翼板 m','SHGC','锁定'],scene.windows.map(w=>[w.id,[w.u,w.v].map(v=>fixed(v)).join(' / '),[w.width,w.height].map(v=>fixed(v)).join(' / '),[w.overhang,w.leftFin,w.rightFin].map(v=>fixed(v)).join(' / '),fixed(w.glassSHGC),w.locked?'是':'否']))+
    '<h2>生成来源</h2>'+(run?table(['运行字段','记录'],[['提供方',run.provider],['模型',run.model],['运行 ID',run.id],['完成时间',run.completedAt],['输入摘要',run.inputHash],['输出摘要',run.outputHash],['调用次数 / 修复次数',run.attempts+' / '+run.repairs]])+'<p>以上为保存的模型调用元数据。当前场景还可继续手工编辑；元数据与内容哈希不构成第三方签名，也不证明设计已通过专业审查。</p>':'<p>当前设计未记录模型调用来源；本文件不声称由大模型生成。</p>')+
    '<p>设计状态、当前场景及最多 10 次有界运行记录见 design.json；全部交付文件的字节摘要见 manifest.json。物理计算、设计工况和同场景遮阳基准比较见 report.html。概念方案改变洞口时，遮阳基准比较不表示整个设计的改善。</p></body></html>\n';
}

function finite(value,label,min=0,max=Infinity){
  if(typeof value!=='number'||!Number.isFinite(value)||value<min-1e-9||value>max+1e-9)throw new TypeError(label+'必须是范围内有限数字。');
  return value;
}
function close(actual,expected,label){
  if(Math.abs(actual-expected)>Math.max(1e-8,Math.abs(expected)*1e-8))throw new RangeError(label+'与输入或逐窗结果不一致，拒绝导出。');
}
/** Scene identity, metric denominators and exact window membership must agree. */
function validateResult(input,scene){
  object(input,'计算结果');safeTree(input);
  const s=normalizeScene(scene??input.scene),key=sceneKey(s);
  if(input.engineVersion!==SCENE_ENGINE_VERSION)throw new RangeError('计算引擎版本不匹配，请重新计算。');
  if(input.sceneKey!==key||sceneKey(input.scene)!==key)throw new RangeError('计算结果已过期或属于其他场景，请重新计算。');
  if(!['draft','standard','fine'].includes(input.quality))throw new RangeError('计算结果的采样质量无效。');
  if(!Array.isArray(input.windows)||input.windows.length!==s.windows.length)throw new RangeError('计算结果的窗对象不完整。');
  const map=new Map(),duration=s.scenario.endHour-s.scenario.startHour;
  for(const row of input.windows){
    object(row,'逐窗结果');const id=identifier(row.id,'结果窗 ID');
    if(map.has(id))throw new RangeError('计算结果包含重复窗 ID。');map.set(id,row);
    for(const k of ['area','incidentKWhM2','unshadedKWhM2','heatGainKWhM2'])finite(row[k],id+'.'+k);
    for(const k of ['blockedFraction','skyView','instantSunlitFraction'])finite(row[k],id+'.'+k,0,1);
    finite(row.exposureHours,id+'.exposureHours',0,duration);
    if(row.incidentKWhM2>row.unshadedKWhM2+1e-8)throw new RangeError(id+' 入射量超过其无遮挡分母。');
    if(!Array.isArray(row.grid)||row.grid.length<1||row.grid.length>10000)throw new RangeError(id+' 缺少有效窗面采样数据。');
    close(row.blockedFraction,row.unshadedKWhM2>0?1-row.incidentKWhM2/row.unshadedKWhM2:0,id+' 遮挡比例');
  }
  let area=0,incident=0,heat=0,sky=0,unshaded=0;
  for(const w of s.windows){
    const row=map.get(w.id);if(!row)throw new RangeError('计算结果缺少窗 '+w.id+'。');
    close(row.area,w.width*w.height,w.id+' 窗面积');close(row.heatGainKWhM2,row.incidentKWhM2*w.glassSHGC,w.id+' SHGC 得热');
    for(const point of row.grid){finite(point.u,w.id+' 采样 u',w.u,w.u+w.width);finite(point.v,w.id+' 采样 v',w.v,w.v+w.height);finite(point.value,w.id+' 采样入射量',0,row.unshadedKWhM2);}
    close(row.grid.reduce((sum,p)=>sum+p.value,0)/row.grid.length,row.incidentKWhM2,w.id+' 窗面采样平均');
    area+=row.area;incident+=row.area*row.incidentKWhM2;heat+=row.area*row.heatGainKWhM2;sky+=row.area*row.skyView;unshaded+=row.area*row.unshadedKWhM2;
  }
  const summary=object(input.summary,'汇总结果');
  for(const [field,value] of Object.entries({windowArea:area,incidentKWh:incident,heatGainKWh:heat,meanIncidentKWhM2:incident/area,blockedFraction:unshaded>0?1-incident/unshaded:0,meanSkyView:sky/area})){
    finite(summary[field],'汇总 '+field);close(summary[field],value,'汇总 '+field);
  }
  const constraints=object(input.constraints,'约束结果');
  if(typeof constraints.feasible!=='boolean'||!Array.isArray(constraints.items)||constraints.items.some(x=>typeof x.passed!=='boolean'))throw new RangeError('约束结果格式不正确。');
  if(constraints.feasible!==constraints.items.every(x=>x.passed))throw new RangeError('约束汇总与明细不一致。');
  if(!Array.isArray(input.assumptions)||input.assumptions.some(x=>typeof x!=='string'))throw new TypeError('结果缺少有效方法假设。');
  object(input.diagnostics,'计算诊断');object(input.diagnostics.settings,'采样设置');
  object(input.sun,'太阳位置');
  return input;
}
function resultEvidence(result){
  return {engineVersion:result.engineVersion,sceneKey:result.sceneKey,quality:result.quality,sun:clone(result.sun),
    windows:result.windows.map(({grid,...row})=>clone(row)),summary:clone(result.summary),constraints:clone(result.constraints),
    assumptions:clone(result.assumptions),diagnostics:clone(result.diagnostics)};
}
function comparisonFor(project,result,baselineResult){
  const aligned=alignBaseline(project.baseline,project.current),oldWindows=new Map(project.baseline.windows.map(w=>[w.id,w]));
  const changes=project.current.windows.flatMap(w=>{
    const before=oldWindows.get(w.id);return before?SHADE_FIELDS.filter(k=>before[k]!==w[k]).map(field=>({windowId:w.id,field,from:before[field],to:w[field]})):[];
  });
  if(baselineResult){
    validateResult(baselineResult,aligned.scene);
    if(baselineResult.quality!==result.quality||canonical(baselineResult.diagnostics.settings)!==canonical(result.diagnostics.settings))throw new RangeError('基准与当前采样设置不同，不能生成改善比较；请使用相同质量重新计算。');
  }
  const status=aligned.missingIds.length?'incomplete-baseline':baselineResult?'comparable':'not-calculated';
  const comparison={status,policy:'当前几何、玻璃、外部遮挡、位置、工况和约束；仅将相同窗 ID 的遮阳尺寸替换为基准值',missingIds:aligned.missingIds,changes,alignedScene:aligned.scene};
  if(status==='comparable'){
    comparison.delta={heatGainKWh:result.summary.heatGainKWh-baselineResult.summary.heatGainKWh,incidentKWh:result.summary.incidentKWh-baselineResult.summary.incidentKWh,meanSkyView:result.summary.meanSkyView-baselineResult.summary.meanSkyView,
      heatGainReductionFraction:baselineResult.summary.heatGainKWh>0?(baselineResult.summary.heatGainKWh-result.summary.heatGainKWh)/baselineResult.summary.heatGainKWh:null};
  }
  return comparison;
}

export function exportFacadeCSV(input,currentScene){
  const result=validateResult(input,currentScene),labels=normalizeScene(currentScene??result.scene),map=new Map(labels.windows.map(w=>[w.id,w]));
  const columns=['window_id','window_name','area_m2','glass_SHGC','incident_direct_kWh_per_m2_glazing','unshaded_direct_kWh_per_m2_glazing','SHGC_direct_heat_gain_proxy_kWh_per_m2_glazing','incident_direct_kWh_window','SHGC_direct_heat_gain_proxy_kWh_window','blocked_direct_fraction','area_mean_exposure_hours','exterior_sky_visible_fraction','midperiod_sunlit_fraction','quality','engine_version'];
  return csvRows([columns,...result.windows.map(w=>[w.id,map.get(w.id).name,w.area,map.get(w.id).glassSHGC,w.incidentKWhM2,w.unshadedKWhM2,w.heatGainKWhM2,w.area*w.incidentKWhM2,w.area*w.heatGainKWhM2,w.blockedFraction,w.exposureHours,w.skyView,w.instantSunlitFraction,result.quality,result.engineVersion])]);
}

export async function createRunManifest(input,result,{sourceRevision,baselineResult}={}){
  const project=validateFacadeProject(input);validateResult(result,project.current);
  if(sourceRevision!==undefined)boundedText(sourceRevision,'源码版本标识',200);
  const comparison=comparisonFor(project,result,baselineResult),s=project.current,a=s.facade.azimuth*Math.PI/180;
  // Capture a run before the first await. Later UI mutations must not alter its bytes.
  result=clone(result);baselineResult=baselineResult?clone(baselineResult):undefined;
  const manifest={
    format:'tensorarchitect-facade-run',schemaVersion:1,runId:uid('run'),createdAt:dateNow(),engineVersion:SCENE_ENGINE_VERSION,
    source:{revision:sourceRevision??null,revisionStatus:sourceRevision?'调用方提供的版本标识；并非签名或第三方认证':'未提供源码提交标识'},
    units:{length:'m',area:'m²',incident:'kWh/m² glazing',heatGain:'constant-SHGC direct heat-gain proxy; kWh',skyView:'visible upper-outward solid angle / pi; dimensionless',time:'local civil hour with explicit UTC offset',dni:'W/m²'},
    transform:{worldAxes:{x:'east',y:'up',z:'north'},localAxes:{u:'rightwards when facing facade from outside',v:'up',n:'outward'},origin:clone(s.facade.origin),azimuthDegrees:s.facade.azimuth,
      tangent:{x:-Math.cos(a),y:0,z:Math.sin(a)},normal:{x:Math.sin(a),y:0,z:Math.cos(a)},formula:'world = origin + u * tangent + v * up + n * normal'},
    input:{scene:clone(s),sceneSHA256:await digest(canonicalFile(s)),physicalSceneSHA256:await digest(sceneKey(s)),projectSHA256:await digest(serializeFacadeProject(project)),provenance:clone(s.provenance)},
    design:{sha256:await digest(canonicalFile(designRecord(project))),current:clone(project.currentDesign),composition:compositionMetrics(s),historyCount:project.designRuns.length,
      appearancePolicy:'颜色、纹理、窗框描线和材料意向仅用于视觉表达；物理输入仍以 scene.json 为准，未改变 SHGC 或求解器几何',
      provenancePolicy:'保存的模型运行元数据并非签名认证；几何与外观可继续手工编辑，运行来源不表示工程审查通过'},
    result:{sha256:await digest(canonicalFile(result)),evidence:resultEvidence(result),
      sceneMetadataDiffers:canonical(normalizeScene(result.scene))!==canonical(s),
      metadataPolicy:'result.json 保留求解时的完整场景快照；报告和 CSV 窗名称使用本次输入场景。仅名称、revision 和来源可不同，物理 sceneKey 必须完全相同。'},
    comparison:{...comparison,alignedSceneSHA256:await digest(canonicalFile(comparison.alignedScene)),baselineResultSHA256:baselineResult?await digest(canonicalFile(baselineResult)):null,baselineEvidence:baselineResult?resultEvidence(baselineResult):null},
    assurance:{geometryReview:{value:s.provenance.geometryReviewed,meaning:'仅为用户对输入几何的复核声明；不证明专业软件兼容、现场测量或计算认证'},
      professionalSoftwareAcceptance:'not-performed',integrity:'SHA-256 绑定本次输入、结果与文件字节；不是电子签名、真实来源认证或工程精度保证',
      exportGeometry:'共享 sceneSurfaces；洞口墙面已切分；玻璃和遮阳为零厚度设计面；不含 BIM 语义或构造'},
    limitations:[...result.assumptions,'仅支持一个竖直平面上的矩形窗和外部轴对齐箱体；导入 CSV 是尺寸输入，不是 CAD/BIM 语义导入。','DXF 尺寸为可编辑线与文字，不是关联尺寸对象；未在 AutoCAD/Revit/Rhino 中做本次文件验收。','用户的几何复核标记、源码版本标签和来源文件名都不是签名认证；真实项目仍需核对尺寸、单位、原点和北向。','设计配色、墙面分格、窗框描线和材料意向不改变物理材料或遮挡网格；不模拟真实材质、构造或光影。','概念设计改变洞口后，同场景基准只比较遮阳尺寸，不表示整个设计的性能改善；构图描述不是美学评分。'],
    files:[]
  };
  return manifest;
}

function checkedReportInputs(input,result,manifest,baselineResult){
  const project=validateFacadeProject(input);validateResult(result,project.current);
  object(manifest,'运行清单');safeTree(manifest);
  if(manifest.format!=='tensorarchitect-facade-run'||manifest.schemaVersion!==1||manifest.engineVersion!==SCENE_ENGINE_VERSION)throw new RangeError('运行清单格式或版本不正确。');
  identifier(manifest.runId,'运行 ID');timestamp(manifest.createdAt,'运行时间');
  if(canonical(manifest.input?.scene)!==canonical(project.current)||canonical(manifest.result?.evidence)!==canonical(resultEvidence(result)))throw new RangeError('运行清单与当前输入或报告指标不一致，请重新创建交付包。');
  if(canonical(manifest.design?.current??null)!==canonical(project.currentDesign)||canonical(manifest.design?.composition??null)!==canonical(compositionMetrics(project.current)))throw new RangeError('运行清单与当前设计状态不一致，请重新创建交付包。');
  const comparison=comparisonFor(project,result,baselineResult);
  if(manifest.comparison?.status!==comparison.status||canonical(manifest.comparison?.alignedScene)!==canonical(comparison.alignedScene)||canonical(manifest.comparison?.missingIds)!==canonical(comparison.missingIds)||canonical(manifest.comparison?.changes)!==canonical(comparison.changes))throw new RangeError('运行清单与当前基准比较不一致。');
  if(canonical(manifest.comparison.baselineEvidence)!==canonical(baselineResult?resultEvidence(baselineResult):null))throw new RangeError('运行清单中的基准结果不匹配。');
  if(canonical(manifest.comparison.delta??null)!==canonical(comparison.delta??null))throw new RangeError('运行清单中的比较差值不匹配。');
  return {project,comparison};
}
function table(headers,rows){return '<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}
export function exportFacadeReport(input,result,manifest,baselineResult=null){
  const {project,comparison}=checkedReportInputs(input,result,manifest,baselineResult),s=project.current;
  const percent=n=>fixed(n*100,2)+'%',rowMap=new Map(result.windows.map(w=>[w.id,w])),baselineMap=new Map((baselineResult?.windows??[]).map(w=>[w.id,w]));
  const metrics=table(['指标','当前','定义'],[
    ['窗总面积',fixed(result.summary.windowArea)+' m²','所有显式窗洞口面积之和'],
    ['窗面直射入射量',fixed(result.summary.incidentKWh)+' kWh','指定设计时段窗面入射积分；不含散射、反射'],
    ['SHGC 折算直射得热指标',fixed(result.summary.heatGainKWh)+' kWh','逐窗入射量 × 常数 SHGC；非负荷或全年能耗'],
    ['平均窗外天空可见比例',percent(result.summary.meanSkyView),'面积加权；前上方 π sr 范围；不是室内采光'],
    ['直射遮挡比例',percent(result.summary.blockedFraction),'分母为移除全部遮阳与外部箱体的同朝向入射量'],
    ['用户筛选约束',result.constraints.feasible?'达到本次阈值':'存在未达到项','不代表规范、结构或施工可行性']
  ]);
  let compare='<p>未计算同场景基准。报告只列出当前结果，不给出改善比例。</p>';
  if(comparison.status==='incomplete-baseline')compare='<p class="warning">基准缺少当前窗 ID：'+esc(comparison.missingIds.join('、'))+'。遮挡会在窗之间互相影响，本次不提供整体或逐窗改善结论。请更新基准并重算。</p>';
  if(comparison.status==='comparable'){
    const d=comparison.delta;
    compare='<p>仅替换匹配窗 ID 的遮阳尺寸；两次计算使用当前窗洞口、材料、环境、时间和相同采样设置。变化为“当前 − 基准”。</p>'+
      table(['指标','同场景基准','当前','变化'],[
        ['SHGC 折算直射得热指标',fixed(baselineResult.summary.heatGainKWh)+' kWh',fixed(result.summary.heatGainKWh)+' kWh',fixed(d.heatGainKWh)+' kWh'],
        ['窗面直射入射量',fixed(baselineResult.summary.incidentKWh)+' kWh',fixed(result.summary.incidentKWh)+' kWh',fixed(d.incidentKWh)+' kWh'],
        ['窗外天空可见比例',percent(baselineResult.summary.meanSkyView),percent(result.summary.meanSkyView),fixed(d.meanSkyView*100,2)+' 百分点']
      ])+'<p>本设计工况的 SHGC 直射得热指标下降比例：'+(d.heatGainReductionFraction===null?'基准为零，比例未定义':esc(percent(d.heatGainReductionFraction)))+'。负数表示上升；该比例不是实际节能率。</p>'+
      table(['窗 ID','基准得热 kWh/m²','当前得热 kWh/m²','基准天空可见率','当前天空可见率'],s.windows.map(w=>{const before=baselineMap.get(w.id),after=rowMap.get(w.id);return [w.id,fixed(before.heatGainKWhM2),fixed(after.heatGainKWhM2),percent(before.skyView),percent(after.skyView)];}));
  }
  const svg=exportFacadeSVG(s).replace(/^<\?xml[^>]*\?>\s*/,'');
  const changeTable=comparison.changes.length?table(['窗 ID','遮阳字段','基准 m','当前 m'],comparison.changes.map(c=>[c.windowId,c.field,fixed(c.from,5),fixed(c.to,5)])):'<p>匹配窗 ID 中没有遮阳尺寸变化。</p>';
  // Omit file digests in this embedded copy so report.html can itself be hashed in manifest.json.
  const core=clone(manifest);core.files=[];
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><title>'+esc(project.name)+' · 立面运行报告</title>'+
    '<style>body{font:15px/1.65 system-ui,sans-serif;color:#153d46;background:#fff;max-width:1180px;margin:40px auto;padding:0 28px}h1{font-size:30px}h2{margin-top:40px;font-size:22px}p{max-width:1050px}table{border-collapse:collapse;width:100%;font-size:13px;margin:18px 0}th,td{border:1px solid #cddbdc;padding:8px;text-align:left;overflow-wrap:anywhere}th{background:#edf4f3}pre{font:12px/1.45 monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f6f6;padding:18px}svg{width:100%;height:auto}.warning{background:#fff1d8;padding:14px;border-left:4px solid #b47722}.meta{color:#4e6c74;font-size:13px}@media print{body{margin:0;font-size:11px}h2{break-after:avoid}table,svg{break-inside:avoid}details{display:block}pre{font-size:8px}}</style></head><body>'+
    '<h1>'+esc(project.name)+' · 立面设计工况报告</h1><p class="meta">运行 '+esc(manifest.runId)+' · '+esc(manifest.createdAt)+' · 引擎 '+esc(result.engineVersion)+' · 采样 '+esc(result.quality)+'</p>'+
    '<p class="warning">本报告提供显式几何场景的设计工况分析。SHGC 得热为直射代理指标；天空可见比例不是室内采光；结果不是全年节能、规范通过或施工交付证明。</p>'+
    '<h2>1. 来源、坐标与输入复核</h2>'+table(['项目','记录'],[
      ['来源类型',s.provenance.kind],['来源说明',s.provenance.reference],['备注',s.provenance.note],
      ['输入文件名',s.provenance.inputFileName??'未记录'],['原始输入文件 SHA-256',s.provenance.inputSha256??'未记录'],
      ['用户尺寸复核',s.provenance.geometryReviewed?'用户已标记复核；不等于专业验收':'未复核'],
      ['立面',s.facade.id+' · '+s.facade.name+' · '+fixed(s.facade.width)+' × '+fixed(s.facade.height)+' m'],
      ['世界坐标', 'x 东 / y 上 / z 北；原点 '+[s.facade.origin.x,s.facade.origin.y,s.facade.origin.z].map(v=>fixed(v,6)).join(', ')+' m'],
      ['局部坐标','从室外正对立面，u 向右、v 向上、n 向外；方位 '+fixed(s.facade.azimuth)+'° 顺时针自北'],
      ['工况',s.scenario.year+'-'+s.scenario.month+'-'+s.scenario.day+'，'+fixed(s.scenario.startHour)+'–'+fixed(s.scenario.endHour)+' 时，UTC '+(s.location.timezone>=0?'+':'')+s.location.timezone+'；DNI '+s.scenario.dni+' W/m²'],
      ['位置',s.location.latitude+'°，'+s.location.longitude+'°'],['源码版本',manifest.source.revision??'未提供']
    ])+'<h2>2. 输入尺寸立面</h2>'+svg+
    '<h2>3. 当前结果</h2>'+metrics+
    table(['窗 ID','面积 m²','入射 kWh/m²','SHGC 得热 kWh/m²','遮挡比例','暴露 h','天空可见比例'],result.windows.map(w=>[w.id,fixed(w.area),fixed(w.incidentKWhM2),fixed(w.heatGainKWhM2),percent(w.blockedFraction),fixed(w.exposureHours,3),percent(w.skyView)]))+
    '<h2>4. 同场景基准比较</h2>'+compare+changeTable+
    '<h2>5. 用户阈值与计算诊断</h2>'+table(['项目','状态','说明'],result.constraints.items.map(item=>[item.label,item.passed?'达到':'未达到',item.message]))+
    '<p>约束数值：最大外挑 '+fixed(s.constraints.maxProjection)+' m；每窗天空可见比例至少 '+percent(s.constraints.minSkyView)+'。所有窗均参与约束判断。</p><pre>'+esc(JSON.stringify(result.diagnostics,null,2))+'</pre>'+
    '<h2>6. 方法假设与交付限制</h2><ul>'+manifest.limitations.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>'+
    '<h2>7. 完整输入与数据追溯</h2><p>输入场景 SHA-256：<code>'+esc(manifest.input.sceneSHA256)+'</code><br>结果 SHA-256：<code>'+esc(manifest.result.sha256)+'</code></p>'+
    '<p>此处嵌入完整场景和报告所用的结果证据。完整逐点结果见 result.json；完整交付文件字节摘要见 manifest.json。嵌入清单省略 files 摘要列表以避免循环引用。SHA-256 提供字节一致性检查，不构成第三方签名或来源认证。</p>'+
    '<details><summary>展开核心运行清单、逐窗尺寸、外部遮挡和参数</summary><pre id="run-manifest">'+esc(JSON.stringify(core,null,2))+'</pre></details></body></html>\n';
}

const CRC_TABLE=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=CRC_TABLE[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function zipStore(files,createdAt){
  const dt=new Date(createdAt),year=Math.max(1980,Math.min(2107,dt.getUTCFullYear()));
  const dosDate=((year-1980)<<9)|((dt.getUTCMonth()+1)<<5)|dt.getUTCDate(),dosTime=(dt.getUTCHours()<<11)|(dt.getUTCMinutes()<<5)|(dt.getUTCSeconds()>>1);
  const locals=[],central=[];let offset=0;
  const header=length=>{const bytes=new Uint8Array(length);return {bytes,view:new DataView(bytes.buffer)};};
  for(const f of files){
    if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(f.name))throw new RangeError('交付文件名不安全。');
    const name=encoder.encode(f.name),body=encoder.encode(f.content),crc=crc32(body),local=header(30+name.length),v=local.view;
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(8,0,true);v.setUint16(10,dosTime,true);v.setUint16(12,dosDate,true);
    v.setUint32(14,crc,true);v.setUint32(18,body.length,true);v.setUint32(22,body.length,true);v.setUint16(26,name.length,true);local.bytes.set(name,30);
    locals.push(local.bytes,body);
    const entry=header(46+name.length),c=entry.view;
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint16(10,0,true);c.setUint16(12,dosTime,true);c.setUint16(14,dosDate,true);
    c.setUint32(16,crc,true);c.setUint32(20,body.length,true);c.setUint32(24,body.length,true);c.setUint16(28,name.length,true);c.setUint32(42,offset,true);entry.bytes.set(name,46);central.push(entry.bytes);
    offset+=local.bytes.length+body.length;
  }
  const centralLength=central.reduce((n,b)=>n+b.length,0),end=header(22);
  end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,files.length,true);end.view.setUint16(10,files.length,true);end.view.setUint32(12,centralLength,true);end.view.setUint32(16,offset,true);
  const bytes=new Uint8Array(offset+centralLength+end.bytes.length);let cursor=0;
  for(const chunk of [...locals,...central,end.bytes]){bytes.set(chunk,cursor);cursor+=chunk.length;}
  return bytes;
}
function deliveryReadme(project,manifest){
  return '# TensorArchitect 立面交付包\n\n运行 ID：'+manifest.runId+'\n生成时间：'+manifest.createdAt+'\n引擎：'+SCENE_ENGINE_VERSION+'\n\n'+
    '## 打开和复算\n\n- report.html：可离线打开的自包含报告；没有外部脚本、字体或网络依赖。\n- project.tensorarchitect.json：在工作台导入项目后，用清单中的采样质量重新计算；保留当前/基准/已保存方案的外观和设计理由，不保存旧结果为有效缓存。\n- scene.json：本次完整规范化输入，所有长度为 m。\n- design.json：当前可编辑场景、配色和材料意向、设计理由、构图几何描述及最多 10 次有界模型运行记录；不含凭据。\n- design-elevation.svg：依据当前真实窗洞口比例绘制的设计立面；色彩、图案、窗框线条不改变物理模型。\n- design-notes.html：可离线打开的设计说明，含任务、构图依据、材料意向、取舍、待验证事项和来源记录。\n- result.json：本次完整逐窗与逐点计算结果，不能在修改输入后继续使用。\n- baseline-aligned.scene.json / baseline-result.json（若有）：在当前场景中仅替换同 ID 窗的基准遮阳尺寸。缺失 ID 时不得报告改善。\n- facade.obj：与求解器/视图共用的世界坐标面网格；x 东、y 上、z 北，单位 m。含真实窗洞口；窗和遮阳为零厚度面。\n- facade.dxf：局部 u/v 尺寸立面及 A–A 剖面，单位 m；尺寸是线和文字，不是关联 DIMENSION。\n- facade.svg：带尺寸的局部立面，可直接查看；遮挡体是裁切后的投影。\n- window-metrics.csv：逐窗实际计算数据；列名含分母和单位。\n- manifest.json：输入、结果、设计、基准和每个交付文件的 SHA-256 摘要；清单不摘要自身，以避免自引用。\n\n'+
    '## 接收检查\n\n1. 核对来源、单位、原点、立面朝向、窗 ID、窗尺寸、外部箱体与分析工况。\n2. 对 manifest.json 的 files 列表逐一计算文件原始字节的 SHA-256，核对 sizeBytes 和 sha256。JSON 摘要使用包内实际规范化 UTF-8 文件字节（带末尾换行）。\n3. 在目标专业软件实际打开几何，并记录软件名、版本、单位、轴向、对象数与尺寸检查；本包不声称已通过 AutoCAD、Revit 或 Rhino 验收。\n4. 标为 geometryReviewed 的值仅来自用户确认；不替代接收复核、签章或计算认证。\n\n'+
    '## 范围\n\n恒定 DNI 的指定设计时段、矩形窗和零厚度遮阳；SHGC 折算直射得热不是全年能耗、制冷负荷或节能量；窗外天空可见比例不是室内采光或规范指标。CSV 尺寸导入不等同于 CAD/BIM 导入；当前不含 IFC 对象语义、构造节点、结构连接、审批签名或现场测量认证。\n\n'+
    'SHA-256 只用于字节一致性核对，不能验证调用方提供的源码版本、来源文件或结果的真实性。ZIP 文件自身的摘要由下载操作返回并在包外记录，避免循环自引用。\n\n'+
    '项目：'+project.name.replace(/[\r\n]/g,' ')+'\n来源：'+project.current.provenance.reference.replace(/[\r\n]/g,' ')+'\n';
}
export async function createDelivery(input,result,{sourceRevision,baselineResult}={}){
  const project=validateFacadeProject(input);validateResult(result,project.current);
  if(baselineResult)validateResult(baselineResult,alignBaseline(project.baseline,project.current).scene);
  result=clone(result);baselineResult=baselineResult?clone(baselineResult):undefined;
  const manifest=await createRunManifest(project,result,{sourceRevision,baselineResult});
  const files=[
    {name:'project.tensorarchitect.json',mime:'application/json',content:serializeFacadeProject(project)},
    {name:'scene.json',mime:'application/json',content:canonicalFile(project.current)},
    {name:'design.json',mime:'application/json',content:canonicalFile(designRecord(project))},
    {name:'design-elevation.svg',mime:'image/svg+xml',content:exportDesignSVG(project.current,project.currentDesign.appearance)},
    {name:'design-notes.html',mime:'text/html',content:exportDesignNotes(project)},
    {name:'result.json',mime:'application/json',content:canonicalFile(result)},
    {name:'facade.obj',mime:'text/plain',content:exportFacadeOBJ(project.current)},
    {name:'facade.dxf',mime:'application/dxf',content:exportFacadeDXF(project.current)},
    {name:'facade.svg',mime:'image/svg+xml',content:exportFacadeSVG(project.current)},
    {name:'window-metrics.csv',mime:'text/csv',content:exportFacadeCSV(result,project.current)},
    {name:'baseline-aligned.scene.json',mime:'application/json',content:canonicalFile(manifest.comparison.alignedScene)}
  ];
  if(baselineResult)files.push({name:'baseline-result.json',mime:'application/json',content:canonicalFile(baselineResult)});
  files.push({name:'README.txt',mime:'text/plain',content:deliveryReadme(project,manifest)},{name:'report.html',mime:'text/html',content:exportFacadeReport(project,result,manifest,baselineResult??null)});
  manifest.files=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sizeBytes:encoder.encode(f.content).byteLength,sha256:await digest(f.content)})));
  const manifestText=JSON.stringify(manifest,null,2)+'\n';
  files.push({name:'manifest.json',mime:'application/json',content:manifestText});
  const zip=zipStore(files,manifest.createdAt);
  return {manifest,files,zip,zipSHA256:await digest(zip),manifestSHA256:await digest(manifestText)};
}
