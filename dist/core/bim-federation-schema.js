/** Persisted IFC reference models. Pure validation; no parser, DOM or project cycles. */
export const FEDERATION_LIMITS=Object.freeze({models:8,elements:20000,vertices:400000,triangles:400000,propertiesPerElement:500,fileBytes:128*1024*1024});
const bad=m=>{throw new RangeError(m);};
const plain=(x,l)=>{if(!x||typeof x!=='object'||Array.isArray(x)||![Object.prototype,null].includes(Object.getPrototypeOf(x)))bad(l+' 必须为普通对象');return x;};
const keys=(x,allowed,l)=>{plain(x,l);for(const k of Object.keys(x))if(!allowed.includes(k))bad(l+' 未知字段 '+k);};
const text=(x,l,max=500)=>{if(typeof x!=='string'||x.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x))bad(l+' 不是有效文本');return x;};
const num=(x,l,min=-1e9,max=1e9)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)bad(l+' 数值超出范围');return Object.is(x,-0)?0:x;};
const integer=(x,l,min=1,max=2147483647)=>{num(x,l,min,max);if(!Number.isSafeInteger(x))bad(l+' 必须是整数');return x;};
const array=(x,l,max)=>{if(!Array.isArray(x)||x.length>max)bad(l+' 超出数组上限 '+max);return x;};
const id=(x,l)=>{text(x,l,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(x)||['constructor','prototype','__proto__'].includes(x))bad(l+' ID 无效');return x;};
const guid=(x,l)=>{if(x==null)return null;text(x,l,22);if(!/^[0-3][0-9A-Za-z_$]{21}$/.test(x))bad(l+' IFC GUID 无效');return x;};
const vector=(x,l,n=3)=>{array(x,l,n);if(x.length!==n)bad(l+' 维数无效');return x.map(v=>num(v,l));};
function value(x,depth=0){if(depth>4)bad('IFC 属性嵌套过深');if(x==null||typeof x==='boolean')return x;if(typeof x==='number')return num(x,'IFC 属性',-1e20,1e20);if(typeof x==='string')return text(x,'IFC 属性',8000);if(Array.isArray(x))return array(x,'IFC 属性数组',100).map(v=>value(v,depth+1));bad('IFC 属性仅保存显式标量或数组');}
function property(p){keys(p,['set','name','value','dataType','unit','source'],'IFC 属性');return {set:text(p.set,'属性集',240),name:text(p.name,'属性名称',240),value:value(p.value),dataType:text(p.dataType??'','属性类型',100),unit:text(p.unit??'','属性单位',160),source:['instance','type','quantity'].includes(p.source)?p.source:bad('属性来源无效')};}
function material(m){keys(m,['name','thickness','category'],'IFC 材料');return {name:text(m.name,'材料名称',500),thickness:m.thickness==null?null:num(m.thickness,'原始材料厚度',0,1e9),category:text(m.category??'','材料类别',500)};}
export function normalizeFederationTransform(x={translation:[0,0,0],rotationZ:0}){keys(x,['translation','rotationZ'],'参考模型变换');return {translation:vector(x.translation,'参考模型偏移'),rotationZ:num(x.rotationZ,'参考模型旋转',-36000,36000)};}
export function normalizeGeometryGuids(input) {
  const list = array(input, '要加载几何的 IFC GUID', FEDERATION_LIMITS.elements);
  if (!list.length) bad('请选择至少一个 IFC GUID');
  const guids = new Set();
  for (const item of list) {
    if (!item || !guid(item, '选择的构件')) bad('选择的 IFC GUID 无效');
    if (guids.has(item)) bad('选择的 IFC GUID 重复 '+item);
    guids.add(item);
  }
  return guids;
}
function normalizeRevisionChange(record,model){
  const fields=['previousModelId','previousName','previousSHA256','previousBytes','projectGuid','beforeRevision','commonGuids','removedGuids','addedGuids','classChanges','stepChanges','previousWithoutGuid','incomingWithoutGuid','links','issueIds','rebarIds'];
  keys(record,fields,'IFC 换版记录');
  const digest=text(record.previousSHA256,'旧文件 SHA-256',64);
  if(!/^[a-f0-9]{64}$/.test(digest)||digest===model.sourceSHA256)bad('IFC 换版的源摘要无效');
  const projectGuid=guid(record.projectGuid,'换版来源项目');
  if(!projectGuid||!model.hierarchy.some(h=>h.ifcClass==='IFCPROJECT'&&h.guid===projectGuid))bad('IFC 换版来源项目不一致');
  const out={previousModelId:id(record.previousModelId,'旧模型'),previousName:text(record.previousName,'旧 IFC 文件名',240),
    previousSHA256:digest,previousBytes:integer(record.previousBytes,'原件字节数',1,FEDERATION_LIMITS.fileBytes),
    projectGuid,beforeRevision:integer(record.beforeRevision,'换版起点',0)};
  for(const key of ['commonGuids','removedGuids','addedGuids','classChanges','stepChanges','previousWithoutGuid','incomingWithoutGuid']){
    out[key]=integer(record[key],'换版构件数',0,FEDERATION_LIMITS.elements);
  }
  if(out.commonGuids+out.addedGuids+out.incomingWithoutGuid!==model.elements.length||out.classChanges>out.commonGuids||out.stepChanges>out.commonGuids)bad('IFC 换版构件统计无效');
  const objects=new Map(model.elements.map(e=>[e.expressId,e])),seen=new Set(),oldSteps=new Set();
  out.links=array(record.links,'受影响的引用',FEDERATION_LIMITS.elements).map(link=>{
    keys(link,['guid','previousExpressId','expressId','previousClass','previousGeometry','geometry'],'换版引用');
    const expressId=integer(link.expressId,'当前 STEP 编号'),g=guid(link.guid,'换版构件');
    const previousExpressId=integer(link.previousExpressId,'原 STEP 编号');
    if(!g||objects.get(expressId)?.guid!==g||seen.has(g)||oldSteps.has(previousExpressId))bad('换版记录中的 GUID 或 STEP 编号不一致');
    seen.add(g);oldSteps.add(previousExpressId);
    return {guid:g,previousExpressId,expressId,previousClass:text(link.previousClass,'原 IFC 类别',100),previousGeometry:text(link.previousGeometry,'原几何状态',40),geometry:text(link.geometry,'接收几何状态',40)};
  });
  for(const [k,limit] of [['issueIds',500],['rebarIds',3600]])out[k]=array(record[k],'换版关联记录',limit).map(x=>id(x,'关联记录'));
  return out;
}

