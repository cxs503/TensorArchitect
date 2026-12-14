/** Project-specific quantity allocation, in m³. Canonical BIM quantities are
 * never changed. Every lower-priority polyhedral solid is clipped against the
 * original solids of all higher-priority objects; the remaining convex cells
 * form a disjoint partition, so a triple joint cannot be deducted twice.
 * Floating-point clipping is exact for the represented planar geometry within
 * the reported numerical tolerance. Analytic circles are deliberately excluded.
 */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {listBimObjects,BIM_CATEGORIES} from './bim-model.js';
import {isQuantityReviewOnly} from './bim-schema.js';
import {stableEngineeringHash} from './bim-engineering-math.js';

export const BIM_MEASUREMENT_DEFAULT_PRIORITY = Object.freeze(['foundation','column','beam','slab','wall']);
export const BIM_MEASUREMENT_LIMITS = Object.freeze({maxObjects:2000,maxPairs:250000,maxOperations:200000,maxPieces:100000,maxEvidence:10000});
const HARD_LIMITS = {maxObjects:10000,maxPairs:1000000,maxOperations:2000000,maxPieces:500000,maxEvidence:100000};
const CATEGORIES = new Set(BIM_CATEGORIES.map(c=>c.id));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),add=(a,b)=>a.map((v,i)=>v+b[i]),mul=(a,s)=>a.map(v=>v*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>Math.hypot(...a),unit=a=>{const n=norm(a);return n>0?mul(a,1/n):null;};
const mean=points=>[0,1,2].map(i=>points.reduce((s,p)=>s+p[i],0)/points.length);
const compare=(a,b)=>a<b?-1:a>b?1:0;
const volumeOf=pieces=>pieces.reduce((n,p)=>n+p.volume,0);
const distance=(p,plane)=>dot(sub(p,plane.origin),plane.normal);
const boundsOf=vertices=>({min:[0,1,2].map(i=>Math.min(...vertices.map(p=>p[i]))),max:[0,1,2].map(i=>Math.max(...vertices.map(p=>p[i])))});
const overlap=(a,b,eps)=>a&&b&&a.min.every((v,i)=>Math.min(a.max[i],b.max[i])-Math.max(v,b.min[i])>eps);
const nearPoint=(a,b,eps)=>norm(sub(a,b))<=eps;
const copy=value=>structuredClone(value);
function plain(value,label){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');return value;}
function allowed(value,keys,label){plain(value,label);for(const key of Object.keys(value))if(!keys.includes(key))throw new TypeError(label+' 含未知字段 '+key);}
function text(value,label,max=1000){if(typeof value!=='string'||!value.trim()||value.length>max)throw new TypeError(label+' 必须为非空、长度不超过 '+max+' 的文字');return value;}

/** No partial report is returned when a work quota is exceeded. */
export class MeasurementLimitError extends RangeError {
  constructor(limit,stats){super('工程计量超过 '+limit+' 计算上限；本次未返回部分计量结果');this.name='MeasurementLimitError';this.code='MEASUREMENT_LIMIT_EXCEEDED';this.limit=limit;this.stats=copy(stats);}
}
function optionsOf(input){
  allowed(input,['priority','objectPriority','rule','tolerance',...Object.keys(HARD_LIMITS)],'计量规则');
  const out={priority:copy(input.priority??BIM_MEASUREMENT_DEFAULT_PRIORITY),objectPriority:copy(input.objectPriority??[]),tolerance:input.tolerance??1e-8};
  for(const key of ['priority','objectPriority']){if(!Array.isArray(out[key])||out[key].length>(key==='priority'?CATEGORIES.size:10000)||out[key].some(v=>typeof v!=='string'||!v)||new Set(out[key]).size!==out[key].length)throw new TypeError(key+' 必须为无重复的有界 ID 数组');}
  if(out.priority.some(id=>!CATEGORIES.has(id)))throw new RangeError('计量优先级含未知构件类别');
  if(typeof out.tolerance!=='number'||!Number.isFinite(out.tolerance)||out.tolerance<1e-10||out.tolerance>1e-5)throw new RangeError('计量容差须为 1e-10–1e-5 m');
  for(const [key,hard] of Object.entries(HARD_LIMITS)){const value=input[key]??BIM_MEASUREMENT_LIMITS[key];if(!Number.isInteger(value)||value<0||value>hard)throw new RangeError(key+' 必须为 0–'+hard+' 的整数');out[key]=value;}
  const rule=input.rule??{};allowed(rule,['id','name','source','basis','confirmed'],'项目计量依据');
  out.rule={id:text(rule.id??'project-priority-deduction-v1','规则 ID',100),name:text(rule.name??'项目构件优先保留规则','规则名称',200),source:text(rule.source??'软件默认示例排序；需要项目人员确认','规则来源'),basis:text(rule.basis??'显式构件优先级先于类别排序；同序按稳定 ID 保留交叠实体。所有参与类别均按此项目规则扣减。该排序不代表国家或地方计量规范。','规则依据',4000),confirmed:rule.confirmed??false};
  if(typeof out.rule.confirmed!=='boolean')throw new TypeError('规则确认状态必须为布尔值');return out;
}
function consume(context,key,limit,amount=1){context.stats[key]+=amount;if(context.stats[key]>context.options[limit])throw new MeasurementLimitError(limit,context.stats);}
function faceNormal(face){for(let i=1;i<face.length-1;i++){const normal=unit(cross(sub(face[i],face[0]),sub(face[i+1],face[0])));if(normal)return normal;}return null;}
function cleanFace(input,eps){
  let face=[];for(const p of input)if(!face.length||!nearPoint(face.at(-1),p,eps))face.push(p);
  if(face.length>1&&nearPoint(face[0],face.at(-1),eps))face.pop();
  let changed=true;while(changed&&face.length>=3){changed=false;const next=[];for(let i=0;i<face.length;i++){const a=sub(face[i],face[(i+face.length-1)%face.length]),b=sub(face[(i+1)%face.length],face[i]);if(norm(cross(a,b))<=eps*Math.max(norm(a),norm(b))&&dot(a,b)>=-eps*eps){changed=true;continue;}next.push(face[i]);}face=next;}
  return face.length>=3&&faceNormal(face)?face:null;
}
function uniquePoints(points,eps){const result=[];for(const point of points)if(!result.some(p=>nearPoint(p,point,eps)))result.push(point);return result;}
function polyhedron(input,context,{validate=false}={}){
  const eps=context.options.tolerance,faces=input.map(f=>cleanFace(f,eps)).filter(Boolean);if(faces.length<4)return null;
  const vertices=uniquePoints(faces.flat(),eps);if(vertices.length<4)return null;
  const centre=mean(vertices),planes=[];let volume=0;
  for(const face of faces){let normal=faceNormal(face);if(dot(normal,sub(centre,face[0]))>0){face.reverse();normal=mul(normal,-1);}
    const plane={normal,origin:face[0]};
    if(validate&&vertices.some(v=>distance(v,plane)>eps*4))throw new RangeError('计量凸单元具有非平面或非凸面');
    if(!planes.some(p=>dot(p.normal,normal)>1-1e-12&&Math.abs(distance(face[0],p))<=eps*4))planes.push(plane);
    const a=sub(face[0],centre);for(let i=1;i<face.length-1;i++)volume+=dot(a,cross(sub(face[i],centre),sub(face[i+1],centre)))/6;
  }
  if(!Number.isFinite(volume)||volume<=0)return null;
  consume(context,'createdPieces','maxPieces');return {faces,vertices,planes,bounds:boundsOf(vertices),volume};
}
function capFace(points,normal,eps){
  const vertices=uniquePoints(points,eps);if(vertices.length<3)return null;
  const origin=mean(vertices),axis=unit(sub(vertices[0],origin));if(!axis)return null;const other=cross(normal,axis);
  vertices.sort((a,b)=>Math.atan2(dot(sub(a,origin),other),dot(sub(a,origin),axis))-Math.atan2(dot(sub(b,origin),other),dot(sub(b,origin),axis)));
  return cleanFace(vertices,eps);
}
/** Both halfspaces share the same intersection vertices, avoiding independent
 * rounding on each side of a cut. All near-plane vertices are projected onto it.
 */
function splitPolyhedron(poly,plane,context){
  consume(context,'planeOperations','maxOperations');const eps=context.options.tolerance,ds=poly.vertices.map(p=>distance(p,plane));
  if(Math.max(...ds)<=eps)return {inside:poly,outside:null};
  if(Math.min(...ds)>=-eps)return {inside:null,outside:poly};
  const inside=[],outside=[],cut=[];
  for(const face of poly.faces){const lower=[],upper=[];
    for(let i=0;i<face.length;i++){let a=face[i],b=face[(i+1)%face.length],da=distance(a,plane),db=distance(b,plane);
      if(Math.abs(da)<=eps){a=sub(a,mul(plane.normal,da));da=0;}if(Math.abs(db)<=eps){b=sub(b,mul(plane.normal,db));db=0;}
      if(da<=0)lower.push(a);if(da>=0)upper.push(a);if(da===0)cut.push(a);
      if(da*db<0){const hit=add(a,mul(sub(b,a),da/(da-db)));lower.push(hit);upper.push(hit);cut.push(hit);}
    }
    if(lower.length>=3)inside.push(lower);if(upper.length>=3)outside.push(upper);
  }
  const cap=capFace(cut,plane.normal,eps);if(cap){inside.push(cap);outside.push([...cap].reverse());}
  const a=polyhedron(inside,context),b=polyhedron(outside,context),total=(a?.volume??0)+(b?.volume??0);
  // A failed solid split must never silently erase volume.
  const scale=poly.bounds.max.map((v,i)=>v-poly.bounds.min[i]);const errorBound=Math.max(poly.volume*1e-7,eps*(scale[0]*scale[1]+scale[1]*scale[2]+scale[2]*scale[0])*4);
  if(Math.abs(total-poly.volume)>errorBound)throw new RangeError('计量切分体积不守恒；未返回结果');
  return {inside:a,outside:b};
}
function subtractConvex(first,second,context){
  if(!overlap(first.bounds,second.bounds,context.options.tolerance))return [first];
  context.stats.partPairs++;let remaining=first;const outside=[];
  for(const plane of second.planes){const split=splitPolyhedron(remaining,plane,context);if(split.outside)outside.push(split.outside);remaining=split.inside;if(!remaining)return [first];}
  return outside;
}
function prepareObject(object,index,context){
  const row={id:object.id,name:object.name,category:object.category,levelId:object.levelId,materialId:object.materialId,phase:object.phase,priorityIndex:index,physical:object.category!=='space'&&!object.assembly&&object.phase!=='demolished',rawVolume:object.quantities.netVolume,grossVolume:object.quantities.grossVolume,deductedVolume:null,measuredNetVolume:null,status:'measured',method:'polyhedral-convex-difference',diagnostics:[]};
  if(!row.physical){row.status='excluded';row.method=null;row.diagnostics.push({code:object.category==='space'?'non-physical-space':object.assembly?'assembly-container':'demolished-phase'});return {object,row,parts:[],index};}
  if(isQuantityReviewOnly(object)){row.status='unsupported';row.method=null;row.diagnostics.push({code:object.category==='covering'?'review-only-covering':'review-only-object',message:'待审构件不可正式计量'});return {object,row,parts:[],index};}
  if(object.geometry?.transverseBores){row.method='analytic-transverse-bores';return {object,row,parts:[],index};}
  if(object.geometry?.kind==='segment'&&object.geometry.section==='circle'){row.status='unsupported';row.method=null;row.diagnostics.push({code:'analytic-circle-not-supported',message:'圆形截面的规范原始体积为解析值；未使用显示分面冒充精确布尔扣减。'});return {object,row,parts:[],index};}
  let parts=[];
  try{parts=(object.parts??[]).map(p=>polyhedron(p.faces.map(f=>f.map(i=>p.vertices[i])),context,{validate:true}));
    if(!parts.length||parts.some(p=>!p))throw new RangeError('没有完整的闭合凸单元');
    const geometricVolume=volumeOf(parts),allowedError=Math.max(row.rawVolume*2e-7,context.options.tolerance**3*100);
    if(Math.abs(geometricVolume-row.rawVolume)>allowedError)throw new RangeError('凸单元体积与原始净体积不匹配');
    row.polyhedralVolume=geometricVolume;
  }catch(error){if(error instanceof MeasurementLimitError)throw error;row.status='unsupported';row.method=null;row.diagnostics.push({code:'invalid-polyhedral-partition',message:String(error.message)});parts=[];}
  return {object,row,parts,index};
}
function candidateBlockers(items,context){
  const blockers=new Map(items.map(item=>[item.index,[]])),eps=context.options.tolerance;
  const physical=items.filter(item=>item.row.physical),bounded=physical.filter(item=>item.object.bounds).sort((a,b)=>a.object.bounds.min[0]-b.object.bounds.min[0]||a.index-b.index),unbounded=physical.filter(item=>!item.object.bounds);
  const addPair=(a,b)=>{const [first,second]=a.index<b.index?[a,b]:[b,a];blockers.get(second.index).push(first);context.stats.candidatePairs++;};
  for(let i=0;i<bounded.length;i++)for(let j=i+1;j<bounded.length;j++){const a=bounded[i],b=bounded[j];if(b.object.bounds.min[0]>=a.object.bounds.max[0]-eps)break;consume(context,'broadPhaseTests','maxPairs');if(overlap(a.object.bounds,b.object.bounds,eps))addPair(a,b);}
  for(const a of unbounded)for(const b of physical)if(a.index!==b.index&&(b.object.bounds||a.index<b.index)){consume(context,'broadPhaseTests','maxPairs');addPair(a,b);}
  for(const values of blockers.values())values.sort((a,b)=>a.index-b.index);return blockers;
}

/** Explicit project measurement, separate from bimQuantities(). Object overrides
 * precede category priority. Unlisted categories follow lexically; same-category
 * ties use the stable object ID, independently of source-array order.
 * Unknown geometry in a higher-priority overlapping AABB conservatively blocks
 * an exact result for the lower object. No inferred circular subtraction occurs.
 */
export function measureBimQuantities(input,options={}){
  const p=normalizeBuildingProject(input),config=optionsOf(options),objects=listBimObjects(p),stats={objects:objects.length,physicalObjects:0,broadPhaseTests:0,candidatePairs:0,partPairs:0,planeOperations:0,createdPieces:0,peakRemainingPieces:0,evidence:0};
  const context={options:config,stats};if(objects.length>config.maxObjects)throw new MeasurementLimitError('maxObjects',stats);
  const ids=new Set(objects.map(o=>o.id));if(config.objectPriority.some(id=>!ids.has(id)))throw new RangeError('显式计量优先级引用了不存在的原生构件');
  const rank=(array,id)=>{const i=array.indexOf(id);return i<0?Infinity:i;};
  objects.sort((a,b)=>rank(config.objectPriority,a.id)-rank(config.objectPriority,b.id)||rank(config.priority,a.category)-rank(config.priority,b.category)||compare(a.category,b.category)||compare(a.id,b.id));
  const items=objects.map((object,index)=>prepareObject(object,index,context)),blockers=candidateBlockers(items,context),deductions=[];
  for(const item of items){const {row,parts}=item;if(!row.physical)continue;stats.physicalObjects++;if(row.status==='unsupported')continue;
    const higher=blockers.get(item.index);
    if(row.method==='analytic-transverse-bores'){
      if(higher.length){
        row.status='blocked';
        row.diagnostics=higher.map(v=>({code:'analytic-bore-overlap',objectId:v.row.id,message:'圆孔梁与优先实体的包围盒相交，尚无精确交叠扣减。'}));
      }else{
        row.deductedVolume=0;row.measuredNetVolume=row.rawVolume;
      }
      continue;
    }
    const unknown=higher.filter(v=>v.row.status==='unsupported'||v.row.method==='analytic-transverse-bores');
    if(unknown.length){row.status='blocked';row.diagnostics=unknown.map(v=>({code:'unsupported-higher-priority-solid',objectId:v.row.id,message:'更高优先级构件的包围盒相交，但其实体不支持精确扣减；本构件计量净体积保留未知。'}));continue;}
    let remaining=parts;stats.peakRemainingPieces=Math.max(stats.peakRemainingPieces,remaining.length);
    for(const owner of higher){if(!remaining.length)break;const before=volumeOf(remaining);
      for(const cutter of owner.parts){const next=[];for(const piece of remaining)next.push(...subtractConvex(piece,cutter,context));remaining=next;stats.peakRemainingPieces=Math.max(stats.peakRemainingPieces,remaining.length);if(!remaining.length)break;}
      const after=volumeOf(remaining),volume=Math.max(0,before-after);
      if(volume>Math.max(row.rawVolume*1e-12,config.tolerance**3)){consume(context,'evidence','maxEvidence');deductions.push({fromId:row.id,retainedById:owner.row.id,fromCategory:row.category,retainedByCategory:owner.row.category,fromPriorityIndex:item.index,retainedByPriorityIndex:owner.index,volume,beforeVolume:before,afterVolume:after,method:'remaining-convex-cells-difference'});}
    }
    const value=volumeOf(remaining);if(value>row.polyhedralVolume+Math.max(row.rawVolume*1e-7,config.tolerance**3*100))throw new RangeError('扣减后的体积超过原始实体体积；未返回结果');
    // Use the canonical analytic polyhedral raw volume as the starting quantity.
    // Subtraction is measured on the validated convex partition, preventing a
    // tiny floating-point tessellation error being reported as a joint deduction.
    row.deductedVolume=Math.min(row.rawVolume,Math.max(0,row.polyhedralVolume-value));row.measuredNetVolume=row.rawVolume-row.deductedVolume;row.remainingCellCount=remaining.length;
  }
  const rows=items.map(item=>item.row),physical=rows.filter(r=>r.physical),known=physical.filter(r=>r.status==='measured'),unknown=physical.filter(r=>r.status!=='measured');
  const sum=(values,key)=>values.reduce((n,r)=>n+r[key],0),totals={rawVolume:sum(physical,'rawVolume'),knownRawVolume:sum(known,'rawVolume'),knownDeductedVolume:sum(known,'deductedVolume'),knownMeasuredNetVolume:sum(known,'measuredNetVolume'),unknownRawVolume:sum(unknown,'rawVolume'),physicalCount:physical.length,measuredCount:known.length,unknownCount:unknown.length,excludedCount:rows.length-physical.length,complete:unknown.length===0};
  totals.measuredNetVolume=totals.complete?totals.knownMeasuredNetVolume:null;totals.deductedVolume=totals.complete?totals.knownDeductedVolume:null;
  const report={schemaVersion:1,projectId:p.id,projectRevision:p.revision,projectKey:buildingProjectKey(p),units:{length:'m',volume:'m³'},rule:config.rule,priority:config.priority,objectPriority:config.objectPriority,tolerance:config.tolerance,limits:Object.fromEntries(Object.keys(HARD_LIMITS).map(key=>[key,config[key]])),method:'sequential-convex-polyhedron-subtraction',scope:{nativePhysicalObjects:true,externalReferenceModelsIncluded:false,externalReferenceModelCount:p.bim?.federation?.models.length??0,materialLayerDeductions:false,statutoryMeasurementRules:false},rows,deductions,totals,stats,engineeringReviewed:false,assumptions:['原始净体积已包含自身明确孔洞及空心截面；本报告只增加项目优先级规则下的构件交叠扣减。','所有保留体积采用逐次凸单元差集；三构件及以上的重叠不会重复扣减。','保留优先级为项目约定，未自动套用法定清单、构造连接、钢筋或材料分层扣减规则。','数值容差只控制浮点几何，不代表合同中不计微小孔洞或微小体积的阈值。圆形、未知实体和外部参考模型没有被计入精确扣减。','原始 BIM 工程量保持不变；材料分层体积不可按整体净体积比例自动折算。']};
  if(items.some(item=>item.row.method==='analytic-transverse-bores'))report.assumptions.push('横向圆孔按解析体积扣除；与优先实体包围盒相交时保留交叠扣减未知。');
  // Change detection for saved/imported reports, not an authenticity signature.
  report.reportKey=stableEngineeringHash(report);return report;
}

/** Apply explicitly configured lifecycle m³ rates to this exact measurement.
 * Does not overwrite ordinary lifecycle/QTO results, infer units, prorate mixed
 * construction layers or sum the known subset of an incomplete item.
 */
export function priceBimMeasurement(input,report){
  const project=normalizeBuildingProject(input);plain(report,'工程计量报告');
  if(report.projectId!==project.id||report.projectRevision!==project.revision||report.projectKey!==buildingProjectKey(project)){const error=new RangeError('计量报告来源项目已变化；请重新计算后再套用项目单价');error.code='MEASUREMENT_STALE';throw error;}
  const {reportKey,...payload}=report;
  if(report.schemaVersion!==1||report.method!=='sequential-convex-polyhedron-subtraction'||report.units?.volume!=='m³'||reportKey!==stableEngineeringHash(payload)){const error=new RangeError('计量报告已改变或格式不受支持；未套价');error.code='MEASUREMENT_REPORT_CHANGED';throw error;}
  const objects=listBimObjects(project),byId=new Map(objects.map(o=>[o.id,o])),measured=new Map();
  if(!Array.isArray(report.rows)||report.rows.length!==objects.length)throw new RangeError('计量报告未完整对应当前原生构件');
  for(const row of report.rows){const object=byId.get(row.id);if(!object||measured.has(row.id)||!['measured','unsupported','blocked','excluded'].includes(row.status))throw new RangeError('计量报告构件不匹配');
    if(typeof row.rawVolume!=='number'||!Number.isFinite(row.rawVolume)||Math.abs(row.rawVolume-object.quantities.netVolume)>Math.max(1e-10,object.quantities.netVolume*1e-8))throw new RangeError('计量报告原始体积不匹配');
    if(row.status==='measured'&&isQuantityReviewOnly(object))throw new RangeError('待审构件不可使用标记为已计量的旧报告或修改报告');
    if(row.status==='measured'&&(!Number.isFinite(row.measuredNetVolume)||!Number.isFinite(row.deductedVolume)||row.measuredNetVolume<0||row.deductedVolume<0||Math.abs(row.measuredNetVolume+row.deductedVolume-row.rawVolume)>Math.max(1e-10,row.rawVolume*1e-8)))throw new RangeError('计量报告扣减体积无效');measured.set(row.id,row);
  }
  const rows=(project.bim?.engineering?.lifecycle.costItems??[]).map(item=>{
    const diagnostics=[],diagnose=(code,message,objectIds=[])=>diagnostics.push({code,message,objectIds}),selected=item.objectIds.map(id=>({object:byId.get(id),measurement:measured.get(id),id}));
    const volumeBasis=item.quantitySource==='netVolume'&&['m3','m³'].includes(item.unit.trim().toLowerCase());
    if(!volumeBasis)diagnose('incompatible-quantity-basis','此清单行未明确使用 netVolume 与 m3/m³ 单位；未将体积扣减套用于数量、面积、长度、质量或人工填写数量。');
    if(!report.rule.confirmed)diagnose('measurement-rule-unconfirmed','项目人员尚未确认本次优先级及计量依据。');
    if(!selected.length)diagnose('no-object-selection','此清单行未关联构件。');
    const missing=selected.filter(v=>!v.object||!v.measurement).map(v=>v.id);if(missing.length)diagnose('outside-measurement-scope','此清单行含外部参考或本报告未计量的构件。',missing);
    const unknown=selected.filter(v=>v.measurement&&v.measurement.status!=='measured').map(v=>v.id);if(unknown.length)diagnose('unknown-measured-quantity','此清单行包含不支持、待复核或非实体计量对象；未用已知子集替代完整清单数量。',unknown);
    const reviewOnly=selected.filter(v=>isQuantityReviewOnly(v.object)).map(v=>v.id);if(reviewOnly.length)diagnose('review-only-objects','待审构件不可正式套价。',reviewOnly);
    const layered=selected.filter(v=>v.object?.materialLayers?.length>1).map(v=>v.id);if(layered.length)diagnose('layer-volume-basis-unsupported','此清单行包含复合材料分层实体，当前扣减只计算整体实体，无法确定每层应扣体积。',layered);
    const materials=new Set(selected.filter(v=>v.object).map(v=>v.object.materialLayers?.length===1?v.object.materialLayers[0].materialId:v.object.materialId??null));
    if(materials.size>1)diagnose('mixed-material-basis','此清单行混合不同或未明确的材料口径，未以同一体积单价自动合并套价。',item.objectIds);
    const rawBaseQuantity=volumeBasis&&!missing.length&&selected.length?selected.reduce((n,v)=>n+v.measurement.rawVolume,0):null;
    const baseQuantity=diagnostics.length?null:selected.reduce((n,v)=>n+v.measurement.measuredNetVolume,0),calculatedQuantity=baseQuantity===null?null:baseQuantity*item.factor;
    if(item.unitRate===null)diagnose('unit-rate-unknown','此清单行没有明确综合单价。');
    const cost=calculatedQuantity===null||item.unitRate===null?null:calculatedQuantity*item.unitRate;
    return {...item,measurementReportKey:reportKey,rawBaseQuantity,baseQuantity,calculatedQuantity,cost,status:cost===null?'incomplete':'priced',diagnostics};
  });
  const totals=[...new Set(rows.map(r=>r.currency))].map(currency=>{const values=rows.filter(r=>r.currency===currency);return {currency,knownCost:values.reduce((n,r)=>n+(r.cost??0),0),unpricedCount:values.filter(r=>r.cost===null).length,complete:values.every(r=>r.cost!==null)};});
  return {status:!rows.length?'not-configured':rows.some(r=>r.cost===null)?'incomplete':'calculated',projectKey:report.projectKey,measurementReportKey:reportKey,rule:copy(report.rule),rows,totals,diagnostics:rows.flatMap(row=>row.diagnostics.map(d=>({itemId:row.id,...d}))),assumptions:['仅应用当前项目显式 m3/m³、netVolume 清单行的单价、数量乘数与币种。','未修改原始 BIM 工程量或原有清单计价结果；计量结果随项目变化失效。','包含不支持、混合材料、复合材料分层或未计量对象的清单行整体保留未知；未自动换算单位、汇率、税费或材料分层比例。']};
}
