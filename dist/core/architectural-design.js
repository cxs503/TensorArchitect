/** Explicit geometric and tabular design tools. Every criterion is supplied, never inferred as a code approval. */
import {normalizeBuildingProject, buildingProjectKey} from './building-project.js';
import {listBimObjects} from './bim-model.js';
import {authoringClearHeight} from './bim-authoring.js';

const VERSION='1.0.0', EPS=1e-9;
const COMMON=['仅计算本工具声明的几何或数值范围；输入来源和用户限值不等同于规范适用性审核。','输出须与实际场地、建筑功能、构造和专业条件核对，不能据此签发完整施工图。'];
const SOURCES={
  tin:{title:'Autodesk Civil 3D: About Composite Volumes',url:'https://help.autodesk.com/cloudhelp/2024/ENU/Civil3D-UserGuide/files/GUID-A3C76CEC-EE1F-45D4-8D34-E819EB51BD24.htm'},
  egress:{title:'NIST: Safety of Building Occupants, Building Egress',url:'https://www.nist.gov/el/fire/safety-building-occupants-building-egress'},
};
const clone=v=>structuredClone(v);
function fail(path,message){throw Object.assign(new TypeError(path+'：'+message),{path,code:'invalid_input'});}
function preflight(value,path='input',depth=0,state={seen:new Set(),count:0}){
  if(++state.count>500000||depth>36)fail(path,'输入超出资源范围');
  if(value===null||typeof value==='boolean')return;
  if(typeof value==='number'){if(!Number.isFinite(value))fail(path,'不接受非有限数值');return;}
  if(typeof value==='string'){if(value.length>2000000)fail(path,'文本过长');return;}
  if(!value||typeof value!=='object'||state.seen.has(value))fail(path,'必须是无循环的 JSON 数据');
  if(!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail(path,'必须是普通对象');
  state.seen.add(value);
  const names=Reflect.ownKeys(value);
  if(Array.isArray(value)){
    if(value.length>30000)fail(path,'数组过长');
    for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i))fail(path,'不接受稀疏数组');
  }
  for(const key of names){
    if(typeof key!=='string'||['__proto__','prototype','constructor'].includes(key))fail(path,'不接受原型或符号字段');
    if(Array.isArray(value)&&key==='length')continue;
    if(Array.isArray(value)&&(!/^(0|[1-9][0-9]*)$/.test(key)||Number(key)>=value.length))fail(path,'数组不能包含命名属性');
    const d=Object.getOwnPropertyDescriptor(value,key);if(!Object.hasOwn(d,'value'))fail(path+'.'+key,'不接受访问器');
    preflight(d.value,path+'.'+key,depth+1,state);
  }
  state.seen.delete(value);
}
function obj(v,p,allowed){if(!v||typeof v!=='object'||Array.isArray(v))fail(p,'须为对象');for(const k of Object.keys(v))if(!allowed.includes(k))fail(p+'.'+k,'未知字段');return v;}
function txt(v,p,max=2000){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))fail(p,'须为非空有界文本');return v.trim();}
function id(v,p){const s=txt(v,p,100);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s))fail(p,'ID 须使用字母、数字或 . _ : -');return s;}
function num(v,p,min=-1e8,max=1e8){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(p,'须为范围 '+min+'–'+max+' 内的有限数值');return Object.is(v,-0)?0:v;}
function pos(v,p,max=1e8){return num(v,p,Number.MIN_VALUE,max);}
function integer(v,p,min=0,max=1000000){num(v,p,min,max);if(!Number.isSafeInteger(v))fail(p,'须为整数');return v;}
function rows(v,p,max=1000,min=0){if(!Array.isArray(v)||v.length<min||v.length>max)fail(p,'须为 '+min+'–'+max+' 项数组');return v;}
function bool(v,p){if(typeof v!=='boolean')fail(p,'须为布尔值');return v;}
function choice(v,p,options){if(!options.includes(v))fail(p,'须为 '+options.join(' / '));return v;}
function unique(v,p,key='id'){const seen=new Set();for(const row of v){if(seen.has(row[key]))fail(p,'重复 ID '+row[key]);seen.add(row[key]);}return v;}
function basis(input){obj(input,'basis',['source','note']);return {source:txt(input.source,'basis.source'),...(input.note===undefined?{}:{note:txt(input.note,'basis.note',4000)})};}
function units(v){if(v!=='m')fail('units','几何输入单位须明确为 m');return 'm';}
function finiteOutput(v,p='output'){if(typeof v==='number'&&!Number.isFinite(v))throw new RangeError(p+' 产生非有限结果');if(v&&typeof v==='object')for(const[k,n]of Object.entries(v))finiteOutput(n,p+'.'+k);}
function table(id,title,columns,rows){return {id,title,columns:columns.map(c=>typeof c==='string'?{key:c,label:c}:c),rows};}
function issue(id,message,severity='warning'){return {id,severity,message};}
function cross(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
function area(poly){if(poly.length<3)return 0;const a=poly[0];let s=0;for(let i=1;i<poly.length-1;i++)s+=cross(a,poly[i],poly[i+1]);return s/2;}
function point(v,p){rows(v,p,2,2);return [num(v[0],p+'.x'),num(v[1],p+'.y')];}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function clipped(poly,value,sign=1){
  const out=[];if(!poly.length)return out;
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],va=value(a)*sign,vb=value(b)*sign,ina=va>=0,inb=vb>=0;
    if(ina)out.push(a);
    if(ina!==inb){const t=va/(va-vb);out.push(a.map((x,j)=>x+t*(b[j]-x)));}
  }
  return out;
}
function intersectionArea(a,b){let out=a.map(p=>p.slice(0,2)),boundary=area(b)<0?[...b].reverse():b;for(let i=0;i<3&&out.length;i++)out=clipped(out,p=>cross(boundary[i],boundary[(i+1)%3],p));return Math.abs(area(out));}
function integrateDifference(poly){let v=0;for(let i=1;i<poly.length-1;i++)v+=Math.abs(cross(poly[0],poly[i],poly[i+1]))/2*(poly[0][2]+poly[i][2]+poly[i+1][2])/3;return v;}
function planeGradient(points,key){const[a,b,c]=points,dx1=b.x-a.x,dy1=b.y-a.y,dx2=c.x-a.x,dy2=c.y-a.y,z1=b[key]-a[key],z2=c[key]-a[key],d=dx1*dy2-dx2*dy1;return [(z1*dy2-z2*dy1)/d,(dx1*z2-dx2*z1)/d];}

