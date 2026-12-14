/** Executable BIM operations. Geometry, quantities, selection and coordination share one model. */
import {normalizeBuildingProject,createBuildingProject,analyzeBuildingProject,wallLength} from './building-project.js';
import {buildingMesh} from './building-io.js';
import {BIM_CATEGORIES,BIM_AUTHORED_CATEGORIES,emptyBimData,bimBaseObjectRefs,isQuantityReviewOnly} from './bim-schema.js';
import {elementGeometry,boxPart,geometryClashes,geometryBounds} from './bim-geometry.js';
import {deriveAuthoringObjects,authoringObjectRefs,authoringClearHeight} from './bim-authoring.js';
export {BIM_CATEGORIES,BIM_AUTHORED_CATEGORIES};

const clone=v=>structuredClone(v),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const catalogue=new Map(BIM_CATEGORIES.map(v=>[v.id,v]));
const emptyQuantities=()=>({length:0,area:0,grossVolume:0,netVolume:0,surfaceArea:0});
const id=prefix=>prefix+'-'+(globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const colours={wall:'#b3b4ad',door:'#a67a52',window:'#74adbb',space:'#99b9ad',slab:'#b5afa3',roof:'#89969a',stair:'#aab3ad',column:'#bca996',beam:'#c2ae98',foundation:'#9b9387',rebar:'#ba7346',pipe:'#48a7b6',duct:'#7fa7a9',cabletray:'#d4ad59',equipment:'#7a96b1',railing:'#687985',furniture:'#b39477',covering:'#bfb5a6'};
const hash=text=>{let n=0xcbf29ce484222325n;for(const c of text)n=BigInt.asUintN(64,(n^BigInt(c.codePointAt(0)))*0x100000001b3n);return n.toString(16).padStart(16,'0');};
const bounds=points=>points.length?geometryBounds(points):null;
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const sum=(rows,key)=>rows.reduce((n,v)=>n+(v[key]??0),0);

export function enableBimProject(input){const p=normalizeBuildingProject(input);if(p.bim)return p;p.schemaVersion=2;p.bim=emptyBimData();p.revision++;return normalizeBuildingProject(p);}
export function createBimProject(options={}){const {id:projectId,...baseOptions}=options,p=createBuildingProject(baseOptions);p.id=projectId??id('bim');p.name=options.name??'新建 BIM 项目';p.schemaVersion=2;p.bim=emptyBimData();return normalizeBuildingProject(p);}

function inheritedLock(project,object){const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level?.buildingId),opening=project.openings.find(o=>o.id===object.id)??project.bim?.authoring?.openings.find(o=>o.id===object.id),host=opening?(project.walls.find(w=>w.id===opening.wallId)??project.bim?.authoring?.walls.find(w=>w.id===opening.wallId)):null;return !!(level?.locked||building?.locked||host?.locked);}
function effective(project,object){
  const assigned=project.bim?.assignments.find(a=>a.objectId===object.id),own=object.source==='bim'?object:object.source==='authoring'?{...object,...assigned,typeId:assigned?.typeId??object.typeId,materialId:assigned?.materialId??object.materialId}:assigned??{};
  const type=project.bim?.types.find(t=>t.id===own.typeId),materialId=own.materialId??type?.materialId??null;
  const props=new Map((type?.properties??[]).map(p=>[JSON.stringify([p.set,p.name]),p]));for(const p of own.properties??[])props.set(JSON.stringify([p.set,p.name]),p);
  const system=project.bim?.systems.find(s=>s.id===own.systemId);
  return {typeId:type?.id??null,typeName:type?.name??null,materialId,material:project.bim?.materials.find(m=>m.id===materialId)??null,systemId:system?.id??null,phase:own.phase??'new',classification:own.classification??type?.classification??null,properties:[...props.values()],description:own.description??type?.description??'',locked:!!(object.locked||inheritedLock(project,object)),discipline:system?.discipline??catalogue.get(object.category).discipline};
}

