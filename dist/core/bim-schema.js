/** BIM extension: bounded data, explicit units and referential integrity. No IO/project cycle. */
import {deriveStairGeometry} from './building-stairs.js';
import {BIM_CIRCLE_SEGMENTS,normalizeBimGeometry} from './bim-geometry.js';
import {normalizeAuthoringData,authoringObjectRefs,normalizeConstruction,normalizeOpeningParameters} from './bim-authoring.js';
import {normalizeBimFederation,federationObjectRefs} from './bim-federation-schema.js';
import {normalizeBimEngineering} from './bim-engineering-schema.js';

export const BIM_CATEGORIES=Object.freeze([
  ['wall','墙','architecture','IfcWall'],['door','门','architecture','IfcDoor'],['window','窗','architecture','IfcWindow'],
  ['space','空间','architecture','IfcSpace'],['slab','楼板','structure','IfcSlab'],['roof','屋面','architecture','IfcSlab'],
  ['stair','楼梯','architecture','IfcStair'],['column','柱','structure','IfcColumn'],['beam','梁','structure','IfcBeam'],
  ['foundation','基础','structure','IfcFooting'],['rebar','钢筋','structure','IfcReinforcingBar'],['pipe','管道','plumbing','IfcPipeSegment'],['duct','风管','mechanical','IfcDuctSegment'],
  ['cabletray','桥架','electrical','IfcCableCarrierSegment'],['equipment','设备','mechanical','IfcBuildingElementProxy'],
  ['railing','栏杆','architecture','IfcRailing'],['furniture','家具','architecture','IfcFurniture'],['covering','装修饰面（待审）','architecture','IfcCovering'],
].map(([id,label,discipline,ifcClass])=>Object.freeze({id,label,discipline,ifcClass})));
export const BIM_AUTHORED_CATEGORIES=Object.freeze(['column','beam','foundation','rebar','pipe','duct','cabletray','equipment','railing','furniture','slab','roof','covering']);
const CATEGORIES=BIM_CATEGORIES.map(c=>c.id),PHASES=['new','existing','demolished'];
const fail=message=>{throw new RangeError(message);};
const plain=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+' 必须是普通对象');return v;};
const keys=(v,allowed,label)=>{plain(v,label);for(const k of Object.keys(v))if(!allowed.includes(k))throw new TypeError(label+' 含未知字段 '+k);};
const text=(v,label,max=200,empty=false)=>{if(typeof v!=='string'||v.length>max||(!empty&&!v.trim()))throw new TypeError(label+' 必须是有效文本');if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))throw new TypeError(label+' 不能包含控制字符');return v.trim();};
const id=(v,label)=>{const s=text(v,label,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['__proto__','constructor','prototype'].includes(s))throw new TypeError(label+' 不是有效稳定 ID');return s;};
const objectRefId=(v,label)=>{const s=text(v,label,240);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['__proto__','constructor','prototype'].includes(s))throw new TypeError(label+' 不是有效构件 ID');return s;};
const array=(v,label,max)=>{if(!Array.isArray(v)||v.length>max)fail(label+' 必须是最多 '+max+' 项的数组');return v;};
const num=(v,label,min=0,max=1e12)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(label+' 必须是 '+min+' 至 '+max+' 的有限数字');return Object.is(v,-0)?0:v;};
const optionalNum=(v,label,max=1e12)=>v==null?null:num(v,label,0,max);
const choice=(v,values,label)=>values.includes(v)?v:fail(label+' 不在支持范围');
const boolean=(v,label)=>typeof v==='boolean'?v:fail(label+' 必须为布尔值');
const color=(v,label)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v.toLowerCase():fail(label+' 必须为 #RRGGBB');
const ref=(v,map,label)=>{if(v==null)return null;const key=id(v,label);if(!map.has(key))fail(label+' 引用了不存在的对象 '+key);return key;};
const iso=(v,label)=>{const s=text(v,label,40);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s)||!Number.isFinite(Date.parse(s)))fail(label+' 必须为 UTC ISO 时间');const canonical=new Date(s).toISOString();if(canonical.slice(0,19)!==s.slice(0,19))fail(label+' 不是有效日历时间');return canonical;};

/** Explicit review-only markers constrain costing, not geometry or approval.
 * A legacy object without a marker keeps the existing treatment; any non-true
 * QuantityEligible declaration (including a conflicting set) is restrictive. */
