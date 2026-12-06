/** Bounded design proposals operating on the same editable scene used by the solver. */
import { normalizeScene, sceneKey } from './facade-scene.js';

export const DESIGN_SCHEMA_VERSION=1;
export const DESIGN_FIELDS=Object.freeze(['u','v','width','height','overhang','leftFin','rightFin']);
const SHADE_FIELDS=new Set(['overhang','leftFin','rightFin']);
const LAYOUT_FIELDS=new Set(['u','v','width','height']);
const SCOPES=['retrofit','concept'];
const PATTERNS=['none','horizontal','vertical','grid'];
const MAX_TEXT_BYTES=1024*1024;
const encoder=new TextEncoder();
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const provided=(value,key,fallback)=>Object.hasOwn(value,key)?value[key]:fallback;

export const DEFAULT_APPEARANCE=freeze({
  wall:'#e8e1d5',shade:'#76634c',frame:'#313f42',glazing:'#9fb8bc',accent:'#b56e4b',
  materialIntent:['浅色矿物墙面','深色金属窗框'],pattern:'none',accentWindowIds:[]
});

const textSchema=(maxLength=600)=>({type:'string',minLength:1,maxLength});
const idSchema={type:'string',minLength:1,maxLength:64,pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]*$'};
const listSchema=(maxItems=8,maxLength=600)=>({type:'array',maxItems,items:textSchema(maxLength)});
const objectSchema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const compositionSchema=objectSchema({rhythm:textSchema(800),hierarchy:textSchema(800),proportion:textSchema(800)});
const appearanceSchema=objectSchema({
  ...Object.fromEntries(['wall','shade','frame','glazing','accent'].map(k=>[k,{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}])),
  materialIntent:{type:'array',maxItems:8,items:textSchema(240)},
  pattern:{type:'string',enum:PATTERNS},
  accentWindowIds:{type:'array',maxItems:48,items:idSchema}
});
const operationSchema=objectSchema({windowId:idSchema,field:{type:'string',enum:DESIGN_FIELDS},from:{type:'number',minimum:0,maximum:1000},to:{type:'number',minimum:0,maximum:1000}});
const alternativeSchema=objectSchema({
  id:idSchema,name:textSchema(120),intent:textSchema(2000),composition:compositionSchema,appearance:appearanceSchema,
  operations:{type:'array',maxItems:336,items:operationSchema},tradeoffs:listSchema(),unverified:listSchema()
});

/** JSON Schema is a generation constraint; scene-dependent checks still run below. */
export const DESIGN_PROPOSAL_SCHEMA=freeze(objectSchema({
  schemaVersion:{type:'integer',enum:[DESIGN_SCHEMA_VERSION]},briefSummary:textSchema(2000),
  alternatives:{type:'array',minItems:3,maxItems:3,items:alternativeSchema}
}));