function siteGrading(input){
  obj(input,'input',['basis','units','nodes','triangles','contourElevationsM','roads']);const b=basis(input.basis);units(input.units);
  const nodes=unique(rows(input.nodes,'nodes',1500,3).map((n,i)=>{const p='nodes.'+i;obj(n,p,['id','x','y','existingZ','designZ','source']);return {id:id(n.id,p+'.id'),x:num(n.x,p+'.x'),y:num(n.y,p+'.y'),existingZ:num(n.existingZ,p+'.existingZ',-1e6,1e6),designZ:num(n.designZ,p+'.designZ',-1e6,1e6),source:txt(n.source,p+'.source')};}),'nodes');
  const xy=new Set();for(const n of nodes){const key=n.x+','+n.y;if(xy.has(key))fail('nodes','同一 XY 位置不能重复定义高程');xy.add(key);}
  const map=new Map(nodes.map(n=>[n.id,n]));
  const triangles=unique(rows(input.triangles,'triangles',500,1).map((t,i)=>{const p='triangles.'+i;obj(t,p,['id','nodeIds']);const ids=rows(t.nodeIds,p+'.nodeIds',3,3).map((v,j)=>id(v,p+'.nodeIds.'+j));if(new Set(ids).size!==3||ids.some(v=>!map.has(v)))fail(p,'三角形须引用三个不同的已有节点');const ns=ids.map(v=>map.get(v)),poly=ns.map(n=>[n.x,n.y]),a=Math.abs(area(poly));if(a<1e-8)fail(p,'三角形退化或面积低于 1e-8 m²');return {id:id(t.id,p+'.id'),nodeIds:ids,nodes:ns,poly,areaM2:a,bbox:[Math.min(...poly.map(p=>p[0])),Math.min(...poly.map(p=>p[1])),Math.max(...poly.map(p=>p[0])),Math.max(...poly.map(p=>p[1]))]};}),'triangles');
  for(let i=0;i<triangles.length;i++)for(let j=i+1;j<triangles.length;j++){
    const a=triangles[i],c=triangles[j];if(a.bbox[2]<=c.bbox[0]||c.bbox[2]<=a.bbox[0]||a.bbox[3]<=c.bbox[1]||c.bbox[3]<=a.bbox[1])continue;
    if(intersectionArea(a.poly,c.poly)>1e-8)fail('triangles','三角网存在重叠面积：'+a.id+' / '+c.id);
  }
  const meshEdges=new Map();for(const t of triangles)for(let i=0;i<3;i++){const a=t.nodes[i],c=t.nodes[(i+1)%3],key=[a.id,c.id].sort().join('|');if(!meshEdges.has(key))meshEdges.set(key,{a,c,uses:0});if(++meshEdges.get(key).uses>2)fail('triangles','三角网存在非流形边');}
  for(const {a,c} of meshEdges.values())for(const n of nodes){if(n.id===a.id||n.id===c.id)continue;const aa=[a.x,a.y],cc=[c.x,c.y],nn=[n.x,n.y];if(onSegment(aa,cc,nn))fail('triangles','节点 '+n.id+' 位于边 '+a.id+' / '+c.id+' 的内部；须先构造一致的共同三角网');}
  const used=new Set(triangles.flatMap(t=>t.nodeIds)),issues=[];if(used.size!==nodes.length)issues.push(issue('unused-nodes','有 '+(nodes.length-used.size)+' 个节点不属于计算三角网。'));
  const triangleRows=triangles.map(t=>{const d=t.nodes.map(n=>[n.x,n.y,n.designZ-n.existingZ]),fill=integrateDifference(clipped(d,p=>p[2])),cut=-integrateDifference(clipped(d,p=>p[2],-1)),eg=planeGradient(t.nodes,'existingZ'),dg=planeGradient(t.nodes,'designZ');return {id:t.id,nodeIds:t.nodeIds,areaM2:t.areaM2,cutM3:Math.max(0,cut),fillM3:Math.max(0,fill),netFillM3:fill-cut,existingSlope:Math.hypot(...eg),designSlope:Math.hypot(...dg),designGradient:dg};});
  const levels=rows(input.contourElevationsM??[],'contourElevationsM',50).map((v,i)=>num(v,'contourElevationsM.'+i,-1e6,1e6));if(new Set(levels).size!==levels.length)fail('contourElevationsM','等高线高程不得重复');
  const contours=levels.map(z=>{const segments=[],flatTriangleIds=[],seen=new Set();for(const t of triangles){const found=[];if(t.nodes.every(n=>Math.abs(n.designZ-z)<=EPS)){flatTriangleIds.push(t.id);continue;}const add=p=>{if(!found.some(q=>dist(p,q)<EPS))found.push(p);};for(let i=0;i<3;i++){const a=t.nodes[i],c=t.nodes[(i+1)%3],da=a.designZ-z,dc=c.designZ-z;if(Math.abs(da)<=EPS)add([a.x,a.y]);if(da*dc<0){const f=da/(da-dc);add([a.x+(c.x-a.x)*f,a.y+(c.y-a.y)*f]);}}if(found.length===2&&dist(...found)>EPS){const key=found.map(p=>p.map(v=>v.toFixed(8)).join(',')).sort().join('|');if(!seen.has(key)){seen.add(key);segments.push({a:found[0],b:found[1],triangleId:t.id});}}}return {elevationM:z,segments,flatTriangleIds};});
  const roadRows=unique(rows(input.roads??[],'roads',500).map((r,i)=>{const p='roads.'+i;obj(r,p,['id','from','to','maxAbsoluteGrade','source']);const a=map.get(id(r.from,p+'.from')),c=map.get(id(r.to,p+'.to'));if(!a||!c||a===c)fail(p,'道路须引用两个已有的不同节点');const horizontalM=Math.hypot(c.x-a.x,c.y-a.y);if(horizontalM<EPS)fail(p,'道路水平长度为零');const maxAbsoluteGrade=num(r.maxAbsoluteGrade,p+'.maxAbsoluteGrade',0,10),grade=(c.designZ-a.designZ)/horizontalM,pass=Math.abs(grade)<=maxAbsoluteGrade+EPS;const row={id:id(r.id,p+'.id'),from:a.id,to:c.id,horizontalM,riseM:c.designZ-a.designZ,grade,maxAbsoluteGrade,status:pass?'pass':'fail',source:txt(r.source,p+'.source')};if(!pass)issues.push(issue('road-grade-'+row.id,'道路 '+row.id+' 的绝对纵坡超过显式输入的限值。','error'));return row;}),'roads');
  const totals=triangleRows.reduce((s,r)=>({areaM2:s.areaM2+r.areaM2,cutM3:s.cutM3+r.cutM3,fillM3:s.fillM3+r.fillM3,netFillM3:s.netFillM3+r.netFillM3}),{areaM2:0,cutM3:0,fillM3:0,netFillM3:0});
  const edges=new Map();for(const t of triangles)for(let i=0;i<3;i++){const a=t.nodes[i],c=t.nodes[(i+1)%3],key=[a.id,c.id].sort().join('|');edges.set(key,{a:[a.x,a.y],b:[c.x,c.y],layer:'SITE_TIN'});}
  return {basis:b,results:{units:{length:'m',area:'m²',volume:'m³',slope:'1'},totals,triangles:triangleRows,contours,roads:roadRows,commonTriangulation:true,cutFillFactorsApplied:false},quantities:[{id:'cut',name:'几何挖方',value:totals.cutM3,unit:'m³'},{id:'fill',name:'几何填方',value:totals.fillM3,unit:'m³'}],tables:[table('grading','三角网挖填与坡度',[{key:'id',label:'三角形'},{key:'areaM2',label:'平面面积',unit:'m²'},{key:'cutM3',label:'挖方',unit:'m³'},{key:'fillM3',label:'填方',unit:'m³'},{key:'netFillM3',label:'净填方',unit:'m³'},{key:'designSlope',label:'设计面坡度',unit:'1'}],triangleRows),table('road-grades','道路纵坡',[{key:'id',label:'路线'},{key:'horizontalM',label:'水平长',unit:'m'},{key:'riseM',label:'高差',unit:'m'},{key:'grade',label:'纵坡',unit:'1'},{key:'maxAbsoluteGrade',label:'输入限值',unit:'1'},{key:'status',label:'数值核对'}],roadRows)],diagrams:[{id:'site-tin',title:'输入三角网与设计等高线',kind:'geometry',units:'m',lines:[...edges.values(),...contours.flatMap(c=>c.segments.map(s=>({a:s.a,b:s.b,layer:'CONTOUR_'+c.elevationM})))]}],issues};
}

/** A single source-derived planar room is deliberately not a native BIM space.
 * Keep measured and downstream-eligible area separate; missing height is never filled.
 * The production runner additionally checks the registered source record.
 */