export function isQuantityReviewOnly(object){
  return !!object&&(object.category==='covering'||object.quantityEligible===false||(Array.isArray(object.properties)&&object.properties.some(p=>p?.name==='QuantityEligible'&&(p.type!=='boolean'||p.value!==true))));
}

export function normalizeBimProperties(input=[]){
  const seen=new Set();return array(input,'属性',200).map(v=>{keys(v,['set','name','type','value','unit'],'属性');const set=text(v.set,'属性集',120),name=text(v.name,'属性名',120),key=JSON.stringify([set,name]);if(seen.has(key))fail('属性集内属性重名 '+set+'.'+name);seen.add(key);const type=choice(v.type,['text','number','boolean'],'属性值类型');const value=type==='text'?text(v.value,'属性值',4000,true):type==='boolean'?boolean(v.value,'属性值'):num(v.value,'属性值',-1e15,1e15);return {set,name,type,value,unit:text(v.unit??'','属性单位',80,true)};});
}
function classification(v){if(v==null)return null;keys(v,['system','code','name'],'分类');return {system:text(v.system,'分类体系',120),code:text(v.code,'分类代码',120),name:text(v.name??'','分类名称',240,true)};}

/** Stable semantic references including derived parts; independent of mesh/normalizer. */
export function bimBaseObjectRefs(project,{includeSuppressed=false}={}){
  const levels=new Map(project.levels.map(l=>[l.id,l])),walls=new Map(project.walls.map(w=>[w.id,w]));
  const entry=(v,category,levelId,extra={})=>({id:v.id,name:v.name??v.id,category,levelId,buildingId:levels.get(levelId)?.buildingId,locked:!!v.locked,...extra});
  const rows=[...project.spaces.map(s=>entry(s,'space',s.levelId)),...project.walls.map(w=>entry(w,'wall',w.levelId)),...project.openings.map(o=>entry(o,o.kind,walls.get(o.wallId)?.levelId))];
  const tops=new Map(project.buildings.map(b=>[b.id,project.levels.filter(l=>l.buildingId===b.id).sort((a,b)=>(b.elevation+b.height)-(a.elevation+a.height))[0]?.id]));
  for(const l of project.levels)if(includeSuppressed||!project.bim?.suppressedDerivedIds?.includes('slab-'+l.id))rows.push(entry({id:'slab-'+l.id,name:l.name+(tops.get(l.buildingId)===l.id?' 屋面':' 楼板'),locked:l.locked},tops.get(l.buildingId)===l.id?'roof':'slab',l.id));
  for(const stair of deriveStairGeometry(project).stairs){rows.push(entry({id:stair.id,name:'楼梯 '+stair.id},'stair',stair.fromLevelId,{ifcClass:'IfcStair',assembly:true}));for(const f of stair.flights)rows.push(entry({id:f.id,name:'梯段 '+f.id},'stair',f.levelId,{ifcClass:'IfcStairFlight'}));for(const l of stair.landings)rows.push(entry({id:l.id,name:'平台 '+l.id},'slab',l.levelId,{ifcClass:'IfcSlab'}));}
  return rows;
}

export function emptyBimData(){return {schemaVersion:1,materials:[],types:[],elements:[],assignments:[],systems:[],issues:[],suppressedDerivedIds:[],settings:{clashTolerance:.001,clearance:.05,currency:'CNY'}};}