function plain(value,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+'必须是普通对象。');
  return value;
}
function strict(value,keys,label,required=keys){
  plain(value,label);
  if(Reflect.ownKeys(value).some(k=>typeof k!=='string'||!keys.includes(k)))throw new TypeError(label+'包含未知或不允许的字段。');
  if(required.some(k=>!Object.hasOwn(value,k)))throw new TypeError(label+'缺少必需字段。');
  return value;
}
function safeTree(value,depth=0){
  if(depth>18)throw new RangeError('设计数据嵌套过深。');
  if(typeof value==='number'&&!Number.isFinite(value))throw new TypeError('设计数据包含非有限数字。');
  if(['undefined','function','symbol','bigint'].includes(typeof value))throw new TypeError('设计数据包含不支持的类型。');
  if(value&&typeof value==='object'){
    if(!Array.isArray(value))plain(value,'设计数据');
    else if(value.length>1000||Array.from({length:value.length},(_,i)=>i).some(i=>!Object.hasOwn(value,i)))throw new RangeError('设计数组过大或包含空缺项。');
    for(const key of Reflect.ownKeys(value)){
      if(typeof key!=='string'||['__proto__','constructor','prototype'].includes(key))throw new TypeError('设计数据包含不允许的字段。');
      if(Array.isArray(value)&&key==='length')continue;
      if(Array.isArray(value)&&(!/^(?:0|[1-9][0-9]*)$/.test(key)||Number(key)>=value.length))throw new TypeError('设计数组包含不允许的字段。');
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      if(!descriptor||!('value' in descriptor))throw new TypeError('设计数据不允许访问器字段。');
      safeTree(descriptor.value,depth+1);
    }
  }
}
function text(value,label,max=600,allowEmpty=false){
  if(typeof value!=='string'||value.length>max||(!allowEmpty&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw new TypeError(label+'必须为有界文本。');
  return value.trim();
}
function id(value,label){const out=text(value,label,64);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(out))throw new TypeError(label+'格式不正确。');return out;}
function number(value,label,min=0,max=1000,integer=false){
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))throw new RangeError(label+'必须为范围内有限'+(integer?'整数':'数字')+'。');
  return Object.is(value,-0)?0:value;
}
function list(value,label,max=8,maxText=600){
  if(!Array.isArray(value)||value.length>max)throw new RangeError(label+'数量超过限制或不是数组。');
  return value.map(v=>text(v,label,maxText));
}
function scope(value='retrofit'){if(!SCOPES.includes(value))throw new RangeError('设计范围须为 retrofit 或 concept。');return value;}
function composition(value,allowEmpty=false){
  strict(value,['rhythm','hierarchy','proportion'],'构图说明');
  return Object.fromEntries(Object.keys(value).map(k=>[k,text(value[k],'构图说明',800,allowEmpty)]));
}
function canonical(value){
  return value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}