function sourceFootprintSchedule(input){
  const b=basis(input.basis);units(input.units);
  if(input.project!==null||rows(input.roomData??[],'roomData',500).length||rows(input.openingData??[],'openingData',2400).length)fail('sourceFootprint','平面候选不得与原生 BIM 或门窗/房间属性混用');
  const p='sourceFootprint',r=obj(input.sourceFootprint,p,['id','name','levelId','profile','holes','sourceId','sourceSHA256','boundaryHandles','labelHandles','annotationHandle','annotationAreaM2','reviewStatus']);
  const rid=id(r.id,p+'.id'),name=txt(r.name,p+'.name',200),levelId=id(r.levelId,p+'.levelId'),sourceId=id(r.sourceId,p+'.sourceId');
  if(typeof r.sourceSHA256!=='string'||!/^[a-f0-9]{64}$/.test(r.sourceSHA256))fail(p+'.sourceSHA256','须为登记的 SHA-256');
  const handles=(value,key)=>{const result=rows(value,p+'.'+key,512,1).map((v,i)=>txt(v,p+'.'+key+'.'+i,160));if(new Set(result).size!==result.length)fail(p+'.'+key,'来源句柄重复');return result;};
  const boundaryHandles=handles(r.boundaryHandles,'boundaryHandles'),labelHandles=handles(r.labelHandles,'labelHandles');
  const reviewStatus=choice(r.reviewStatus,p+'.reviewStatus',['area-correlated','pending']);
  const annotationAreaM2=r.annotationAreaM2===null?null:pos(r.annotationAreaM2,p+'.annotationAreaM2');
  const annotationHandle=r.annotationHandle===null?null:txt(r.annotationHandle,p+'.annotationHandle',160);
  if((annotationAreaM2===null)!==(annotationHandle===null))fail(p,'面积标注及来源句柄必须同时提供或同时为空');
  if(annotationHandle!==null&&labelHandles.includes(annotationHandle))fail(p,'名称与面积标注不能使用同一来源句柄作为独立交叉核对');
  const outer=polygon(r.profile,p+'.profile'),holes=rows(r.holes??[],p+'.holes',20).map((h,i)=>polygon(h,p+'.holes.'+i));
  for(let j=0;j<holes.length;j++){
    if(!inside(holes[j][0],outer)||ringsTouch(holes[j],outer))fail(p,'孔洞必须严格位于房间外边界内');
    for(let k=0;k<j;k++)if(ringsTouch(holes[j],holes[k])||inside(holes[j][0],holes[k])||inside(holes[k][0],holes[j]))fail(p,'孔洞不得互相重叠、嵌套或接触');
  }
  const measuredAreaM2=Math.abs(area(outer))-holes.reduce((sum,h)=>sum+Math.abs(area(h)),0);
  if(measuredAreaM2<=EPS)fail(p,'扣洞后的面积必须为正');
  const perimeterM=[outer,...holes].reduce((sum,ring)=>sum+ring.reduce((n,pt,i)=>n+dist(pt,ring[(i+1)%ring.length]),0),0);
  // Fixed screening tolerance for source annotation reconciliation; NOT a code criterion.
  const toleranceM2=annotationAreaM2===null?null:Math.max(.05,.005*annotationAreaM2);
  const differenceM2=annotationAreaM2===null?null:Math.abs(measuredAreaM2-annotationAreaM2);
  const eligible=reviewStatus==='area-correlated'&&differenceM2!==null&&differenceM2<=toleranceM2;
  const issues=[issue('source-footprint-scope','仅有平面来源证据；未确认净高、实体、法定面积或专业设计条件。')];
  if(!eligible)issues.push(issue('source-footprint-unresolved','面积标注缺失、差异超出固定筛查阈值或候选尚未核对；保留实测几何，不向下游提供可用面积。','error'));
  const source={sourceId,sourceSHA256:r.sourceSHA256,boundaryHandles,labelHandles,annotationHandle,reviewStatus,registeredDigestOnly:true};
  const room={id:rid,name,levelId,areaM2:eligible?measuredAreaM2:null,measuredAreaM2,perimeterM,annotationAreaM2,differenceM2,toleranceM2,modelStructuralClearHeightM:null,use:null,occupants:null,requiredClearHeightM:null,heightStatus:'not-provided',source};
  return {basis:b,results:{projectId:null,projectRevision:null,projectKey:null,rooms:[room],openings:[],totals:{roomCount:1,spaceAreaM2:room.areaM2,doorCount:0,windowCount:0,knownOccupants:0,roomsWithoutOccupants:1},clearHeightScope:'unknown; no solid or volume generated',geometryScope:'single-source-planar-footprint',geometryEquivalenceVerified:false,sourceBytesVerified:false,areaEligibleForProvisionalBinding:eligible},quantities:eligible?[{id:rid,name,value:room.areaM2,unit:'m²'}]:[],tables:[table('source-footprint','来源平面空间面积复算',[{key:'id',label:'候选 ID'},{key:'levelId',label:'楼层'},{key:'measuredAreaM2',label:'实测面积',unit:'m²'},{key:'annotationAreaM2',label:'来源标注',unit:'m²'},{key:'differenceM2',label:'差异',unit:'m²'},{key:'toleranceM2',label:'筛查阈值',unit:'m²'},{key:'areaM2',label:'可绑定暂定面积',unit:'m²'},{key:'heightStatus',label:'净高状态'}],[room])],diagrams:[],issues};
}

function architecturalSchedules(input){
  obj(input,'input',['basis','units','project','roomData','openingData','sourceFootprint']);if(Object.hasOwn(input,'sourceFootprint'))return sourceFootprintSchedule(input);const b=basis(input.basis);units(input.units);const project=normalizeBuildingProject(input.project),objects=listBimObjects(project).filter(o=>o.phase!=='demolished'),byId=new Map(objects.map(o=>[o.id,o])),issues=[];
  const roomData=unique(rows(input.roomData??[],'roomData',500).map((r,i)=>{const p='roomData.'+i;obj(r,p,['objectId','use','occupants','requiredClearHeightM','source']);const objectId=id(r.objectId,p+'.objectId');if(byId.get(objectId)?.category!=='space')fail(p,'须引用当前模型的有效空间');return {objectId,use:txt(r.use,p+'.use',200),occupants:integer(r.occupants,p+'.occupants'),requiredClearHeightM:pos(r.requiredClearHeightM,p+'.requiredClearHeightM',30),source:txt(r.source,p+'.source')};}),'roomData','objectId');
  const openingData=unique(rows(input.openingData??[],'openingData',2400).map((r,i)=>{const p='openingData.'+i;obj(r,p,['objectId','code','fireRatingMinutes','uValueWPerM2K','source']);const objectId=id(r.objectId,p+'.objectId');if(!['door','window'].includes(byId.get(objectId)?.category))fail(p,'须引用当前模型的门或窗');return {objectId,code:txt(r.code,p+'.code',100),fireRatingMinutes:r.fireRatingMinutes==null?null:num(r.fireRatingMinutes,p+'.fireRatingMinutes',0,1000),uValueWPerM2K:r.uValueWPerM2K==null?null:pos(r.uValueWPerM2K,p+'.uValueWPerM2K',100),source:txt(r.source,p+'.source')};}),'openingData','objectId');
  const rm=new Map(roomData.map(r=>[r.objectId,r])),om=new Map(openingData.map(r=>[r.objectId,r]));
  const roomRows=objects.filter(o=>o.category==='space').map(o=>{const data=rm.get(o.id),clearHeightM=authoringClearHeight(project,o.levelId);if(!data)issues.push(issue('room-data-'+o.id,'空间 '+o.name+' 尚未提供功能、人数和净高要求。'));else if(clearHeightM+EPS<data.requiredClearHeightM)issues.push(issue('room-height-'+o.id,'空间 '+o.name+' 的模型结构净高低于输入要求。','error'));return {id:o.id,name:o.name,levelId:o.levelId,areaM2:o.quantities.area,modelStructuralClearHeightM:clearHeightM,use:data?.use??null,occupants:data?.occupants??null,requiredClearHeightM:data?.requiredClearHeightM??null,heightStatus:data?(clearHeightM+EPS>=data.requiredClearHeightM?'pass':'fail'):'not-provided',source:data?.source??null};});
  const openingRows=objects.filter(o=>['door','window'].includes(o.category)).map(o=>{const data=om.get(o.id),base=project.openings.find(r=>r.id===o.id),dimensions=o.dimensions??base;const widthM=dimensions?.width??o.quantities.length,heightM=dimensions?.height??(widthM>0?o.quantities.area/widthM:null);if(!data)issues.push(issue('opening-data-'+o.id,'门窗 '+o.name+' 尚未指定表编号及性能来源。'));return {id:o.id,name:o.name,levelId:o.levelId,kind:o.category,code:data?.code??null,widthM,heightM,openingAreaM2:o.quantities.area,fireRatingMinutes:data?.fireRatingMinutes??null,uValueWPerM2K:data?.uValueWPerM2K??null,source:data?.source??null};});
  if(!roomRows.length)issues.push(issue('no-rooms','当前模型没有可列入建筑房间表的空间对象。'));if(!openingRows.length)issues.push(issue('no-openings','当前模型没有可列入明细表的门窗对象。'));
  return {basis:b,results:{projectId:project.id,projectRevision:project.revision,projectKey:buildingProjectKey(project),rooms:roomRows,openings:openingRows,totals:{roomCount:roomRows.length,spaceAreaM2:roomRows.reduce((s,r)=>s+r.areaM2,0),doorCount:openingRows.filter(r=>r.kind==='door').length,windowCount:openingRows.filter(r=>r.kind==='window').length,knownOccupants:roomRows.reduce((s,r)=>s+(r.occupants??0),0),roomsWithoutOccupants:roomRows.filter(r=>r.occupants===null).length},clearHeightScope:'model structural clear height; finishes and services not deducted',geometryEquivalenceVerified:false},quantities:roomRows.map(r=>({id:r.id,name:r.name,value:r.areaM2,unit:'m²'})),tables:[table('rooms','建筑房间表',[{key:'id',label:'空间 ID'},{key:'name',label:'名称'},{key:'levelId',label:'楼层'},{key:'areaM2',label:'模型面积',unit:'m²'},{key:'modelStructuralClearHeightM',label:'结构净高',unit:'m'},{key:'use',label:'功能'},{key:'occupants',label:'输入人数'},{key:'heightStatus',label:'净高核对'}],roomRows),table('openings','门窗明细表',[{key:'id',label:'构件 ID'},{key:'code',label:'表编号'},{key:'kind',label:'种类'},{key:'levelId',label:'楼层'},{key:'widthM',label:'宽',unit:'m'},{key:'heightM',label:'高',unit:'m'},{key:'fireRatingMinutes',label:'输入耐火时间',unit:'min'},{key:'uValueWPerM2K',label:'输入传热系数',unit:'W/(m²·K)'}],openingRows)],diagrams:[],issues};
}