/** Exact external area for nonoverlapping axis-aligned box cells, cancelling shared interfaces. */
function cellQuantities(parts){
  let volume=0,surfaceArea=0;const planes=new Map();
  for(const part of parts){const b=bounds(part.vertices),d=b.max.map((v,i)=>v-b.min[i]);volume+=d[0]*d[1]*d[2];surfaceArea+=2*(d[0]*d[1]+d[1]*d[2]+d[0]*d[2]);for(let axis=0;axis<3;axis++){const other=[0,1,2].filter(a=>a!==axis);for(const sign of [-1,1]){const coordinate=sign===1?b.max[axis]:b.min[axis],key=axis+':'+coordinate.toFixed(8);if(!planes.has(key))planes.set(key,{positive:[],negative:[]});planes.get(key)[sign===1?'positive':'negative'].push({u0:b.min[other[0]],u1:b.max[other[0]],v0:b.min[other[1]],v1:b.max[other[1]]});}}}
  // Only opposite faces in the same plane can cancel. Sweep the more selective
  // coordinate instead of comparing all six faces of every cell to each other.
  for(const {positive,negative} of planes.values()){
    if(!positive.length||!negative.length)continue;
    const all=[...positive,...negative],selectivity=axis=>{let min=Infinity,max=-Infinity,total=0;for(const r of all){min=Math.min(min,r[axis+'0']);max=Math.max(max,r[axis+'1']);total+=r[axis+'1']-r[axis+'0'];}return total/Math.max(1e-12,max-min);};
    const axis=selectivity('u')<=selectivity('v')?'u':'v',lo=axis+'0',hi=axis+'1',other=axis==='u'?'v':'u';
    positive.sort((a,b)=>a[lo]-b[lo]);negative.sort((a,b)=>a[lo]-b[lo]);let first=0;
    for(const a of positive){while(first<negative.length&&negative[first][hi]<=a[lo]+1e-10)first++;for(let j=first;j<negative.length&&negative[j][lo]<a[hi]-1e-10;j++){const b=negative[j],overlap=Math.max(0,Math.min(a[hi],b[hi])-Math.max(a[lo],b[lo]));if(overlap)surfaceArea-=2*overlap*Math.max(0,Math.min(a[other+'1'],b[other+'1'])-Math.max(a[other+'0'],b[other+'0']));}}
  }
  return {...emptyQuantities(),grossVolume:volume,netVolume:volume,surfaceArea:Math.max(0,surfaceArea)};
}
function surface(points,object,fill){return {points,fill,kind:'bim',id:object.id,meshKind:object.category,tone:1,alpha:object.category==='window'?.48:object.category==='space'?.25:1};}