/** Finish and palette only. This never changes SHGC, geometry or physical material properties. */
export function normalizeAppearance(input=DEFAULT_APPEARANCE,scene){
  safeTree(input);strict(input,Object.keys(DEFAULT_APPEARANCE),'外观',[]);
  const appearance={};
  for(const key of ['wall','shade','frame','glazing','accent']){
    const value=provided(input,key,DEFAULT_APPEARANCE[key]);
    if(typeof value!=='string'||!/^#[0-9a-fA-F]{6}$/.test(value))throw new TypeError('外观颜色必须为 #RRGGBB。');
    appearance[key]=value.toLowerCase();
  }
  appearance.materialIntent=list(provided(input,'materialIntent',DEFAULT_APPEARANCE.materialIntent),'材料意向',8,240);
  appearance.pattern=provided(input,'pattern',DEFAULT_APPEARANCE.pattern);
  if(!PATTERNS.includes(appearance.pattern))throw new RangeError('外观纹理类型不受支持。');
  const ids=provided(input,'accentWindowIds',[]);
  if(!Array.isArray(ids)||ids.length>48)throw new RangeError('重点窗 ID 数量超过限制。');
  appearance.accentWindowIds=ids.map(v=>id(v,'重点窗 ID'));
  if(new Set(appearance.accentWindowIds).size!==appearance.accentWindowIds.length)throw new RangeError('重点窗 ID 重复。');
  if(scene){
    const windows=new Set(normalizeScene(scene).windows.map(w=>w.id));
    if(appearance.accentWindowIds.some(windowId=>!windows.has(windowId)))throw new RangeError('重点窗 ID 不属于当前场景。');
  }
  appearance.accentWindowIds.sort();
  return appearance;
}

function normalizeAlternative(input,scene){
  strict(input,Object.keys(alternativeSchema.properties),'设计候选');
  strict(input.appearance,Object.keys(DEFAULT_APPEARANCE),'候选外观');
  if(!Array.isArray(input.operations)||input.operations.length>336)throw new RangeError('设计操作数量超过限制。');
  const seen=new Set();
  const operations=input.operations.map(op=>{
    strict(op,['windowId','field','from','to'],'设计操作');
    const windowId=id(op.windowId,'操作窗 ID');
    if(!DESIGN_FIELDS.includes(op.field))throw new RangeError('设计操作字段不受支持。');
    const key=windowId+':'+op.field;if(seen.has(key))throw new RangeError('同一窗的同一字段不能重复修改。');seen.add(key);
    return {windowId,field:op.field,from:number(op.from,'修改前数值'),to:number(op.to,'修改后数值')};
  });
  return {id:id(input.id,'候选 ID'),name:text(input.name,'候选名称',120),intent:text(input.intent,'设计意图',2000),
    composition:composition(input.composition),appearance:normalizeAppearance(input.appearance,scene),operations,
    tradeoffs:list(input.tradeoffs,'设计取舍'),unverified:list(input.unverified,'待验证事项')};
}
function normalizeProposal(input,scene){
  if(typeof input==='string'){
    if(input.length>MAX_TEXT_BYTES||encoder.encode(input).length>MAX_TEXT_BYTES)throw new RangeError('设计提案超过 1 MB 限制。');
    try{input=JSON.parse(input);}catch{throw new SyntaxError('设计提案不是有效 JSON。');}
  }
  safeTree(input);strict(input,['schemaVersion','briefSummary','alternatives'],'设计提案');
  if(input.schemaVersion!==DESIGN_SCHEMA_VERSION)throw new RangeError('设计提案版本不受支持。');
  if(!Array.isArray(input.alternatives)||input.alternatives.length!==3)throw new RangeError('设计提案必须包含 3 个候选。');
  const alternatives=input.alternatives.map(alt=>normalizeAlternative(alt,scene));
  if(new Set(alternatives.map(a=>a.id)).size!==3||new Set(alternatives.map(a=>a.name)).size!==3)throw new RangeError('候选 ID 和名称必须互异。');
  return {schemaVersion:DESIGN_SCHEMA_VERSION,briefSummary:text(input.briefSummary,'任务摘要',2000),alternatives};
}

/** Full physical identity plus appearance; independent of object ordering and labels. */
export function designInputKey(scene,appearance=DEFAULT_APPEARANCE){
  const s=normalizeScene(scene);
  return canonical({scene:JSON.parse(sceneKey(s)),appearance:normalizeAppearance(appearance,s)});
}

/** Atomic patch execution: no clamping, no code, no replacement of arbitrary scene fields. */
export function applyDesignAlternative(input,alternative,{scope:requestedScope='retrofit'}={}){
  const designScope=scope(requestedScope),scene=normalizeScene(input);
  safeTree(alternative);
  const alt=normalizeAlternative(alternative,scene),byId=new Map(scene.windows.map(w=>[w.id,w])),changes=[];
  for(const op of alt.operations){
    const window=byId.get(op.windowId);
    if(!window)throw new RangeError('设计操作引用不存在的窗 ID。');
    if(window.locked)throw new RangeError('锁定窗不能由设计 Agent 修改。');
    if(designScope==='retrofit'&&!SHADE_FIELDS.has(op.field))throw new RangeError('既有立面模式不能修改窗洞口位置或尺寸。');
    if(window[op.field]!==op.from)throw new RangeError('设计操作的原值已过期，请基于当前场景重新生成。');
    if(SHADE_FIELDS.has(op.field)&&op.to>scene.constraints.maxProjection)throw new RangeError('设计操作超出最大外挑约束。');
    if(op.from!==op.to){window[op.field]=op.to;changes.push({...op});}
  }
  if(changes.length){scene.revision++;scene.provenance.geometryReviewed=false;}
  // normalizeScene checks final simultaneous geometry: finite dimensions, boundaries and collisions.
  const next=normalizeScene(scene);
  return {scene:next,changes,layoutChanged:changes.some(op=>LAYOUT_FIELDS.has(op.field)),appearance:alt.appearance};
}

export function validateDesignProposal(raw,input,{scope:requestedScope='retrofit'}={}){
  const scene=normalizeScene(input),designScope=scope(requestedScope),proposal=normalizeProposal(raw,scene),signatures=new Set();
  for(const alternative of proposal.alternatives){
    const applied=applyDesignAlternative(scene,alternative,{scope:designScope});
    // Different prose alone is not a different editable visual alternative.
    const {materialIntent,...visible}=applied.appearance;
    if(visible.pattern==='none'&&!visible.accentWindowIds.length)delete visible.accent;
    if(!applied.scene.windows.some(w=>w.overhang>0||w.leftFin>0||w.rightFin>0))delete visible.shade;
    const signature=canonical({scene:JSON.parse(sceneKey(applied.scene)),appearance:visible});
    if(signatures.has(signature))throw new RangeError('候选必须具有不同的可编辑几何或可见外观，不能仅改设计说明。');
    signatures.add(signature);
  }
  return proposal;
}

function typeCount(values,tolerance=.01){
  const sorted=[...values].sort((a,b)=>a-b);let count=0,last=-Infinity;
  for(const value of sorted)if(value-last>tolerance+1e-9){count++;last=value;}
  return count;
}
/** Descriptive measurements, not an aesthetic score. Rows/columns use 0.01 m centre tolerance. */
export function compositionMetrics(input){
  const scene=normalizeScene(input),windows=scene.windows,ratios=windows.map(w=>w.width/w.height),windowArea=windows.reduce((n,w)=>n+w.width*w.height,0),facadeArea=scene.facade.width*scene.facade.height;
  return {facadeArea,windowArea,openingRatio:windowArea/facadeArea,windowCount:windows.length,
    meanAspectRatio:ratios.reduce((a,b)=>a+b,0)/ratios.length,aspectRatioSpread:Math.max(...ratios)-Math.min(...ratios),
    widthTypes:typeCount(windows.map(w=>w.width)),heightTypes:typeCount(windows.map(w=>w.height)),
    rowCount:typeCount(windows.map(w=>w.v+w.height/2)),columnCount:typeCount(windows.map(w=>w.u+w.width/2)),
    shadeDepthTypes:typeCount(windows.flatMap(w=>[w.overhang,w.leftFin,w.rightFin]))};
}

function timestamp(value,label){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw new TypeError(label+'必须为 UTC ISO 时间。');
  const normalized=new Date(value).toISOString(),expected=value.replace(/(?:\.(\d{1,3}))?Z$/,(_,digits)=>'.'+(digits??'').padEnd(3,'0')+'Z');
  if(normalized!==expected)throw new RangeError(label+'日期不存在。');return normalized;
}
function hash(value){if(typeof value!=='string'||!/^[0-9a-fA-F]{64}$/.test(value))throw new TypeError('设计运行摘要须为 SHA-256。');return value.toLowerCase();}
export function normalizeDesignRun(input){
  safeTree(input);strict(input,['id','role','provider','model','startedAt','completedAt','latencyMs','requestIds','usage','attempts','repairs','inputHash','outputHash'],'设计运行');
  if(!['designer','critic'].includes(input.role))throw new RangeError('设计运行角色不受支持。');
  if(!['cloudflare','openai'].includes(input.provider))throw new RangeError('设计模型提供方不受支持。');
  const startedAt=timestamp(input.startedAt,'运行开始时间'),completedAt=timestamp(input.completedAt,'运行结束时间');
  if(Date.parse(completedAt)<Date.parse(startedAt))throw new RangeError('运行结束时间早于开始时间。');
  strict(input.usage,['inputTokens','outputTokens','totalTokens'],'用量');
  const usage=Object.fromEntries(Object.entries(input.usage).map(([key,value])=>[key,value===null?null:number(value,'用量',0,1e9,true)]));
  const requestIds=list(input.requestIds,'模型请求 ID',10,200);
  return {id:id(input.id,'设计运行 ID'),role:input.role,provider:input.provider,model:text(input.model,'模型名称',240),startedAt,completedAt,
    latencyMs:number(input.latencyMs,'运行用时',0,3600000),requestIds,usage,attempts:number(input.attempts,'尝试次数',1,10,true),
    repairs:number(input.repairs,'修复次数',0,9,true),inputHash:hash(input.inputHash),outputHash:hash(input.outputHash)};
}

/** Stored state contains only schema-bound design data and sanitized provider metadata. */
export function normalizeDesignState(input={},scene){
  safeTree(input);strict(input,['appearance','brief','scope','name','intent','composition','tradeoffs','unverified','provenance'],'设计状态',[]);
  const provenance=input.provenance===undefined||input.provenance===null?null:normalizeDesignRun(input.provenance);
  if(provenance&&provenance.role!=='designer')throw new RangeError('当前设计来源须为 designer 运行。');
  return {appearance:normalizeAppearance(provided(input,'appearance',DEFAULT_APPEARANCE),scene),brief:text(provided(input,'brief',''),'设计任务',6000,true),scope:scope(input.scope),
    name:text(provided(input,'name',''),'设计名称',120,true),intent:text(provided(input,'intent',''),'设计意图',2000,true),
    composition:composition(provided(input,'composition',{rhythm:'',hierarchy:'',proportion:''}),true),
    tradeoffs:list(provided(input,'tradeoffs',[]),'设计取舍'),unverified:list(provided(input,'unverified',[]),'待验证事项'),provenance};
}

function normalizeCritique(input,proposal){
  strict(input,['summary','recommendedId','reviews'],'设计评审');
  const ids=new Set(proposal.alternatives.map(a=>a.id)),recommendedId=id(input.recommendedId,'推荐候选 ID');
  if(!ids.has(recommendedId))throw new RangeError('推荐候选不存在。');
  if(!Array.isArray(input.reviews)||input.reviews.length!==3)throw new RangeError('设计评审必须覆盖 3 个候选。');
  const seen=new Set(),reviews=input.reviews.map(review=>{
    strict(review,['alternativeId','strengths','concerns','nextStep'],'候选评审');
    const alternativeId=id(review.alternativeId,'评审候选 ID');
    if(!ids.has(alternativeId)||seen.has(alternativeId))throw new RangeError('评审候选重复或不存在。');seen.add(alternativeId);
    return {alternativeId,strengths:list(review.strengths,'评审优点'),concerns:list(review.concerns,'评审问题'),nextStep:text(review.nextStep,'后续建议',1200)};
  });
  return {summary:text(input.summary,'评审摘要',2000),recommendedId,reviews};
}

/** Histories are inert records: historical proposals cannot be re-applied without fresh scene checks. */
export function normalizeDesignHistory(input=[]){
  safeTree(input);
  if(!Array.isArray(input)||input.length>10)throw new RangeError('设计运行历史最多保存 10 次。');
  return input.map(entry=>{
    strict(entry,['brief','scope','proposal','critique','runs'],'设计历史');
    const proposal=normalizeProposal(entry.proposal);
    if(!Array.isArray(entry.runs)||entry.runs.length<1||entry.runs.length>2)throw new RangeError('设计历史须包含 1–2 次模型运行。');
    const runs=entry.runs.map(normalizeDesignRun),roles=runs.map(run=>run.role);
    if(!roles.includes('designer')||new Set(roles).size!==roles.length)throw new RangeError('设计历史运行角色缺失或重复。');
    const critique=entry.critique===null?null:normalizeCritique(entry.critique,proposal);
    if(critique&&!roles.includes('critic'))throw new RangeError('设计评审缺少 critic 运行记录。');
    return {brief:text(entry.brief,'历史设计任务',6000,true),scope:scope(entry.scope),proposal,critique,runs};
  });
}