export function normalizeBimData(input,baseProject){
  keys(input,['schemaVersion','materials','types','elements','assignments','systems','issues','suppressedDerivedIds','settings','authoring','federation','engineering'],'BIM');if(input.schemaVersion!==1)fail('BIM schemaVersion 必须为 1');
  const ids=new Set([baseProject.id,baseProject.site.id,...['buildings','levels','spaces','walls','openings','program'].flatMap(k=>baseProject[k].map(v=>v.id))]);
  const unique=(v,label)=>{if(ids.has(v))fail(label+' ID 重复 '+v);ids.add(v);};
  const refs=bimBaseObjectRefs({...baseProject,bim:input},{includeSuppressed:true}),baseMap=new Map(refs.map(v=>[v.id,v]));
  for(const r of refs)if(!baseProject.spaces.some(s=>s.id===r.id)&&!baseProject.walls.some(s=>s.id===r.id)&&!baseProject.openings.some(s=>s.id===r.id))unique(r.id,'派生构件');
  const named=(v,label)=>{const out={id:id(v.id,label+' ID'),name:text(v.name,label+' 名称')};unique(out.id,label);return out;};
  const out={schemaVersion:1};
  out.materials=array(input.materials??[],'材料',300).map(v=>{keys(v,['id','name','color','density','unitCost','carbonFactor','description'],'材料');return {...named(v,'材料'),color:color(v.color??'#a3a3a3','材料颜色'),density:optionalNum(v.density,'材料密度',100000),unitCost:optionalNum(v.unitCost,'材料单价'),carbonFactor:optionalNum(v.carbonFactor,'材料碳因子',100000),description:text(v.description??'','材料说明',2000,true)};});
  const materials=new Map(out.materials.map(v=>[v.id,v]));
  out.types=array(input.types??[],'构件类型',500).map(v=>{keys(v,['id','name','category','materialId','description','classification','properties','construction','parameters'],'构件类型');return {...named(v,'构件类型'),category:choice(v.category,CATEGORIES,'构件类型类别'),materialId:ref(v.materialId,materials,'类型材料'),description:text(v.description??'','类型说明',2000,true),classification:classification(v.classification),properties:normalizeBimProperties(v.properties),...(v.construction!=null?{construction:normalizeConstruction(v.construction,materials,v.category)}:{}),...(v.parameters!=null?{parameters:normalizeOpeningParameters(v.parameters,v.category)}:{})};});
  const types=new Map(out.types.map(v=>[v.id,v]));
  out.systems=array(input.systems??[],'机电系统',200).map(v=>{keys(v,['id','name','discipline','description'],'机电系统');return {...named(v,'系统'),discipline:choice(v.discipline,['mechanical','electrical','plumbing'],'系统专业'),description:text(v.description??'','系统说明',2000,true)};});
  const systems=new Map(out.systems.map(v=>[v.id,v])),levels=new Map(baseProject.levels.map(v=>[v.id,v]));
  const metadata=(v,category)=>{const typeId=ref(v.typeId,types,'构件类型'),materialId=ref(v.materialId,materials,'构件材料'),systemId=ref(v.systemId,systems,'构件系统');if(typeId&&types.get(typeId).category!==category)fail('构件类别与类型类别不符');if(systemId){const expected=BIM_CATEGORIES.find(c=>c.id===category).discipline;if(category!=='equipment'&&systems.get(systemId).discipline!==expected)fail('构件与系统专业不符');if(!['mechanical','electrical','plumbing'].includes(expected))fail('只有机电构件可加入系统');}return {typeId,materialId,systemId,phase:choice(v.phase??'new',PHASES,'构件阶段'),classification:classification(v.classification),properties:normalizeBimProperties(v.properties)};};
  out.elements=array(input.elements??[],'BIM 构件',1800).map(v=>{keys(v,['id','name','category','levelId','typeId','materialId','systemId','phase','locked','description','classification','properties','geometry'],'BIM 构件');const name=named(v,'BIM 构件'),category=choice(v.category,BIM_AUTHORED_CATEGORIES,'BIM 构件类别'),levelId=ref(v.levelId,levels,'BIM 构件楼层');if(levelId==null)fail('BIM 构件须指定楼层');return {...name,category,levelId,...metadata(v,category),locked:boolean(v.locked??false,'BIM 构件锁定'),description:text(v.description??'','构件说明',2000,true),geometry:normalizeBimGeometry(v.geometry)};});
  for(const e of out.elements)if(e.category==='rebar'&&(e.geometry.kind!=='segment'||e.geometry.section!=='circle'||e.geometry.wallThickness!==0))fail('当前钢筋实体仅支持实心圆截面直筋；弯折、空心及其他截面不得标记为已实现钢筋');
  for(const e of out.elements)if(e.geometry.transverseBores&&e.category!=='beam')fail('横向圆孔当前仅用于梁构件');
  const complexity=out.elements.reduce((n,e)=>{const g=e.geometry;return n+(g.transverseBores?8*(4+BIM_CIRCLE_SEGMENTS*g.transverseBores.length):g.kind==='extrusion'?8*(g.profile.length+g.holes.reduce((s,r)=>s+r.length,0)):g.kind==='segment'?(g.section==='circle'?(g.wallThickness?384:64):(g.wallThickness?48:8)):8);},0);
  if(complexity>120000)fail('BIM 几何复杂度超过当前交互范围；请分拆模型，未生成截断几何');
  let wallCellBudget=0;for(const wall of baseProject.walls){const os=baseProject.openings.filter(o=>o.wallId===wall.id),us=new Set([0,Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1)]),zs=new Set([0,wall.height]);for(const o of os){us.add(o.offset);us.add(o.offset+o.width);zs.add(o.sill);zs.add(o.sill+o.height);}const cells=(us.size-1)*(zs.size-1);if(cells>5000)fail('单墙洞口分解超过 5000 单元的交互范围；请分段建模');wallCellBudget+=cells;}
  if(wallCellBudget>20000)fail('墙洞分解几何过于复杂；请分段建模，未生成截断几何');
  if(out.elements.length+baseProject.spaces.length+baseProject.walls.length+baseProject.openings.length>3600)fail('项目构件总数超过 3600 的可编辑范围');
  if(input.authoring!==undefined){out.authoring=normalizeAuthoringData(input.authoring,baseProject,out,ids);for(const collection of ['grids','nodes','walls','openings','rooms','slabs','constraints'])for(const item of out.authoring[collection])unique(item.id,'创作对象');for(const item of authoringObjectRefs({...baseProject,bim:out}))baseMap.set(item.id,item);}
  for(const e of out.elements.filter(e=>e.category==='covering')){
    const props=new Map(e.properties.filter(p=>p.set==='TA_CoveringTrial').map(p=>[p.name,p.value]));
    const room=baseMap.get(props.get('RoomId'));
    if(e.geometry.kind!=='extrusion'||e.typeId!==null||e.materialId!==null||e.systemId!==null||e.phase!=='new'||!['floor','ceiling'].includes(props.get('Side'))||props.get('Status')!=='candidate-only'||props.get('EngineeringApproved')!==false||props.get('QuantityEligible')!==false||props.get('ActualMaterial')!=='unknown'||!room||room.category!=='space'||room.levelId!==e.levelId||!['SourceProjectSHA256','DecisionSHA256'].every(k=>typeof props.get(k)==='string'&&/^[a-f0-9]{64}$/.test(props.get(k))))fail('装修饰面仅接收明确来源、同层空间、未审批及不可正式计量的挤出候选');
  }
  const assigned=new Set();out.assignments=array(input.assignments??[],'BIM 属性分配',3000).map(v=>{keys(v,['objectId','typeId','materialId','systemId','phase','classification','properties'],'BIM 属性分配');const objectId=objectRefId(v.objectId,'分配对象 ID'),object=baseMap.get(objectId);if(!object)fail('BIM 分配引用了不存在的原生构件 '+objectId);if(assigned.has(objectId))fail('一个构件只能有一份属性分配 '+objectId);assigned.add(objectId);return {objectId,...metadata(v,object.category)};});
  if(out.authoring)out.authoring=normalizeAuthoringData(out.authoring,baseProject,out);
  if(input.federation!==undefined){out.federation=normalizeBimFederation(input.federation,{...baseProject,bim:out});for(const item of federationObjectRefs({...baseProject,bim:out}))unique(item.id,'参考模型构件');}
  if(input.engineering!==undefined)out.engineering=normalizeBimEngineering(input.engineering,{...baseProject,bim:out});
  out.suppressedDerivedIds=array(input.suppressedDerivedIds??[],'替换的派生楼板',100).map(v=>objectRefId(v,'派生楼板 ID'));if(new Set(out.suppressedDerivedIds).size!==out.suppressedDerivedIds.length)fail('派生楼板替换 ID 重复');
  const protectedSlabs=new Set(deriveStairGeometry({...baseProject,bim:out}).openings.map(o=>o.sourceSlabId??o.slabId));for(const s of out.suppressedDerivedIds){if(!baseProject.levels.some(l=>'slab-'+l.id===s))fail('替换的派生楼板不存在 '+s);if(protectedSlabs.has(s)&&!out.authoring?.slabs.some(slab=>slab.replacesDerivedId===s))fail('楼板 '+s+' 承载楼梯洞口，须保留其宿主关系或指定有实际洞口的创作替换楼板');if(assigned.has(s))fail('替换派生楼板前须显式移除其属性分配 '+s);}
  for(const slab of out.authoring?.slabs??[])if(slab.replacesDerivedId&&!out.suppressedDerivedIds.includes(slab.replacesDerivedId))fail('创作替换楼板须显式抑制原生楼板，避免重复实体 '+slab.replacesDerivedId);
  const elementIds=new Set([...baseMap.keys(),...out.elements.map(v=>v.id),...federationObjectRefs({...baseProject,bim:out}).map(v=>v.id)].filter(v=>!out.suppressedDerivedIds.includes(v)));
  for(const bar of out.elements.filter(e=>e.category==='rebar')){
    const host=bar.properties.find(p=>p.set==='TA_Reinforcement'&&p.name==='HostId');
    if(host&&(host.type!=='text'||host.value===bar.id||!elementIds.has(host.value)))fail('钢筋宿主引用无效 '+bar.id+'；请保留宿主，或显式在同批命令中移除其关联钢筋');
  }
  out.issues=array(input.issues??[],'BIM 协调问题',500).map(v=>{
    keys(v,['id','title','status','priority','discipline','assignedTo','description','elementIds','createdAt','modifiedAt','comments','viewpoint'],'BIM 问题');const issueId=id(v.id,'问题 ID');unique(issueId,'BIM 问题');const objectIds=array(v.elementIds??[],'问题构件',200).map(x=>objectRefId(x,'问题构件 ID'));if(new Set(objectIds).size!==objectIds.length)fail('问题构件 ID 重复');for(const x of objectIds)if(!elementIds.has(x))fail('BIM 问题引用了不存在的构件 '+x);
    const createdAt=iso(v.createdAt,'问题创建时间'),modifiedAt=iso(v.modifiedAt??v.createdAt,'问题更新时间');if(modifiedAt<createdAt)fail('问题更新时间不能早于创建时间');
    const comments=array(v.comments??[],'问题评论',200).map(c=>{keys(c,['id','author','text','createdAt'],'评论');return {id:id(c.id,'评论 ID'),author:text(c.author??'','评论作者',200,true),text:text(c.text,'评论内容',4000),createdAt:iso(c.createdAt,'评论时间')};});if(new Set(comments.map(c=>c.id)).size!==comments.length)fail('问题评论 ID 重复');
    let viewpoint=null;if(v.viewpoint!=null){keys(v.viewpoint,['eye','direction','up','scale'],'问题视点');const vector=(x,label)=>{if(!Array.isArray(x)||x.length!==3)fail(label+' 必须是三维向量');return x.map(n=>num(n,label,-100000,100000));};viewpoint={eye:vector(v.viewpoint.eye,'视点'),direction:vector(v.viewpoint.direction,'视向'),up:vector(v.viewpoint.up,'向上方向'),scale:num(v.viewpoint.scale,'正交视点比例',.001,100000)};const d=viewpoint.direction,u=viewpoint.up,dl=Math.hypot(...d),ul=Math.hypot(...u);if(dl<1e-9||ul<1e-9||Math.abs(d.reduce((s,n,i)=>s+n*u[i],0)/(dl*ul))>1e-5)fail('问题视点须有非零且垂直的视向和向上向量');viewpoint.direction=d.map(x=>x/dl);viewpoint.up=u.map(x=>x/ul);}
    return {id:issueId,title:text(v.title,'问题标题',240),status:choice(v.status??'open',['open','in-progress','resolved','accepted'],'问题状态'),priority:choice(v.priority??'normal',['low','normal','high','critical'],'问题优先级'),discipline:text(v.discipline??'coordination','问题专业',60),assignedTo:text(v.assignedTo??'','问题负责人',200,true),description:text(v.description??'','问题说明',5000,true),elementIds:objectIds,createdAt,modifiedAt,comments,viewpoint};
  });
  const settings=input.settings??{};keys(settings,['clashTolerance','clearance','currency'],'BIM 设置');out.settings={clashTolerance:num(settings.clashTolerance??.001,'碰撞容差',0,.1),clearance:num(settings.clearance??.05,'净距候选阈值',0,5),currency:choice(settings.currency??'CNY',['CNY','USD','EUR','GBP','JPY','HKD'],'币种')};
  return out;
}