export function listBimObjects(input){
  const p=normalizeBuildingProject(input),mesh=buildingMesh(p),groups=new Map();
  for(const o of mesh.objects){if(!groups.has(o.id))groups.set(o.id,[]);groups.get(o.id).push(boxPart(mesh.vertices.slice(o.vertexStart,o.vertexStart+o.vertexCount)));}
  const refs=bimBaseObjectRefs(p),walls=new Map(p.walls.map(w=>[w.id,w])),openings=new Map(p.openings.map(o=>[o.id,o])),spaces=new Map(p.spaces.map(s=>[s.id,s]));
  const output=refs.map(ref=>{
    const object={...ref,source:'base',geometry:null},meta=effective(p,object),parts=groups.get(ref.id)??[],q=cellQuantities(parts);let faces=[];
    if(ref.category==='wall'){const w=walls.get(ref.id);q.length=wallLength(w);q.grossVolume=q.length*w.height*w.thickness;q.area=q.netVolume/w.thickness;}
    else if(['door','window'].includes(ref.category)){const o=openings.get(ref.id);q.length=o.width;q.area=o.width*o.height;}
    else if(['slab','roof'].includes(ref.category)&&ref.id.startsWith('slab-')){const l=p.levels.find(l=>l.id===ref.levelId),b=p.buildings.find(b=>b.id===l.buildingId);q.area=q.netVolume/l.slabThickness;q.grossVolume=b.width*b.depth*l.slabThickness;q.length=l.slabThickness;}
    else if(ref.ifcClass==='IfcStairFlight'){const flight=mesh.stairs.stairs.flatMap(s=>s.flights).find(f=>f.id===ref.id);if(flight){q.length=distance(flight.start,flight.end);q.area=flight.boxes.reduce((s,b)=>s+b.width*b.depth,0);}}
    else if(ref.ifcClass==='IfcSlab'&&parts.length){const b=bounds(parts.flatMap(v=>v.vertices));q.length=b.max[2]-b.min[2];q.area=q.length?q.netVolume/q.length:0;}
    const fill=meta.material?.color??colours[ref.category];
    for(const part of parts)for(const f of part.faces)faces.push(surface(f.map(i=>part.vertices[i]),object,fill));
    if(ref.category==='space'){const s=spaces.get(ref.id),l=p.levels.find(l=>l.id===s.levelId),b=p.buildings.find(b=>b.id===l.buildingId);q.area=s.width*s.depth;q.netVolume=q.grossVolume=q.area*authoringClearHeight(p,l.id);q.surfaceArea=2*q.area+2*(s.width+s.depth)*authoringClearHeight(p,l.id);faces=[surface([[b.x+s.x,b.y+s.y,l.elevation+.008],[b.x+s.x+s.width,b.y+s.y,l.elevation+.008],[b.x+s.x+s.width,b.y+s.y+s.depth,l.elevation+.008],[b.x+s.x,b.y+s.y+s.depth,l.elevation+.008]],object,fill)];}
    return {...object,ifcClass:ref.ifcClass??catalogue.get(ref.category).ifcClass,...meta,bounds:bounds(faces.flatMap(f=>f.points)),quantities:q,parts,faces};
  });
  for(const e of p.bim?.elements??[]){const object={...e,source:'bim',buildingId:p.levels.find(l=>l.id===e.levelId).buildingId},meta=effective(p,object),g=elementGeometry(e,p),fill=meta.material?.color??colours[e.category];output.push({...object,ifcClass:catalogue.get(e.category).ifcClass,...meta,bounds:g.bounds,quantities:{...emptyQuantities(),...g.quantities},parts:g.parts,faces:g.faces.map(f=>surface(f.map(i=>g.vertices[i]),e,fill))});}
  for(const authored of deriveAuthoringObjects(p)){const {mesh,...object}=authored,meta=effective(p,object),fill=meta.material?.color??colours[object.category];output.push({...object,...meta,bounds:mesh.bounds,quantities:{...emptyQuantities(),...mesh.quantities},parts:object.category==='space'?[]:mesh.parts,faces:mesh.faces.map(f=>surface(f.map(i=>mesh.vertices[i]),object,fill))});}
  return output;
}
export function getBimObject(project,objectId){return listBimObjects(project).find(o=>o.id===objectId)??null;}

function lockedSignature(project,object){const meta=effective(project,object),type=project.bim?.types.find(t=>t.id===meta.typeId);return {object,meta,type,...(type?.construction?{constructionMaterials:type.construction.layers.map(l=>project.bim.materials.find(m=>m.id===l.materialId))}:{}),...(object.source==='authoring'?{vertices:deriveAuthoringObjects(project).find(o=>o.id===object.id)?.mesh.vertices}: {})};}
function ensureLocked(before,after,commands,allowUnlock){
  const refs=[...bimBaseObjectRefs(before).map(o=>({...o,source:'base'})),...before.bim.elements.map(o=>({...o,source:'bim'})),...authoringObjectRefs(before)];
  const next=new Map([...bimBaseObjectRefs(after).map(o=>({...o,source:'base'})),...after.bim.elements.map(o=>({...o,source:'bim'})),...authoringObjectRefs(after)].map(o=>[o.id,o]));
  for(const o of refs){const parentLocked=inheritedLock(before,o);const explicitlyUnlocked=allowUnlock&&commands.some(c=>c.collection==='elements'&&c.id===o.id&&c.op==='update'&&c.changes?.locked===false);if(!(parentLocked||(o.locked&&!explicitlyUnlocked)))continue;if(!next.has(o.id)||!same(lockedSignature(before,o),lockedSignature(after,next.get(o.id))))throw new RangeError('修改影响锁定构件 '+o.id+'；请先明确解锁构件及其父级');}
  for(const element of after.bim.elements){const previous=before.bim.elements.find(e=>e.id===element.id);if(inheritedLock(after,element)&&(!previous||!same(previous,element)))throw new RangeError('不能向锁定建筑或楼层新增、迁入或修改 BIM 构件 '+element.id);}
}