function architecturalEgress(input){
  obj(input,'input',['basis','units','nodes','edges','criteria','assignments']);const b=basis(input.basis);units(input.units);
  obj(input.criteria,'criteria',['maxTravelM','minWidthM','capacityPersonsPerM','minimumReachableExits','source']);const c={maxTravelM:pos(input.criteria.maxTravelM,'criteria.maxTravelM',10000),minWidthM:pos(input.criteria.minWidthM,'criteria.minWidthM',100),capacityPersonsPerM:pos(input.criteria.capacityPersonsPerM,'criteria.capacityPersonsPerM',100000),minimumReachableExits:integer(input.criteria.minimumReachableExits,'criteria.minimumReachableExits',1,20),source:txt(input.criteria.source,'criteria.source')};
  const nodes=unique(rows(input.nodes,'nodes',300,2).map((n,i)=>{const p='nodes.'+i;obj(n,p,['id','label','kind','x','y','occupants','clearWidthM','source']);const kind=choice(n.kind,p+'.kind',['room','junction','exit']),out={id:id(n.id,p+'.id'),label:txt(n.label,p+'.label',200),kind,x:num(n.x,p+'.x'),y:num(n.y,p+'.y'),source:txt(n.source,p+'.source')};if(kind==='room')out.occupants=integer(n.occupants,p+'.occupants');else if(n.occupants!==undefined)fail(p,'仅 room 节点能分配人数');if(kind==='exit')out.clearWidthM=pos(n.clearWidthM,p+'.clearWidthM',100);else if(n.clearWidthM!==undefined)fail(p,'出口净宽须记录在 exit 节点');return out;}),'nodes');
  const map=new Map(nodes.map(n=>[n.id,n])),origins=nodes.filter(n=>n.kind==='room'),exits=nodes.filter(n=>n.kind==='exit');if(!origins.length||!exits.length)fail('nodes','须至少包含一个房间和一个出口');if(exits.length>50)fail('nodes','最多支持 50 个出口');
  const edges=unique(rows(input.edges,'edges',1500,1).map((e,i)=>{const p='edges.'+i;obj(e,p,['id','from','to','lengthM','widthM','direction','available','source']);const from=id(e.from,p+'.from'),to=id(e.to,p+'.to');if(from===to||!map.has(from)||!map.has(to))fail(p,'边须引用两个已有的不同节点');return {id:id(e.id,p+'.id'),from,to,lengthM:pos(e.lengthM,p+'.lengthM',10000),widthM:pos(e.widthM,p+'.widthM',100),direction:choice(e.direction,p+'.direction',['both','forward']),available:bool(e.available,p+'.available'),source:txt(e.source,p+'.source')};}),'edges');
  const assignments=unique(rows(input.assignments??[],'assignments',300).map((a,i)=>{const p='assignments.'+i;obj(a,p,['originId','exitId']);const originId=id(a.originId,p+'.originId'),exitId=id(a.exitId,p+'.exitId');if(map.get(originId)?.kind!=='room'||map.get(exitId)?.kind!=='exit')fail(p,'须关联房间与出口');return {originId,exitId};}),'assignments','originId'),assignmentMap=new Map(assignments.map(a=>[a.originId,a.exitId]));
  const adj=new Map(nodes.map(n=>[n.id,[]]));for(const e of edges)if(e.available){adj.get(e.from).push({to:e.to,edge:e});if(e.direction==='both')adj.get(e.to).push({to:e.from,edge:e});}for(const list of adj.values())list.sort((a,b)=>a.edge.id.localeCompare(b.edge.id));
  const issues=[],edgeUse=new Map(edges.map(e=>[e.id,0])),exitUse=new Map(exits.map(e=>[e.id,0]));
  const routes=origins.map(origin=>{const ds=new Map(nodes.map(n=>[n.id,Infinity])),previous=new Map(),unvisited=new Set(nodes.map(n=>n.id));ds.set(origin.id,0);while(unvisited.size){let u=null,best=Infinity;for(const n of [...unvisited].sort())if(ds.get(n)<best){u=n;best=ds.get(n);}if(u===null)break;unvisited.delete(u);if(map.get(u).kind==='exit')continue;for(const a of adj.get(u)){if(!unvisited.has(a.to))continue;const next=best+a.edge.lengthM;if(next<ds.get(a.to)-EPS){ds.set(a.to,next);previous.set(a.to,{nodeId:u,edgeId:a.edge.id});}}}
    const reachable=exits.filter(e=>Number.isFinite(ds.get(e.id))).sort((a,b)=>ds.get(a.id)-ds.get(b.id)||a.id.localeCompare(b.id)),selected=assignmentMap.has(origin.id)?map.get(assignmentMap.get(origin.id)):reachable[0];let pathNodes=[],pathEdges=[],lengthM=null;
    if(selected&&Number.isFinite(ds.get(selected.id))){lengthM=ds.get(selected.id);let at=selected.id;pathNodes=[at];while(at!==origin.id){const p=previous.get(at);if(!p)throw new Error('路径重建失败');pathEdges.unshift(p.edgeId);pathNodes.unshift(p.nodeId);at=p.nodeId;}for(const eid of pathEdges)edgeUse.set(eid,edgeUse.get(eid)+origin.occupants);exitUse.set(selected.id,exitUse.get(selected.id)+origin.occupants);}
    const edgeMap=new Map(edges.map(e=>[e.id,e])),routeMinWidthM=pathEdges.length?Math.min(selected.clearWidthM,...pathEdges.map(e=>edgeMap.get(e).widthM)):null,status=lengthM===null?'unreachable':lengthM<=c.maxTravelM+EPS&&routeMinWidthM+EPS>=c.minWidthM&&reachable.length>=c.minimumReachableExits?'pass':'fail';if(status!=='pass')issues.push(issue('egress-route-'+origin.id,'房间 '+origin.label+' 的输入路径、距离、净宽或可达出口数未满足明示指标。','error'));
    return {originId:origin.id,originName:origin.label,occupants:origin.occupants,selectedExitId:lengthM===null?null:selected.id,assignment:assignmentMap.has(origin.id)?'explicit':'nearest-distance',lengthM,minimumWidthM:routeMinWidthM,reachableExitCount:reachable.length,reachableExitIds:reachable.map(e=>e.id),pathNodes,pathEdges,status};
  });
  const capacities=edges.filter(e=>e.available).map(e=>({id:e.id,kind:'edge',widthM:e.widthM,assignedPersons:edgeUse.get(e.id),capacityPersons:e.widthM*c.capacityPersonsPerM,status:edgeUse.get(e.id)<=e.widthM*c.capacityPersonsPerM+EPS?'pass':'fail'})).concat(exits.map(e=>({id:e.id,kind:'exit',widthM:e.clearWidthM,assignedPersons:exitUse.get(e.id),capacityPersons:e.clearWidthM*c.capacityPersonsPerM,status:exitUse.get(e.id)<=e.clearWidthM*c.capacityPersonsPerM+EPS?'pass':'fail'})));for(const row of capacities)if(row.status==='fail')issues.push(issue('egress-capacity-'+row.id,'指定路径分配人数超过 '+row.id+' 的输入宽度容量。','error'));
  return {basis:b,results:{criteria:c,routes,capacities,totalOccupants:origins.reduce((s,n)=>s+n.occupants,0),unreachableOccupants:routes.filter(r=>r.lengthM===null).reduce((s,r)=>s+r.occupants,0),numericChecksPassed:routes.every(r=>r.status==='pass')&&capacities.every(r=>r.status==='pass'),independentExitPathsVerified:false,evacuationTimeCalculated:false},quantities:[],tables:[table('egress-routes','疏散路径数值表',[{key:'originId',label:'房间'},{key:'occupants',label:'人数'},{key:'selectedExitId',label:'分配出口'},{key:'lengthM',label:'路径长',unit:'m'},{key:'minimumWidthM',label:'最小净宽',unit:'m'},{key:'reachableExitCount',label:'可达出口数'},{key:'status',label:'输入指标核对'}],routes),table('egress-capacities','路径分配与输入容量',[{key:'id',label:'边 / 出口'},{key:'kind',label:'类别'},{key:'widthM',label:'净宽',unit:'m'},{key:'assignedPersons',label:'分配人数'},{key:'capacityPersons',label:'输入系数容量'},{key:'status',label:'数值核对'}],capacities)],diagrams:[{id:'egress-network',title:'显式疏散路径图（节点位置仅用于图示）',nodes:nodes.map(n=>({id:n.id,label:n.label,x:n.x,y:n.y})),edges:edges.filter(e=>e.available).map(e=>({from:e.from,to:e.to,label:e.id+' · '+e.lengthM+' m'}))}],issues};
}