export function normalizeIfcReferenceModel(input){
  keys(input,['id','name','sourceName','sourceSHA256','sourceBytes','ifcSchema','importedAt','units','transform','visible','hierarchy','georeference','elements','diagnostics','parser','geometryGuids','revisionChange'],'IFC 参考模型');
  const out={id:id(input.id,'参考模型'),name:text(input.name,'参考模型名称',200),sourceName:text(input.sourceName,'IFC 文件名',240),sourceSHA256:text(input.sourceSHA256,'源文件 SHA-256',64),sourceBytes:integer(input.sourceBytes,'IFC 文件大小',1,FEDERATION_LIMITS.fileBytes),ifcSchema:text(input.ifcSchema,'IFC 模式',80),importedAt:text(input.importedAt,'导入时间',40),units:{},transform:normalizeFederationTransform(input.transform),visible:input.visible!==false};
  if(!/^[a-f0-9]{64}$/.test(out.sourceSHA256))bad('IFC 源文件 SHA-256 无效');if(!Number.isFinite(Date.parse(out.importedAt)))bad('IFC 导入时间无效');
  keys(input.units,['lengthName','lengthScaleToMetres','propertyValues'],'IFC 单位');out.units={lengthName:text(input.units.lengthName,'源长度单位',100),lengthScaleToMetres:num(input.units.lengthScaleToMetres,'长度换算',1e-12,1e12),propertyValues:text(input.units.propertyValues,'属性单位说明',200)};
  out.parser=text(input.parser,'IFC 解析器',100);
  const hierarchyIds=new Set();out.hierarchy=array(input.hierarchy??[],'空间层级',FEDERATION_LIMITS.elements).map(h=>{keys(h,['expressId','guid','ifcClass','name','parentExpressId','elevation'],'空间层级');const expressId=integer(h.expressId,'层级 STEP ID');if(hierarchyIds.has(expressId))bad('空间层级 ID 重复');hierarchyIds.add(expressId);return {expressId,guid:guid(h.guid,'层级'),ifcClass:text(h.ifcClass,'层级类别',100),name:text(h.name,'层级名称',500),parentExpressId:h.parentExpressId==null?null:integer(h.parentExpressId,'父级 STEP ID'),elevation:h.elevation==null?null:num(h.elevation,'原始标高')};});
  out.georeference=array(input.georeference??[],'地理定位',30).map(g=>{keys(g,['ifcClass','expressId','attributes'],'地理定位');const attributes=plain(g.attributes,'地理定位属性');if(Object.keys(attributes).length>40)bad('地理定位属性过多');return {ifcClass:text(g.ifcClass,'定位类别',100),expressId:integer(g.expressId,'定位 STEP ID'),attributes:Object.fromEntries(Object.entries(attributes).map(([k,v])=>[text(k,'定位属性名',100),value(v)]))};});
  const selection=input.geometryGuids===undefined?null:Array.isArray(input.geometryGuids)&&!input.geometryGuids.length?new Set():normalizeGeometryGuids(input.geometryGuids);
  if(selection)out.geometryGuids=[...selection];
  const ids=new Set(),guids=new Set();let vertices=0,triangles=0;
  out.elements=array(input.elements,'IFC 构件',FEDERATION_LIMITS.elements).map(e=>{
    keys(e,['expressId','guid','ifcClass','name','description','tag','levelExpressId','levelName','type','materials','systems','properties','geometryStatus','mesh'],'IFC 构件');
    const expressId=integer(e.expressId,'构件 STEP ID'),g=guid(e.guid,'构件');if(ids.has(expressId))bad('IFC 构件 STEP ID 重复');ids.add(expressId);if(g&&guids.has(g))bad('IFC 构件 GUID 重复 '+g);if(g)guids.add(g);
    let type=null;if(e.type){keys(e.type,['expressId','guid','ifcClass','name','properties'],'IFC 类型');type={expressId:integer(e.type.expressId,'类型 STEP ID'),guid:guid(e.type.guid,'类型'),ifcClass:text(e.type.ifcClass,'类型类别',100),name:text(e.type.name,'类型名称',500),properties:array(e.type.properties??[],'类型属性',FEDERATION_LIMITS.propertiesPerElement).map(property)};}
    let mesh=null;if(e.mesh){keys(e.mesh,['positions','indices','groups'],'IFC 网格');const positions=array(e.mesh.positions,'顶点坐标',FEDERATION_LIMITS.vertices*3).map(v=>num(v,'顶点坐标'));
      if(positions.length%3)bad('IFC 顶点数组长度无效');vertices+=positions.length/3;
      const indices=array(e.mesh.indices,'三角形索引',FEDERATION_LIMITS.triangles*3).map(v=>integer(v,'三角形索引',0,positions.length/3-1));if(indices.length%3)bad('IFC 三角形索引长度无效');triangles+=indices.length/3;
      const groups=array(e.mesh.groups??[],'网格颜色分组',2000).map(g=>{keys(g,['start','count','color'],'网格颜色');const start=integer(g.start,'分组起点',0,indices.length),count=integer(g.count,'分组长度',0,indices.length);if(start%3||count%3||start+count>indices.length)bad('网格颜色索引越界');const color=vector(g.color,'RGBA',4);if(color.some(v=>v<0||v>1))bad('RGBA 须在 0–1');return {start,count,color};});
      let end=0;for(const g of groups){if(g.start!==end)bad('网格颜色分组不连续');end+=g.count;}if(end!==indices.length)bad('网格颜色分组未覆盖几何');mesh={positions,indices,groups};
    }
    if(!['mesh','no-representation','unsupported','error','outside-selection'].includes(e.geometryStatus))bad('IFC 几何状态无效');if((e.geometryStatus==='mesh')!==!!(mesh?.indices.length))bad('IFC 几何状态与网格不一致');
    if (e.geometryStatus === 'outside-selection' && mesh) bad('未选入的几何不可包含网格');
    if (e.geometryStatus !== 'no-representation' &&
        (e.geometryStatus === 'outside-selection') !== Boolean(selection && !selection.has(g)))
      bad('构件几何状态与声明的 GUID 选择范围不一致');
    const systems=array(e.systems??[],'源系统',100).map(s=>{keys(s,['expressId','guid','ifcClass','name'],'源系统');return {expressId:integer(s.expressId,'系统 STEP ID'),guid:guid(s.guid,'系统'),ifcClass:text(s.ifcClass,'系统类别',100),name:text(s.name,'系统名称',500)};});
    return {expressId,guid:g,ifcClass:text(e.ifcClass,'构件类别',100),name:text(e.name,'构件名称',500),description:text(e.description??'','构件说明',8000),tag:text(e.tag??'','构件标签',500),levelExpressId:e.levelExpressId==null?null:integer(e.levelExpressId,'楼层 STEP ID'),levelName:text(e.levelName??'','楼层名称',500),type,materials:array(e.materials??[],'构件材料',100).map(material),systems,properties:array(e.properties??[],'构件属性',FEDERATION_LIMITS.propertiesPerElement).map(property),geometryStatus:e.geometryStatus,mesh};
  });
  if(selection)for(const g of selection)if(!guids.has(g))bad('选择的 GUID 不在此 IFC 构件清单中：'+g);
  if(vertices>FEDERATION_LIMITS.vertices||triangles>FEDERATION_LIMITS.triangles)bad('IFC 参考模型总几何超过当前上限；未截断导入');
  out.diagnostics=array(input.diagnostics??[],'IFC 导入诊断',FEDERATION_LIMITS.elements+100).map(d=>{keys(d,['severity','code','message','expressId'],'IFC 诊断');return {severity:['info','warning','error'].includes(d.severity)?d.severity:bad('诊断级别无效'),code:text(d.code,'诊断代码',100),message:text(d.message,'诊断说明',2000),expressId:d.expressId==null?null:integer(d.expressId,'诊断 STEP ID')};});
  if(input.revisionChange!==undefined)out.revisionChange=normalizeRevisionChange(input.revisionChange,out);
  return out;
}
export function normalizeBimFederation(input,_project){keys(input,['schemaVersion','models'],'BIM 联邦模型');if(input.schemaVersion!==1)bad('BIM 联邦模型版本不受支持');const models=array(input.models,'IFC 模型',FEDERATION_LIMITS.models).map(normalizeIfcReferenceModel),ids=new Set();let v=0,t=0,e=0;for(const m of models){if(ids.has(m.id))bad('参考模型 ID 重复');ids.add(m.id);e+=m.elements.length;for(const x of m.elements){v+=(x.mesh?.positions.length??0)/3;t+=(x.mesh?.indices.length??0)/3;}}if(e>FEDERATION_LIMITS.elements||v>FEDERATION_LIMITS.vertices||t>FEDERATION_LIMITS.triangles)bad('联邦模型总规模超过当前范围；请拆分工作集');return {schemaVersion:1,models};}
export const federationObjectId=(modelId,expressId)=>'IFCREF:'+modelId+':'+expressId;
export function federationObjectRefs(project){return (project.bim?.federation?.models??[]).flatMap(m=>m.elements.map(e=>({id:federationObjectId(m.id,e.expressId),modelId:m.id,ifcGuid:e.guid,ifcClass:e.ifcClass,name:e.name,source:'ifc-reference',locked:true})));}