export function applyBimCommands(input,commands,{expectedRevision,allowUnlock=false}={}){
  const original=normalizeBuildingProject(input);if(expectedRevision!==undefined&&expectedRevision!==original.revision)throw new RangeError('BIM 修改起点已过期');const before=original.bim?original:enableBimProject(original),out=clone(before);
  if(!Array.isArray(commands)||!commands.length||commands.length>300)throw new RangeError('BIM 命令须为 1–300 项的数组');
  for(const c of commands){if(!c||typeof c!=='object'||Array.isArray(c))throw new TypeError('BIM 命令必须是对象');for(const k of Object.keys(c))if(!['op','collection','id','value','changes'].includes(k))throw new RangeError('BIM 命令未知字段 '+k);
    if(c.op==='settings'){out.bim.settings={...out.bim.settings,...clone(c.changes)};continue;}
    if(c.op==='suppress'){if(typeof c.value!=='boolean')throw new TypeError('楼板替换须显式指定布尔值');out.bim.suppressedDerivedIds=out.bim.suppressedDerivedIds.filter(v=>v!==c.id);if(c.value)out.bim.suppressedDerivedIds.push(c.id);continue;}
    if(!['elements','materials','types','systems','assignments','issues'].includes(c.collection))throw new RangeError('不支持的 BIM 对象集合');
    const items=out.bim[c.collection],key=c.collection==='assignments'?'objectId':'id',target=c.op==='add'?c.value?.[key]:c.id,index=items.findIndex(v=>v[key]===target);
    if(c.op==='add'){if(index>=0)throw new RangeError('新增 BIM 对象已存在 '+target);items.push(clone(c.value));}
    else if(c.op==='update'){if(index<0)throw new RangeError('BIM 修改对象不存在 '+target);if(!c.changes||typeof c.changes!=='object'||Array.isArray(c.changes))throw new TypeError('BIM 修改字段须为对象');if(key in c.changes)throw new RangeError('稳定 BIM ID 不能改写');if('locked'in c.changes&&!allowUnlock)throw new RangeError('锁定状态须由操作者明确修改');Object.assign(items[index],clone(c.changes));}
    else if(c.op==='remove'){if(index<0)throw new RangeError('BIM 删除对象不存在 '+target);items.splice(index,1);}
    else throw new RangeError('不支持的 BIM 命令');
  }
  const pendingCoveringIds=new Set(before.bim.elements.filter(e=>e.category==='covering').map(e=>e.id));
  if(out.bim.elements.some(e=>pendingCoveringIds.has(e.id)&&e.category!=='covering'))throw new RangeError('待审装修饰面不能通过类别修改取得计量资格');
  const result=normalizeBuildingProject(out);ensureLocked(before,result,commands,allowUnlock);result.revision=original.revision+1;result.provenance.geometryReviewed=false;return result;
}