function onSegment(a,b,p){return Math.abs(cross(a,b,p))<=EPS&&p[0]>=Math.min(a[0],b[0])-EPS&&p[0]<=Math.max(a[0],b[0])+EPS&&p[1]>=Math.min(a[1],b[1])-EPS&&p[1]<=Math.max(a[1],b[1])+EPS;}
function segmentsTouch(a,b,c,d){const c1=cross(a,b,c),c2=cross(a,b,d),c3=cross(c,d,a),c4=cross(c,d,b);return (c1*c2<0&&c3*c4<0)||onSegment(a,b,c)||onSegment(a,b,d)||onSegment(c,d,a)||onSegment(c,d,b);}
function polygon(v,p){const out=rows(v,p,100,3).map((n,i)=>point(n,p+'.'+i));for(let i=0;i<out.length;i++){if(dist(out[i],out[(i+1)%out.length])<1e-7)fail(p,'多边形含零长边');for(let j=i+1;j<out.length;j++)if(j!==i+1&&!(i===0&&j===out.length-1)&&segmentsTouch(out[i],out[(i+1)%out.length],out[j],out[(j+1)%out.length]))fail(p,'多边形边界自交或自触');}if(Math.abs(area(out))<1e-8)fail(p,'多边形面积过小');return out;}
function inside(p,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){if(onSegment(ring[j],ring[i],p))return false;const a=ring[i],b=ring[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;}
function ringsTouch(a,b){for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)if(segmentsTouch(a[i],a[(i+1)%a.length],b[j],b[(j+1)%b.length]))return true;return false;}
function rectangleUnion(rects){const xs=[...new Set(rects.flatMap(r=>[r.x0,r.x1]))].sort((a,b)=>a-b);let result=0;for(let i=0;i<xs.length-1;i++){const lo=xs[i],hi=xs[i+1],mid=(lo+hi)/2,spans=rects.filter(r=>r.x0<mid&&r.x1>mid).map(r=>[r.y0,r.y1]).sort((a,b)=>a[0]-b[0]);let length=0,end=-Infinity;for(const[a,b]of spans){length+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}result+=(hi-lo)*length;}return result;}
function interiorsFinishes(input){
  obj(input,'input',['basis','units','project','materials','finishes','rooms']);const b=basis(input.basis);units(input.units);const project=input.project==null?null:normalizeBuildingProject(input.project),spaces=new Map(project?listBimObjects(project).filter(o=>o.category==='space'&&o.phase!=='demolished').map(o=>[o.id,o]):[]),issues=[];
  const materials=unique(rows(input.materials,'materials',500,1).map((m,i)=>{const p='materials.'+i;obj(m,p,['id','name','densityKgM3','unitCostPerM3','embodiedKgCO2ePerKg','source']);return {id:id(m.id,p+'.id'),name:txt(m.name,p+'.name',200),densityKgM3:m.densityKgM3==null?null:num(m.densityKgM3,p+'.densityKgM3',0,30000),unitCostPerM3:m.unitCostPerM3==null?null:num(m.unitCostPerM3,p+'.unitCostPerM3',0,1e9),embodiedKgCO2ePerKg:m.embodiedKgCO2ePerKg==null?null:num(m.embodiedKgCO2ePerKg,p+'.embodiedKgCO2ePerKg',0,1e6),source:txt(m.source,p+'.source')};}),'materials'),mm=new Map(materials.map(m=>[m.id,m]));
  const finishes=unique(rows(input.finishes,'finishes',300,1).map((f,i)=>{const p='finishes.'+i;obj(f,p,['id','name','surface','layers','source']);return {id:id(f.id,p+'.id'),name:txt(f.name,p+'.name',200),surface:choice(f.surface,p+'.surface',['floor','wall','ceiling']),source:txt(f.source,p+'.source'),layers:rows(f.layers,p+'.layers',20,1).map((l,j)=>{const q=p+'.layers.'+j;obj(l,q,['materialId','thicknessM','wasteFraction','source']);const materialId=id(l.materialId,q+'.materialId');if(!mm.has(materialId))fail(q,'材料不存在');return {materialId,thicknessM:pos(l.thicknessM,q+'.thicknessM',1),wasteFraction:num(l.wasteFraction,q+'.wasteFraction',0,1),source:txt(l.source,q+'.source')};})};}),'finishes'),fm=new Map(finishes.map(f=>[f.id,f]));
  const openingIds=new Set(),roomIds=new Set(),spaceIds=new Set(),roomRows=[],layerRows=[],serviceRows=[],diagrams=[];
  rows(input.rooms,'rooms',100,1).forEach((r,i)=>{
    const p='rooms.'+i;obj(r,p,['id','name','spaceId','profile','holes','floorElevationM','soffitElevationM','ceilingElevationM','finishes','openings','services','source']);const rid=id(r.id,p+'.id');if(roomIds.has(rid))fail(p,'房间 ID 重复');roomIds.add(rid);const name=txt(r.name,p+'.name',200),source=txt(r.source,p+'.source'),spaceId=r.spaceId==null?null:id(r.spaceId,p+'.spaceId');if(spaceId){if(!project||!spaces.has(spaceId))fail(p,'空间关联须引用当前模型有效空间');if(spaceIds.has(spaceId))fail(p,'同一空间不能重复计装修数量');spaceIds.add(spaceId);}
    const outer=polygon(r.profile,p+'.profile'),holes=rows(r.holes??[],p+'.holes',20).map((h,j)=>polygon(h,p+'.holes.'+j));for(let j=0;j<holes.length;j++){if(!inside(holes[j][0],outer)||ringsTouch(holes[j],outer))fail(p,'孔洞必须完全位于房间外边界内');for(let k=0;k<j;k++)if(ringsTouch(holes[j],holes[k])||inside(holes[j][0],holes[k])||inside(holes[k][0],holes[j]))fail(p,'孔洞不得互相重叠、嵌套或接触');}
    const rings=[outer,...holes],floorElevationM=num(r.floorElevationM,p+'.floorElevationM',-1000,10000),soffitElevationM=num(r.soffitElevationM,p+'.soffitElevationM',-1000,10000),ceilingElevationM=num(r.ceilingElevationM,p+'.ceilingElevationM',-1000,10000);if(ceilingElevationM<=floorElevationM||soffitElevationM<ceilingElevationM)fail(p,'须满足完成面楼面 < 吊顶底面 ≤ 结构底面');const clearHeightM=ceilingElevationM-floorElevationM,areaM2=Math.abs(area(outer))-holes.reduce((s,h)=>s+Math.abs(area(h)),0),perimeterM=rings.reduce((s,ring)=>s+ring.reduce((n,pt,j)=>n+dist(pt,ring[(j+1)%ring.length]),0),0);
    if(areaM2<=EPS)fail(p,'扣洞后房间面积应为正');if(spaceId&&Math.abs(spaces.get(spaceId).quantities.area-areaM2)>Math.max(1e-6,areaM2*1e-7))issues.push(issue('finish-space-area-'+rid,'装修房间 '+name+' 的输入净面积与关联空间模型不一致。','error'));
    obj(r.finishes,p+'.finishes',['floor','wall','ceiling']);for(const surface of ['floor','wall','ceiling']){id(r.finishes[surface],p+'.finishes.'+surface);if(fm.get(r.finishes[surface])?.surface!==surface)fail(p,'做法不存在或表面类别不符：'+surface);}
    const openings=rows(r.openings??[],p+'.openings',300).map((o,j)=>{const q=p+'.openings.'+j;obj(o,q,['id','ringIndex','edgeIndex','offsetM','widthM','bottomM','heightM','source']);const oid=id(o.id,q+'.id');if(openingIds.has(oid))fail(q,'洞口 ID 重复，避免重复扣减');openingIds.add(oid);const ringIndex=integer(o.ringIndex,q+'.ringIndex',0,rings.length-1),ring=rings[ringIndex],edgeIndex=integer(o.edgeIndex,q+'.edgeIndex',0,ring.length-1),edgeLength=dist(ring[edgeIndex],ring[(edgeIndex+1)%ring.length]),offsetM=num(o.offsetM,q+'.offsetM',0,1e6),widthM=pos(o.widthM,q+'.widthM',1000),bottomM=num(o.bottomM,q+'.bottomM',0,1000),heightM=pos(o.heightM,q+'.heightM',1000);if(offsetM+widthM>edgeLength+EPS||bottomM+heightM>soffitElevationM-floorElevationM+EPS)fail(q,'洞口超出所选墙面或结构净高');return {id:oid,ringIndex,edgeIndex,offsetM,widthM,bottomM,heightM,source:txt(o.source,q+'.source')};});
    let deductionM2=0,nominalDeduction=0;for(let ri=0;ri<rings.length;ri++)for(let ei=0;ei<rings[ri].length;ei++){const rects=openings.filter(o=>o.ringIndex===ri&&o.edgeIndex===ei&&o.bottomM<clearHeightM).map(o=>({x0:o.offsetM,x1:o.offsetM+o.widthM,y0:o.bottomM,y1:Math.min(clearHeightM,o.bottomM+o.heightM)}));nominalDeduction+=rects.reduce((s,o)=>s+(o.x1-o.x0)*(o.y1-o.y0),0);deductionM2+=rectangleUnion(rects);}if(nominalDeduction-deductionM2>1e-7)issues.push(issue('overlapping-openings-'+rid,'房间 '+name+' 的洞口区域重叠；按几何并集扣减，需复核洞口数据。'));
    const wallGrossM2=perimeterM*clearHeightM,wallNetM2=Math.max(0,wallGrossM2-deductionM2),surfaceAreas={floor:areaM2,wall:wallNetM2,ceiling:areaM2};roomRows.push({id:rid,name,spaceId,areaM2,perimeterM,clearHeightM,ceilingVoidM:soffitElevationM-ceilingElevationM,wallGrossM2,openingDeductionM2:deductionM2,wallNetM2,floorFinishId:r.finishes.floor,wallFinishId:r.finishes.wall,ceilingFinishId:r.finishes.ceiling,source});
    for(const surface of ['floor','wall','ceiling']){const f=fm.get(r.finishes[surface]);f.layers.forEach((layer,j)=>{const m=mm.get(layer.materialId),netVolumeM3=surfaceAreas[surface]*layer.thicknessM,orderVolumeM3=netVolumeM3*(1+layer.wasteFraction),massKg=m.densityKgM3===null?null:orderVolumeM3*m.densityKgM3;layerRows.push({roomId:rid,surface,finishId:f.id,layerIndex:j+1,materialId:m.id,materialName:m.name,areaM2:surfaceAreas[surface],thicknessM:layer.thicknessM,wasteFraction:layer.wasteFraction,netVolumeM3,orderVolumeM3,massKg,cost:m.unitCostPerM3===null?null:orderVolumeM3*m.unitCostPerM3,embodiedKgCO2e:massKg===null||m.embodiedKgCO2ePerKg===null?null:massKg*m.embodiedKgCO2ePerKg,source:layer.source});});}
    unique(rows(r.services??[],p+'.services',300).map((s,j)=>{const q=p+'.services.'+j;obj(s,q,['id','bottomElevationM','topElevationM','requiredClearanceM','source']);const sid=id(s.id,q+'.id'),bottomElevationM=num(s.bottomElevationM,q+'.bottomElevationM',-1000,10000),topElevationM=num(s.topElevationM,q+'.topElevationM',-1000,10000),requiredClearanceM=num(s.requiredClearanceM,q+'.requiredClearanceM',0,10);if(topElevationM<bottomElevationM)fail(q,'设备顶部不能低于底部');const gapM=bottomElevationM-ceilingElevationM,withinSoffit=topElevationM<=soffitElevationM+EPS,pass=gapM+EPS>=requiredClearanceM&&withinSoffit;const row={id:sid,roomId:rid,bottomElevationM,topElevationM,gapM,requiredClearanceM,withinSoffit,status:pass?'pass':'fail',source:txt(s.source,q+'.source')};if(!pass)issues.push(issue('ceiling-clearance-'+rid+'-'+sid,'房间 '+name+' 的服务构件 '+sid+' 与吊顶检修净距或结构底面不符。','error'));serviceRows.push(row);return row;}),p+'.services');
    diagrams.push({id:'finish-plan-'+rid,title:name+' · 装修表面边界（输入几何）',kind:'geometry',units:'m',lines:rings.flatMap((ring,ri)=>ring.map((pt,j)=>({a:pt,b:ring[(j+1)%ring.length],layer:ri?'INTERIOR_HOLE':'INTERIOR_ROOM'})))});
  });
  const materialTotals=materials.map(m=>{const ls=layerRows.filter(l=>l.materialId===m.id);return {materialId:m.id,name:m.name,netVolumeM3:ls.reduce((s,l)=>s+l.netVolumeM3,0),orderVolumeM3:ls.reduce((s,l)=>s+l.orderVolumeM3,0),massKg:ls.every(l=>l.massKg!==null)?ls.reduce((s,l)=>s+l.massKg,0):null,cost:ls.every(l=>l.cost!==null)?ls.reduce((s,l)=>s+l.cost,0):null,embodiedKgCO2e:ls.every(l=>l.embodiedKgCO2e!==null)?ls.reduce((s,l)=>s+l.embodiedKgCO2e,0):null,source:m.source};});
  return {basis:b,results:{projectId:project?.id??null,projectRevision:project?.revision??null,projectKey:project?buildingProjectKey(project):null,rooms:roomRows,layers:layerRows,materials:materialTotals,clearances:serviceRows,unknownMaterialCostCount:materialTotals.filter(m=>m.cost===null).length,unknownMaterialCarbonCount:materialTotals.filter(m=>m.embodiedKgCO2e===null).length,geometryEquivalenceVerified:false,embodiedCarbonScope:'input layers and supplied mass factors including explicit order waste; excludes transport, installation, replacements and end of life'},quantities:materialTotals.map(m=>({id:m.materialId,name:m.name,value:m.orderVolumeM3,unit:'m³'})),tables:[table('finish-rooms','房间装修数量',[{key:'id',label:'房间'},{key:'areaM2',label:'地面 / 吊顶',unit:'m²'},{key:'perimeterM',label:'周长含内孔',unit:'m'},{key:'clearHeightM',label:'完成面净高',unit:'m'},{key:'wallGrossM2',label:'墙面毛面积',unit:'m²'},{key:'openingDeductionM2',label:'洞口并集扣减',unit:'m²'},{key:'wallNetM2',label:'墙面净面积',unit:'m²'}],roomRows),table('finish-layers','分层构造与材料数量',[{key:'roomId',label:'房间'},{key:'surface',label:'表面'},{key:'finishId',label:'做法'},{key:'layerIndex',label:'层序'},{key:'materialName',label:'材料'},{key:'thicknessM',label:'厚度',unit:'m'},{key:'netVolumeM3',label:'净量',unit:'m³'},{key:'orderVolumeM3',label:'含损耗订货量',unit:'m³'}],layerRows),table('finish-materials','材料汇总',[{key:'materialId',label:'材料'},{key:'name',label:'名称'},{key:'netVolumeM3',label:'净体积',unit:'m³'},{key:'orderVolumeM3',label:'订货体积',unit:'m³'},{key:'massKg',label:'质量',unit:'kg'},{key:'cost',label:'输入单价金额'},{key:'embodiedKgCO2e',label:'输入边界材料碳',unit:'kgCO2e'}],materialTotals),table('ceiling-clearances','吊顶与服务空间检查',[{key:'roomId',label:'房间'},{key:'id',label:'服务构件'},{key:'gapM',label:'吊顶以上净距',unit:'m'},{key:'requiredClearanceM',label:'要求净距',unit:'m'},{key:'withinSoffit',label:'未侵入结构底'},{key:'status',label:'数值核对'}],serviceRows)],diagrams,issues};
}