const QUANTITY_ASSUMPTIONS=[
  '长度单位 m，面积 m²，体积 m³，密度 kg/m³，质量 kg；材料单价按币种/m³，碳因子 kgCO₂e/kg。未填写的系数保留未知，已知合计不代表完整总造价或全生命周期碳排放。',
  '实体数量按各构件几何分别计量，扣除本构件的显式孔洞与空心截面；相交构件之间未做布尔合并或计价规则扣减。',
  '空间是非实体体积，不计入实体材料体积、质量、价格和碳排放。不同类别的面积口径不同，不应相加作为法定建筑面积。',
  '基础建筑墙和门窗使用直墙及简化板体；楼梯采用分段协调实体。构件净体积估算不能替代项目清单计价、施工节点、配筋或专业审核。',
  '圆形截面的体积和面积按解析圆计算，屏幕与碰撞使用明确的离散圆面；材料密度、单价和碳因子由使用者提供。',
];
export function bimQuantities(input,{objectIds=null}={}){
  if(objectIds!==null&&!Array.isArray(objectIds))throw new TypeError('计量对象范围须为 ID 数组');
  const p=normalizeBuildingProject(input),included=objectIds===null?null:new Set(objectIds),objects=listBimObjects(p).filter(o=>!included||included.has(o.id)),rows=objects.map(o=>{const q=o.quantities,reviewOnly=isQuantityReviewOnly(o),physical=o.category!=='space'&&!o.assembly&&o.phase!=='demolished',v=physical?q.netVolume:0,m=o.material;
    const layers=physical&&!reviewOnly&&o.materialLayers?.length?o.materialLayers.map(l=>{const material=p.bim.materials.find(m=>m.id===l.materialId);return {mass:material?.density==null?null:l.netVolume*material.density,cost:material?.unitCost==null?null:l.netVolume*material.unitCost,carbon:material?.density==null||material?.carbonFactor==null?null:l.netVolume*material.density*material.carbonFactor};}):null;const values={mass:physical&&!reviewOnly&&m?.density!=null?v*m.density:null,cost:physical&&!reviewOnly&&m?.unitCost!=null?v*m.unitCost:null,carbon:physical&&!reviewOnly&&m?.density!=null&&m?.carbonFactor!=null?v*m.density*m.carbonFactor:null};if(layers)for(const field of ['mass','cost','carbon'])values[field]=layers.every(l=>l[field]!==null)?sum(layers,field):null;return {id:o.id,name:o.name,category:o.category,discipline:o.discipline,levelId:o.levelId,typeId:o.typeId,materialId:o.materialId,systemId:o.systemId,phase:o.phase,count:1,...q,physical,...values,...(reviewOnly?{quantityEligible:false,reviewOnly:true}:{}),...(layers?{compositeMaterial:true,knownMass:sum(layers,'mass'),knownCost:sum(layers,'cost'),knownCarbon:sum(layers,'carbon')}: {})};});
  const reviewOnly=rows.filter(r=>r.quantityEligible===false),eligible=rows.filter(r=>r.quantityEligible!==false),physical=eligible.filter(r=>r.physical),totals={count:rows.length,physicalCount:physical.length,netVolume:sum(physical,'netVolume'),area:sum(eligible,'area'),length:sum(eligible,'length'),spaceArea:sum(eligible.filter(r=>r.category==='space'),'area'),knownMass:physical.reduce((s,r)=>s+(r.knownMass??r.mass??0),0),knownCost:physical.reduce((s,r)=>s+(r.knownCost??r.cost??0),0),knownCarbon:physical.reduce((s,r)=>s+(r.knownCarbon??r.carbon??0),0),unpricedCount:physical.filter(r=>r.cost===null).length,unknownMassCount:physical.filter(r=>r.mass===null).length,unknownCarbonCount:physical.filter(r=>r.carbon===null).length};
  const byCategory=BIM_CATEGORIES.map(c=>({category:c.id,label:c.label,count:rows.filter(r=>r.category===c.id).length,netVolume:sum(physical.filter(r=>r.category===c.id),'netVolume'),area:sum(eligible.filter(r=>r.category===c.id),'area'),knownCost:physical.filter(r=>r.category===c.id).reduce((s,r)=>s+(r.knownCost??r.cost??0),0)})).filter(r=>r.count);
  const materialLayers=objects.filter(o=>!isQuantityReviewOnly(o)&&o.materialLayers?.length&&o.phase!=='demolished').flatMap(o=>o.materialLayers.map((layer,index)=>{const m=p.bim.materials.find(m=>m.id===layer.materialId);return {objectId:o.id,objectName:o.name,layerIndex:index,layerName:layer.name,materialId:layer.materialId,thickness:layer.thickness,netVolume:layer.netVolume,mass:m?.density==null?null:layer.netVolume*m.density,cost:m?.unitCost==null?null:layer.netVolume*m.unitCost,carbon:m?.density==null||m?.carbonFactor==null?null:layer.netVolume*m.density*m.carbonFactor};}));
  return {rows,totals,byCategory,materialLayers,...(reviewOnly.length?{reviewOnlyTotals:{count:reviewOnly.length,netVolume:sum(reviewOnly,'netVolume'),area:sum(reviewOnly,'area'),length:sum(reviewOnly,'length'),quantityEligible:false,objectIds:reviewOnly.map(r=>r.id)}}:{}),currency:p.bim?.settings.currency??'CNY',assumptions:[...QUANTITY_ASSUMPTIONS,...(reviewOnly.length?['明确不可计量的待审构件仅报告分离的原始参考几何量，不计入普通实体几何汇总；不可作为批准工程量、预算或碳核算。']:[])]};
}