const SAMPLE='公共合成验证输入，不代表实际项目或法定指标';
const TOOLS=[
  {id:'site.grading',name:'场地三角网竖向与挖填',discipline:'site',description:'在同一 XY 三角网内精确积分既有面与设计面的正负高差，生成挖填、坡度、等高线及道路纵坡数值表。',inputUnits:{units:'m',volume:'m³',grade:'1'},limitations:['必须提供两表面的共同三角网；不自动叠合不同 TIN、不推测测量高程或红线。','三角面内线性插值，混合挖填按零高差线分割积分；不包含土石系数、地质分类、沉降、支护、排水系统设计。','平坦面恰在等高线标高时列为平坦三角形，不生成任意方向的等高线。',...COMMON],sources:[SOURCES.tin],inputExample:{basis:{source:SAMPLE},units:'m',nodes:[{id:'A',x:0,y:0,existingZ:0,designZ:1,source:SAMPLE},{id:'B',x:10,y:0,existingZ:0,designZ:-1,source:SAMPLE},{id:'C',x:0,y:10,existingZ:0,designZ:1,source:SAMPLE}],triangles:[{id:'T1',nodeIds:['A','B','C']}],contourElevationsM:[0],roads:[{id:'R1',from:'A',to:'B',maxAbsoluteGrade:.25,source:SAMPLE}]}},
  {id:'architecture.schedules',name:'建筑房间与门窗明细',discipline:'architecture',description:'从当前规范化模型生成房间及门窗明细；也支持单个来源平面轮廓的面积复算与暂定面积绑定（不生成实体）。',inputUnits:{units:'m',area:'m²'},limitations:['模型面积不等于法定建筑面积；结构净高尚未扣除精装修及机电占用。','sourceFootprint 模式只核对单个闭合平面候选及明确标注，采用固定 max(0.05 m², 0.5% 标注面积) 筛查阈值；不计算未知净高、体积、跨空间重叠或法规面积。来源摘要须在生产工作区登记，但登记摘要本身不是原件字节验收。','未知人数、耐火性能及热工参数保留为空；不从名称推断，不自动校核防火或无障碍。',...COMMON],sources:[],inputExample:{basis:{source:SAMPLE},units:'m',project:null,roomData:[],openingData:[]}},
  {id:'architecture.egress',name:'显式疏散路径与宽度容量',discipline:'architecture',description:'对输入的可用有向图求最短路径，计算出口分配、路径长度与指定人数/宽度容量。',inputUnits:{units:'m',capacityPersonsPerM:'person/m'},limitations:['可达出口数不证明路径独立、出口分散或安全区域有效；不进行烟气、火灾、人员行为和疏散时间模拟。','路径长度、人数、净宽、允许距离和容量系数必须明确输入；图示节点坐标不用于推算真实行走距离。','默认按最近路径分配人数，不自动为容量优化重分配；可用 assignments 指定房间出口。',...COMMON],sources:[SOURCES.egress],inputExample:{basis:{source:SAMPLE},units:'m',nodes:[{id:'ROOM',label:'合成房间',kind:'room',x:0,y:0,occupants:20,source:SAMPLE},{id:'J',label:'走道节点',kind:'junction',x:6,y:0,source:SAMPLE},{id:'EXIT',label:'显式安全出口',kind:'exit',x:10,y:0,clearWidthM:1.2,source:SAMPLE}],edges:[{id:'D',from:'ROOM',to:'J',lengthM:6,widthM:1.2,direction:'both',available:true,source:SAMPLE},{id:'C',from:'J',to:'EXIT',lengthM:4,widthM:1.5,direction:'both',available:true,source:SAMPLE}],criteria:{maxTravelM:20,minWidthM:1.1,capacityPersonsPerM:50,minimumReachableExits:1,source:SAMPLE},assignments:[]}},
  {id:'interiors.finishes',name:'房间装修构造与净高协调',discipline:'interiors',description:'按闭合多边形、孔洞、洞口并集和逐层材料做法计算装修数量，核对显式吊顶与服务净距。',inputUnits:{units:'m',area:'m²',volume:'m³',densityKgM3:'kg/m³',embodiedKgCO2ePerKg:'kgCO2e/kg'},limitations:['楼面标高和吊顶标高均为输入完成面；材料层不会再次改变完成面尺寸。孔洞边界计入墙面周长，须核对是否确有饰面。','洞口仅扣减所选墙面在吊顶以下的投影并集，未计门窗套、洞口返边、踢脚、收口、龙骨及节点连接。','服务检查为输入竖向区间与吊顶、结构底面的检查；不替代真实三维碰撞、检修路线和设备安装设计。','材料碳仅统计输入材料与显式损耗，未知因子保持空值，不作为完整生命周期碳结果。',...COMMON],sources:[],inputExample:{basis:{source:SAMPLE},units:'m',project:null,materials:[{id:'M1',name:'合成饰面材料',densityKgM3:1000,unitCostPerM3:100,embodiedKgCO2ePerKg:.2,source:SAMPLE}],finishes:['floor','wall','ceiling'].map((surface,i)=>({id:['F1','W1','C1'][i],name:'合成'+surface+'做法',surface,layers:[{materialId:'M1',thicknessM:.01,wasteFraction:.05,source:SAMPLE}],source:SAMPLE})),rooms:[{id:'R1',name:'合成矩形房间',spaceId:null,profile:[[0,0],[5,0],[5,4],[0,4]],holes:[],floorElevationM:0,soffitElevationM:3.5,ceilingElevationM:3,finishes:{floor:'F1',wall:'W1',ceiling:'C1'},openings:[{id:'O1',ringIndex:0,edgeIndex:0,offsetM:1,widthM:1,bottomM:0,heightM:2,source:SAMPLE}],services:[{id:'DUCT1',bottomElevationM:3.2,topElevationM:3.4,requiredClearanceM:.1,source:SAMPLE}],source:SAMPLE}]}}
];
// Complete return paths, not caller-supplied labels. '*' denotes an array index only.
const OUTPUT_UNITS={
  'site.grading':{
    'results.totals.areaM2':'m²','results.totals.cutM3':'m³','results.totals.fillM3':'m³','results.totals.netFillM3':'m³',
    'results.triangles.*.areaM2':'m²','results.triangles.*.cutM3':'m³','results.triangles.*.fillM3':'m³','results.triangles.*.netFillM3':'m³','results.triangles.*.existingSlope':'1','results.triangles.*.designSlope':'1','results.triangles.*.designGradient.*':'1',
    'results.contours.*.elevationM':'m','results.contours.*.segments.*.a.*':'m','results.contours.*.segments.*.b.*':'m',
    'results.roads.*.horizontalM':'m','results.roads.*.riseM':'m','results.roads.*.grade':'1','results.roads.*.maxAbsoluteGrade':'1','quantities.*.value':'m³',
  },
  'architecture.schedules':{
    'results.rooms.*.areaM2':'m²','results.rooms.*.modelStructuralClearHeightM':'m','results.rooms.*.occupants':'person','results.rooms.*.requiredClearHeightM':'m',
    'results.openings.*.widthM':'m','results.openings.*.heightM':'m','results.openings.*.openingAreaM2':'m²','results.openings.*.fireRatingMinutes':'min','results.openings.*.uValueWPerM2K':'W/(m²·K)',
    'results.totals.roomCount':'1','results.totals.spaceAreaM2':'m²','results.totals.doorCount':'1','results.totals.windowCount':'1','results.totals.knownOccupants':'person','results.totals.roomsWithoutOccupants':'1','quantities.*.value':'m²',
  },
  'architecture.egress':{
    'results.routes.*.occupants':'person','results.routes.*.lengthM':'m','results.routes.*.minimumWidthM':'m','results.routes.*.reachableExitCount':'1',
    'results.capacities.*.widthM':'m','results.capacities.*.assignedPersons':'person','results.capacities.*.capacityPersons':'person','results.totalOccupants':'person','results.unreachableOccupants':'person',
  },
  'interiors.finishes':{
    'results.rooms.*.areaM2':'m²','results.rooms.*.perimeterM':'m','results.rooms.*.clearHeightM':'m','results.rooms.*.ceilingVoidM':'m','results.rooms.*.wallGrossM2':'m²','results.rooms.*.openingDeductionM2':'m²','results.rooms.*.wallNetM2':'m²',
    'results.layers.*.areaM2':'m²','results.layers.*.thicknessM':'m','results.layers.*.wasteFraction':'1','results.layers.*.netVolumeM3':'m³','results.layers.*.orderVolumeM3':'m³','results.layers.*.massKg':'kg','results.layers.*.embodiedKgCO2e':'kgCO2e',
    'results.materials.*.netVolumeM3':'m³','results.materials.*.orderVolumeM3':'m³','results.materials.*.massKg':'kg','results.materials.*.embodiedKgCO2e':'kgCO2e',
    'results.clearances.*.bottomElevationM':'m','results.clearances.*.topElevationM':'m','results.clearances.*.gapM':'m','results.clearances.*.requiredClearanceM':'m',
    'results.unknownMaterialCostCount':'1','results.unknownMaterialCarbonCount':'1','quantities.*.value':'m³',
  },
};
const INPUT_PATH_UNITS={
  'site.grading':{
    'nodes.*.x':'m','nodes.*.y':'m','nodes.*.existingZ':'m','nodes.*.designZ':'m','contourElevationsM.*':'m','roads.*.maxAbsoluteGrade':'1',
  },
  'architecture.schedules':{
    project:'project','roomData.*.occupants':'person','roomData.*.requiredClearHeightM':'m','openingData.*.fireRatingMinutes':'min','openingData.*.uValueWPerM2K':'W/(m²·K)',
  },
  'architecture.egress':{
    'nodes.*.x':'m','nodes.*.y':'m','nodes.*.occupants':'person','nodes.*.clearWidthM':'m','edges.*.lengthM':'m','edges.*.widthM':'m',
    'criteria.maxTravelM':'m','criteria.minWidthM':'m','criteria.capacityPersonsPerM':'person/m','criteria.minimumReachableExits':'1',
  },
  'interiors.finishes':{
    project:'project','materials.*.densityKgM3':'kg/m³','materials.*.embodiedKgCO2ePerKg':'kgCO2e/kg',
    'finishes.*.layers.*.thicknessM':'m','finishes.*.layers.*.wasteFraction':'1','rooms.*.profile.*.*':'m','rooms.*.holes.*.*.*':'m',
    'rooms.*.floorElevationM':'m','rooms.*.soffitElevationM':'m','rooms.*.ceilingElevationM':'m',
    'rooms.*.openings.*.ringIndex':'1','rooms.*.openings.*.edgeIndex':'1','rooms.*.openings.*.offsetM':'m','rooms.*.openings.*.widthM':'m','rooms.*.openings.*.bottomM':'m','rooms.*.openings.*.heightM':'m',
    'rooms.*.services.*.bottomElevationM':'m','rooms.*.services.*.topElevationM':'m','rooms.*.services.*.requiredClearanceM':'m',
  },
};
export function listArchitecturalDesignTools(){return clone(TOOLS.map(t=>({...t,version:VERSION,outputUnits:OUTPUT_UNITS[t.id],inputPathUnits:INPUT_PATH_UNITS[t.id]})));}
export function runArchitecturalDesignTool(toolId,input){
  const definition=TOOLS.find(t=>t.id===toolId);if(!definition)throw new RangeError('未知建筑专业工具 '+toolId);preflight(input);
  const run={'site.grading':siteGrading,'architecture.schedules':architecturalSchedules,'architecture.egress':architecturalEgress,'interiors.finishes':interiorsFinishes}[toolId],result=run(input),output={format:'tensorarchitect-professional-design-result',schemaVersion:1,toolId,version:VERSION,discipline:definition.discipline,status:result.issues.some(i=>i.severity==='error')?'requires-correction':result.issues.length?'requires-review':'calculated',...result,limitations:[...definition.limitations],sources:clone(definition.sources),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};finiteOutput(output);return output;
}