export function runBimChecks(input,options={}){
  const p=normalizeBuildingProject(input),objects=listBimObjects(p),physical=objects.filter(o=>o.parts.length&&o.phase!=='demolished'),settings=p.bim?.settings??emptyBimData().settings;
  const collision=geometryClashes(physical,{tolerance:settings.clashTolerance,clearance:settings.clearance,...options});
  let clashes=collision.clashes;if(options.crossDisciplineOnly){const map=new Map(objects.map(o=>[o.id,o]));clashes=clashes.filter(c=>map.get(c.aId)?.discipline!==map.get(c.bId)?.discipline);}
  const checks=analyzeBuildingProject(p).checks.map((c,i)=>({...c,id:c.code+'-'+i}));
  const add=(code,title,status,message,objectIds=[])=>checks.push({id:code+'-'+hash(objectIds.join('|')),code,title,status,message,objectIds});
  const missing=physical.filter(o=>!o.materialId);if(missing.length)add('bim-material','实体材料分配','warning',missing.length+' 个实体构件尚未指定材料；质量和价格将保留未知。',missing.map(o=>o.id));
  for(const o of physical.filter(o=>['mechanical','plumbing','electrical'].includes(o.discipline)&&!o.systemId))add('bim-system','机电系统归属','warning','构件 '+o.name+' 尚未加入机电系统。',[o.id]);
  for(const c of clashes)add('bim-'+c.kind,c.kind==='hard'?'实体碰撞':'净距复核候选',c.kind==='hard'?'fail':'warning',c.kind==='hard'?'凸分解实体相交；离散圆截面、构造连接和容差需要结合项目复核。':'包围盒距离下界小于所设阈值，需复核实际表面净距。',[c.aId,c.bId]);
  if(collision.truncated)add('bim-budget','碰撞范围未全部完成','warning','已达到本次对数、结果或几何复杂度上限；结果不是全模型检查完成。请减少检查范围后重试。');
  for(const issue of p.bim?.issues??[])if(['open','in-progress'].includes(issue.status))add('bim-issue',issue.title,'warning',issue.description,issue.elementIds);
  return {checks,clashes,summary:{hardClashes:clashes.filter(c=>c.kind==='hard').length,clearanceCandidates:clashes.filter(c=>c.kind==='clearance').length,missingMaterials:missing.length,openIssues:(p.bim?.issues??[]).filter(i=>['open','in-progress'].includes(i.status)).length,truncated:collision.truncated,testedPairs:collision.testedPairs,engineeringApproved:false},method:collision.method};
}

export function createBimIssueFromClash(input,clash,options={}){
  const p=enableBimProject(input),pair=[clash.aId,clash.bId].sort(),issueId='coord-'+hash(pair.join('|')+'|'+clash.kind);
  if(p.bim.issues.some(i=>i.id===issueId))return p;
  const point=clash.point??[p.site.width/2,p.site.depth/2,0],offset=[8,-10,8],length=Math.hypot(...offset),direction=offset.map(v=>-v/length),up0=[0,0,1],dot=direction[2],up=up0.map((v,i)=>v-dot*direction[i]),un=Math.hypot(...up),now=new Date().toISOString();
  return applyBimCommands(p,[{op:'add',collection:'issues',value:{id:issueId,title:options.title??((clash.kind==='hard'?'碰撞：':'净距：')+pair.join(' / ')).slice(0,240),status:'open',priority:options.priority??'normal',discipline:'coordination',assignedTo:options.assignedTo??'',description:options.description??(clash.kind==='hard'?'检查报告的实体相交，需判断设计冲突或有意构造连接。':'实际净距待复核；当前为包围盒距离候选。'),elementIds:pair,createdAt:now,modifiedAt:now,comments:[],viewpoint:{eye:point.map((v,i)=>v+offset[i]),direction,up:up.map(v=>v/un),scale:20}}}]);
}

function comparable(o){return {name:o.name,category:o.category,levelId:o.levelId,buildingId:o.buildingId,typeId:o.typeId,materialId:o.materialId,material:o.material,systemId:o.systemId,phase:o.phase,locked:o.locked,description:o.description,classification:o.classification,properties:[...o.properties].sort((a,b)=>(a.set+'\u0000'+a.name).localeCompare(b.set+'\u0000'+b.name)),geometry:o.geometry??{shape:hash(JSON.stringify(o.faces.map(f=>f.points)))},bounds:o.bounds,quantities:o.quantities};}
export function compareBimProjects(before,after){
  const a=listBimObjects(before),b=listBimObjects(after),am=new Map(a.map(o=>[o.id,o])),bm=new Map(b.map(o=>[o.id,o])),added=b.filter(o=>!am.has(o.id)),removed=a.filter(o=>!bm.has(o.id)),modified=[];
  for(const o of b)if(am.has(o.id)){const x=comparable(am.get(o.id)),y=comparable(o),fields=Object.keys(y).filter(k=>!same(x[k],y[k]));if(fields.length)modified.push({id:o.id,name:o.name,fields});}
  const aq=bimQuantities(before),bq=bimQuantities(after);return {added,removed,modified,quantityDelta:{netVolume:bq.totals.netVolume-aq.totals.netVolume,knownCost:bq.totals.knownCost-aq.totals.knownCost},summary:{added:added.length,removed:removed.length,modified:modified.length}};
}
const csv=value=>{let s=String(value??'');if(typeof value==='string'&&/^\s*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
const table=(headers,rows)=>'\ufeff'+[headers,...rows].map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
export function exportBimQuantitiesCSV(project){const report=bimQuantities(project);return table(['ID','名称','类别','专业','楼层','类型','材料','阶段','计入实体合计','长度 m','类别面积 m²','毛体积 m³','净体积 m³','外表面积 m²','质量 kg','材料估价 '+report.currency,'材料碳估算 kgCO2e'],report.rows.map(r=>[r.id,r.name,r.category,r.discipline,r.levelId,r.typeId,r.materialId,r.phase,r.physical&&r.quantityEligible!==false,r.length,r.area,r.grossVolume,r.netVolume,r.surfaceArea,r.mass,r.cost,r.carbon]));}
export function exportBimScheduleCSV(project){return table(['ID','名称','IFC 类','类别','专业','楼层','类型','材料','系统','阶段','锁定','分类体系','分类代码','分类名称','属性 JSON'],listBimObjects(project).map(o=>[o.id,o.name,o.ifcClass,o.category,o.discipline,o.levelId,o.typeId,o.materialId,o.systemId,o.phase,o.locked,o.classification?.system,o.classification?.code,o.classification?.name,JSON.stringify(o.properties)]));}
export function exportBimOBJ(project){const rows=['# TensorArchitect BIM v0.9; metre; Z up.','# Physical mesh; circular sections are faceted. Native JSON/IFC retain analytic geometry.'];let offset=1;for(const o of listBimObjects(project).filter(o=>o.category!=='space')){if(!o.faces.length)continue;rows.push('g '+o.id);for(const f of o.faces){rows.push(...f.points.map(v=>'v '+v.map(x=>Number(x.toFixed(9))).join(' ')));rows.push('f '+f.points.map((_,i)=>offset+i).join(' '));offset+=f.points.length;}}return rows.join('\n')+'\n';}

/** Explicit example assumptions; this is demonstrator data, never a market quotation. */
export function createBimDemoProject(options={}){
  const p=createBimProject({width:28,depth:18,floorCount:2,...options,name:options.name??'双层办公楼 · BIM 综合示例'});
  p.bim.materials=[
    {id:'MAT-CONCRETE',name:'混凝土 · 演示假设',color:'#b7afa0',density:2400,unitCost:480,carbonFactor:.12,description:'示例输入，用于验证计量计算；密度、材料单价和碳因子须按实际项目更换，不是报价或认证数据。'},
    {id:'MAT-MASONRY',name:'砌体 · 演示假设',color:'#c8bda8',density:1800,unitCost:320,carbonFactor:.15,description:'演示系数，不包含人工、措施费或构造收口。'},
    {id:'MAT-STEEL',name:'钢材 · 演示假设',color:'#7d98a0',density:7850,unitCost:36000,carbonFactor:1.9,description:'体积单价演示值；并非实时价格。'},
    {id:'MAT-GLASS',name:'玻璃 · 演示假设',color:'#7ab2c0',density:2500,unitCost:null,carbonFactor:null,description:'价格与碳因子未配置，合计保留未知。'},
    {id:'MAT-WOOD',name:'木材 · 演示假设',color:'#ab845f',density:650,unitCost:null,carbonFactor:null,description:'简化门板示例，非门窗成品工程清单。'},
  ];
  const materialFor=c=>c==='space'?null:c==='wall'?'MAT-MASONRY':c==='window'?'MAT-GLASS':c==='door'||c==='furniture'?'MAT-WOOD':['pipe','duct','cabletray','equipment','railing','rebar'].includes(c)?'MAT-STEEL':'MAT-CONCRETE';
  p.bim.types=BIM_CATEGORIES.filter(c=>c.id!=='covering').map(c=>({id:'TYPE-'+c.id.toUpperCase(),name:c.label+' · 示例类型',category:c.id,materialId:materialFor(c.id),description:'可编辑示例类型',classification:{system:'TensorArchitect demo',code:c.id.toUpperCase(),name:c.label},properties:[{set:'TA_Identity',name:'DesignStatus',type:'text',value:'示例待复核',unit:''}]}));
  p.bim.systems=[{id:'SYS-AIR',name:'送风系统 S1',discipline:'mechanical',description:'物理管线示例，尚未做风量和压损计算。'},{id:'SYS-WATER',name:'给水系统 W1',discipline:'plumbing',description:'物理管线示例，尚未做流量和水力计算。'},{id:'SYS-POWER',name:'配电桥架 E1',discipline:'electrical',description:'桥架实体示例，未设计电气容量。'}];
  const add=(level,category,name,geometry,systemId=null)=>{const e={id:'BIM-'+level.id+'-'+category+'-'+(p.bim.elements.filter(e=>e.category===category&&e.levelId===level.id).length+1),name,category,levelId:level.id,typeId:'TYPE-'+category.toUpperCase(),materialId:null,systemId,phase:'new',locked:false,description:'BIM 综合演示构件',classification:null,properties:[],geometry};p.bim.elements.push(e);return e;};
  for(const level of p.levels){
    for(const x of [1.5,8.5,15.5,22.5])for(const y of [2,16])add(level,'column','框架柱 '+x+'/'+y,{kind:'box',x:x-.225,y:y-.225,z:0,width:.45,depth:.45,height:2.9,rotation:0});
    for(const y of [2,16])add(level,'beam','框架梁 Y'+y,{kind:'segment',start:[1.275,y,3.125],end:[22.725,y,3.125],section:'rectangle',width:.35,height:.45,wallThickness:0});
    add(level,'duct','送风主风管 · 与梁的协调示例',{kind:'segment',start:[8.5,1,3],end:[8.5,17,3],section:'rectangle',width:.6,height:.35,wallThickness:.005},'SYS-AIR');
    add(level,'pipe','给水横管',{kind:'segment',start:[2,8,2.7],end:[24,8,2.7],section:'circle',diameter:.16,wallThickness:.008},'SYS-WATER');
    add(level,'cabletray','电缆桥架',{kind:'segment',start:[3,9.5,2.8],end:[24,9.5,2.8],section:'rectangle',width:.35,height:.12,wallThickness:.004},'SYS-POWER');
    add(level,'equipment','空调机组示例',{kind:'box',x:24,y:1.5,z:.2,width:1.4,depth:1,height:1.6,rotation:0},'SYS-AIR');
  }
  const ground=p.levels[0];for(const x of [1.5,8.5,15.5,22.5])for(const y of [2,16])add(ground,'foundation','独立基础 '+x+'/'+y,{kind:'box',x:x-.8,y:y-.8,z:-.7,width:1.6,depth:1.6,height:.7,rotation:0});
  add(ground,'pipe','给水立管',{kind:'segment',start:[2,8,-.3],end:[2,8,6.5],section:'circle',diameter:.16,wallThickness:.008},'SYS-WATER');
  add(ground,'furniture','带孔展示台',{kind:'extrusion',profile:[[3,3],[6,3],[6,4.5],[5,4.5],[5,5.5],[3,5.5]],holes:[[[3.5,3.5],[4.5,3.5],[4.5,4.3],[3.5,4.3]]],z:0,height:.85});
  p.bim.assignments=bimBaseObjectRefs(p).map(o=>({objectId:o.id,typeId:'TYPE-'+o.category.toUpperCase(),materialId:null,systemId:null,phase:'new',classification:null,properties:[]}));
  p.provenance={kind:'bim-demonstrator',reference:'TensorArchitect v0.9 BIM 综合示例',note:'构件、材料系数和机电系统为可编辑的演示输入。含有意保留的梁/风管协调问题，不能直接用于施工。',geometryReviewed:false};
  return normalizeBuildingProject(p);
}
