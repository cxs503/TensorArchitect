/** Reference model placement, display and explicit conversion to editable primitives. */
import {normalizeBimFederation,normalizeIfcReferenceModel,normalizeFederationTransform,federationObjectId,federationObjectRefs} from './bim-federation-schema.js';
import {normalizeBuildingProject} from './building-project.js';
import {geometryBounds} from './bim-geometry.js';
export {federationObjectRefs,federationObjectId,normalizeBimFederation};
const CATEGORIES={IFCWALL:'wall',IFCWALLSTANDARDCASE:'wall',IFCDOOR:'door',IFCWINDOW:'window',IFCSPACE:'space',IFCSLAB:'slab',IFCROOF:'roof',IFCSTAIR:'stair',IFCSTAIRFLIGHT:'stair',IFCCOLUMN:'column',IFCBEAM:'beam',IFCREINFORCINGBAR:'rebar',IFCFOOTING:'foundation',IFCPILE:'foundation',IFCPIPESEGMENT:'pipe',IFCPIPEFITTING:'pipe',IFCDUCTSEGMENT:'duct',IFCDUCTFITTING:'duct',IFCCABLECARRIERSEGMENT:'cabletray',IFCCABLECARRIERFITTING:'cabletray',IFCFURNISHINGELEMENT:'furniture',IFCFURNITURE:'furniture',IFCRAILING:'railing'};
const discipline=c=>['beam','column','foundation','slab','rebar'].includes(c)?'structure':c==='pipe'?'plumbing':c==='cabletray'?'electrical':['equipment','duct'].includes(c)?'mechanical':'architecture';
const hex=c=>'#'+c.slice(0,3).map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
export function transformFederationPoint(p,t){const a=t.rotationZ*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return [c*p[0]-s*p[1]+t.translation[0],s*p[0]+c*p[1]+t.translation[1],p[2]+t.translation[2]];}
export function federationObjects(project,{includeHidden=false,includeUnmeshed=false,includeVoids=false,objectIds=null}={}){
  const rows=[];
  for(const model of project.bim?.federation?.models??[]){if(!includeHidden&&!model.visible)continue;
    for(const e of model.elements){const id=federationObjectId(model.id,e.expressId);if(objectIds&&!objectIds.has(id))continue;if(!e.mesh&&!includeUnmeshed)continue;if(!includeVoids&&['IFCOPENINGELEMENT','IFCVOIDINGFEATURE','IFCFEATUREELEMENTSUBTRACTION'].includes(e.ifcClass))continue;
      const category=CATEGORIES[e.ifcClass]??(e.ifcClass.includes('FLOW')||e.ifcClass.includes('UNIT')||e.ifcClass.includes('PUMP')?'equipment':'other'),points=[],faces=[];
      if(e.mesh){for(let i=0;i<e.mesh.positions.length;i+=3)points.push(transformFederationPoint(e.mesh.positions.slice(i,i+3),model.transform));let group=0;
        for(let i=0;i<e.mesh.indices.length;i+=3){while(group+1<e.mesh.groups.length&&i>=e.mesh.groups[group].start+e.mesh.groups[group].count)group++;const color=e.mesh.groups[group]?.color??[.65,.68,.7,1];faces.push({points:e.mesh.indices.slice(i,i+3).map(j=>points[j]),fill:hex(color),kind:'bim',id,meshKind:category,tone:1,alpha:color[3]});}
      }
      rows.push({id,name:e.name,source:'ifc-reference',sourceModelId:model.id,sourceName:model.name,sourceSHA256:model.sourceSHA256,ifcGuid:e.guid,expressId:e.expressId,ifcClass:e.ifcClass,category,discipline:category==='other'?'other':discipline(category),levelId:e.levelExpressId?'IFCLEVEL:'+model.id+':'+e.levelExpressId:null,levelName:e.levelName,buildingId:'IFCMODEL:'+model.id,typeId:e.type?.expressId?model.id+':type:'+e.type.expressId:null,typeName:e.type?.name??null,materialId:null,material:null,materials:e.materials,systemId:null,phase:'existing',classification:null,locked:true,description:e.description,properties:[...(e.type?.properties??[]),...e.properties].map(p=>({...p,ifcType:/^Ifc[A-Za-z0-9]+$/.test(p.dataType)?p.dataType.toUpperCase():'',type:typeof p.value==='number'?'number':typeof p.value==='boolean'?'boolean':'text',value:p.value==null?'未提供':Array.isArray(p.value)?JSON.stringify(p.value):p.value})),geometry:null,geometryStatus:e.geometryStatus,quantities:{length:null,area:null,grossVolume:null,netVolume:null,surfaceArea:null},quantityStatus:'reference-only',parts:[],bounds:points.length?geometryBounds(points):null,faces});
    }
  }return rows;
}
export function federationSummary(project){const models=project.bim?.federation?.models??[];return {models:models.length,elements:models.reduce((n,m)=>n+m.elements.length,0),meshed:models.reduce((n,m)=>n+m.elements.filter(e=>e.mesh).length,0),triangles:models.reduce((n,m)=>n+m.elements.reduce((s,e)=>s+(e.mesh?.indices.length??0)/3,0),0),issues:models.reduce((n,m)=>n+m.diagnostics.filter(d=>d.severity!=='info').length,0),modelsSummary:models.map(m=>({id:m.id,name:m.name,sourceName:m.sourceName,schema:m.ifcSchema,unit:m.units.lengthName,visible:m.visible,transform:m.transform,elements:m.elements.length,meshed:m.elements.filter(e=>e.mesh).length,unmeshed:m.elements.filter(e=>e.geometryStatus==='unsupported'||e.geometryStatus==='error').length,sourceSHA256:m.sourceSHA256}))};}
/** Add newly requested meshes from the identical IFC without dropping prior issue references or placement. */
export function importFederationReference(project, incoming) {
  const previous = project.bim?.federation?.models.find(model => model.id === incoming.id);
  if (!previous?.geometryGuids || previous.sourceSHA256 !== incoming.sourceSHA256)
    return applyFederationCommands(project,[{op:'add',model:incoming}]);
  const replacement = {...incoming, name:previous.name, visible:previous.visible, transform:previous.transform};
  if(previous.revisionChange)replacement.revisionChange=previous.revisionChange;
  if (incoming.geometryGuids) {
    const selected = new Set(incoming.geometryGuids);
    const retained = new Set(previous.geometryGuids.filter(guid => !selected.has(guid)));
    const prior = new Map(previous.elements.filter(e => retained.has(e.guid)).map(e => [e.expressId,e]));
    replacement.elements = incoming.elements.map(element => {
      const earlier = prior.get(element.expressId);
      if (!earlier) return element;
      if (earlier.guid !== element.guid || earlier.ifcClass !== element.ifcClass)
        throw new Error('同一来源的 IFC 对象标识不一致');
      return {...element, geometryStatus:earlier.geometryStatus, mesh:earlier.mesh};
    });
    replacement.geometryGuids = [...new Set([...previous.geometryGuids,...selected])];
    const geometryCodes = new Set(['WIRE_GEOMETRY','GEOMETRY_UNSUPPORTED','GEOMETRY_ERROR']);
    replacement.diagnostics = [...incoming.diagnostics,...previous.diagnostics.filter(d => prior.has(d.expressId) && geometryCodes.has(d.code))];
  }
  return applyFederationCommands(project,[{op:'replace',id:previous.id,model:replacement}]);
}
function projectGuid(model){
  const projects=model.hierarchy.filter(h=>h.ifcClass==='IFCPROJECT');
  return projects.length===1?projects[0].guid:null;
}

// The project, storeys, openings and generic proxies are often shared across
// disciplines. Require continuity of actual typed products specific to one
// registered source. This is a local consistency check, not sender authentication.
const sourceClasses=new Set([
  ...Object.keys(CATEGORIES).filter(k=>k!=='IFCSPACE'),
  'IFCAIRTERMINAL','IFCAIRHANDLINGUNIT','IFCCHILLER','IFCBOILER','IFCFAN','IFCPUMP','IFCVALVE',
  'IFCCABLESEGMENT','IFCCABLEFITTING','IFCELECTRICDISTRIBUTIONBOARD','IFCLIGHTFIXTURE',
  'IFCFLOWSEGMENT','IFCFLOWTERMINAL','IFCFLOWFITTING','IFCFLOWMOVINGDEVICE','IFCENERGYCONVERSIONDEVICE',
  'IFCSENSOR','IFCALARM','IFCFIRESUPPRESSIONTERMINAL','IFCSANITARYTERMINAL','IFCCURTAINWALL',
  'IFCMEMBER','IFCPLATE','IFCRAMP','IFCRAMPFLIGHT','IFCCOVERING','IFCREINFORCINGMESH'
]);
function checkRevisionSource(models,previous,guid,after){
  const owners=new Map();
  for(const model of models){
    if(projectGuid(model)!==guid)continue;
    for(const element of model.elements){
      const key=element.guid;
      if(!key||!after.has(key))continue;
      // A GUID also used by a sibling cannot establish the revision target.
      owners.set(key,owners.has(key)?null:model);
    }
  }
  const matches=new Set();
  for(const model of models){
    for(const {guid:key,ifcClass} of model.elements){
      if(owners.get(key)===model&&sourceClasses.has(ifcClass)&&after.get(key).ifcClass===ifcClass){
        matches.add(model);break;
      }
    }
  }
  if(matches.size!==1||!matches.has(previous))
    throw new RangeError('无法唯一确认 IFC 换版来源。请核对目标专业和文件，至少保留一个仅属于该来源、类别一致的专业构件 GUID。若来源不同或构件全部重建，请作为独立参考模型导入。');
}

/** Prepare a single revision of one source model and its active cross-file references.
 * Historical document snapshots and conversion provenance keep their original IDs. */
export function prepareFederationRevision(project,modelId,candidate){
  const previous=project.bim?.federation?.models.find(m=>m.id===modelId);
  if(!previous)throw new RangeError('找不到待换版参考模型。');
  const incoming=normalizeIfcReferenceModel(candidate);
  if(previous.sourceSHA256===incoming.sourceSHA256)return {project,unchanged:true};
  if(project.bim.federation.models.some(m=>m!==previous&&(m.id===incoming.id||m.sourceSHA256===incoming.sourceSHA256)))
    throw new RangeError('该修订已作为另一个参考模型载入。');
  const guid=projectGuid(previous);
  if(!guid||guid!==projectGuid(incoming))throw new RangeError('两版必须具有同一个可核对的 IfcProject GUID。');
  const before=new Map(previous.elements.filter(e=>e.guid).map(e=>[e.guid,e]));
  const after=new Map(incoming.elements.filter(e=>e.guid).map(e=>[e.guid,e]));
  const byId=new Map(previous.elements.map(e=>[federationObjectId(previous.id,e.expressId),e]));
  const record={previousModelId:previous.id,previousName:previous.sourceName,previousSHA256:previous.sourceSHA256,
    previousBytes:previous.sourceBytes,projectGuid:guid,beforeRevision:project.revision,
    commonGuids:0,addedGuids:0,removedGuids:0,classChanges:0,stepChanges:0,
    previousWithoutGuid:previous.elements.length-before.size,incomingWithoutGuid:incoming.elements.length-after.size,
    links:[],issueIds:[],rebarIds:[]};
  for(const [key,old] of before){
    const next=after.get(key);
    if(!next)continue;
    record.commonGuids++;
    if(next.expressId!==old.expressId)record.stepChanges++;
    if(next.ifcClass!==old.ifcClass)record.classChanges++;
  }
  record.addedGuids=after.size-record.commonGuids;record.removedGuids=before.size-record.commonGuids;
  const rebound=new Map(),missing=new Set();
  function bind(id){
    const old=byId.get(id);if(!old)return id;
    if(rebound.has(id))return rebound.get(id);
    const next=after.get(old.guid);
    if(!next){missing.add(old.guid??id);return id;}
    const destination=federationObjectId(incoming.id,next.expressId);
    rebound.set(id,destination);
    record.links.push({guid:old.guid,previousExpressId:old.expressId,expressId:next.expressId,previousClass:old.ifcClass,previousGeometry:old.geometryStatus,geometry:next.geometryStatus});
    return destination;
  }
  const issues=project.bim.issues.map(issue=>{
    if(!issue.elementIds.some(id=>byId.has(id)))return issue;
    record.issueIds.push(issue.id);
    return {...issue,elementIds:issue.elementIds.map(bind)};
  });
  const elements=project.bim.elements.map(element=>{
    if(element.category!=='rebar')return element;
    const host=element.properties.find(p=>p.set==='TA_Reinforcement'&&p.name==='HostId');
    if(!host||!byId.has(host.value))return element;
    // Validate independently of the issue link cache: the same GUID can be
    // used by both a coordination issue and a physical reinforcement host.
    const old=byId.get(host.value),next=after.get(old.guid);
    if(next&&next.ifcClass!==old.ifcClass)
      throw new RangeError('钢筋宿主 '+old.guid+' 类别从 '+old.ifcClass+' 变为 '+next.ifcClass+'，请先核对并重新指定宿主。');
    if(next&&(next.geometryStatus!=='mesh'||!next.mesh?.indices.length))
      throw new RangeError('钢筋宿主 '+old.guid+' 缺少可用几何，请载入该构件网格后再换版。');
    record.rebarIds.push(element.id);
    return {...element,properties:element.properties.map(p=>p===host?{...p,value:bind(p.value)}:p)};
  });
  if(missing.size)throw new RangeError('换版中有 '+missing.size+' 个已关联构件缺少可对应的 GUID，请先核对相关议题或宿主：'+[...missing].slice(0,10).join('、'));
  checkRevisionSource(project.bim.federation.models,previous,guid,after);
  const model={...incoming,visible:previous.visible,transform:previous.transform,revisionChange:record};
  const models=project.bim.federation.models.map(m=>m.id===previous.id?model:m);
  const result=normalizeBuildingProject({...project,revision:project.revision+1,provenance:{...project.provenance,geometryReviewed:false},
    bim:{...project.bim,issues,elements,federation:{...project.bim.federation,models}}});
  return {project:result,modelId:model.id,unchanged:false};
}

export function federationRevisionReceipt(project,modelId){
  const m=project.bim?.federation?.models.find(item=>item.id===modelId),record=m?.revisionChange;
  if(!record)throw new RangeError('此模型没有已登记的换版记录。');
  const byId=new Map(m.elements.map(e=>[e.expressId,e]));
  return {format:'tensorarchitect-ifc-revision-receipt',schemaVersion:1,projectId:project.id,
    previous:{id:record.previousModelId,filename:record.previousName,sha256:record.previousSHA256,bytes:record.previousBytes},
    current:{id:m.id,filename:m.sourceName,sha256:m.sourceSHA256,bytes:m.sourceBytes},ifcProjectGuid:record.projectGuid,
    beforeRevision:record.beforeRevision,afterRevision:record.beforeRevision+1,
    counts:Object.fromEntries(['commonGuids','addedGuids','removedGuids','classChanges','stepChanges','previousWithoutGuid','incomingWithoutGuid'].map(k=>[k,record[k]])),
    issueIds:record.issueIds,rebarIds:record.rebarIds,links:record.links.map(link=>({...link,ifcClass:byId.get(link.expressId).ifcClass,
      previousObjectId:federationObjectId(record.previousModelId,link.previousExpressId),objectId:federationObjectId(m.id,link.expressId)})),
    engineeringApproved:false};
}
export function applyFederationCommands(input,commands,{expectedRevision}={}){
  const p=normalizeBuildingProject(input);if(!p.bim)throw new Error('先启用 BIM 项目');if(expectedRevision!==undefined&&p.revision!==expectedRevision)throw new Error('参考模型修改起点已过期');
  if(!Array.isArray(commands)||!commands.length||commands.length>30)throw new RangeError('参考模型命令须为 1–30 项');const data=structuredClone(p.bim.federation??{schemaVersion:1,models:[]});
  for(const c of commands){if(!c||Object.keys(c).some(k=>!['op','id','model','transform','visible'].includes(k)))throw new TypeError('参考模型命令字段无效');const at=data.models.findIndex(m=>m.id===c.id);
    if(c.op==='add'){const m=normalizeIfcReferenceModel(c.model);if(data.models.some(v=>v.id===m.id))throw new Error('此参考模型已存在；更新请显式替换');data.models.push(m);}
    else if(c.op==='replace'){if(at<0)throw new Error('待替换参考模型不存在');const m=normalizeIfcReferenceModel(c.model);if(m.id!==c.id)throw new Error('替换须保持模型 ID');if(m.sourceSHA256!==data.models[at].sourceSHA256)throw new Error('IFC 原件已变化，请使用参考模型换版核对来源与宿主。');data.models[at]=m;}
    else if(c.op==='remove'){if(at<0)throw new Error('参考模型不存在');data.models.splice(at,1);}
    else if(c.op==='transform'){if(at<0)throw new Error('参考模型不存在');data.models[at].transform=normalizeFederationTransform(c.transform);}
    else if(c.op==='visibility'){if(at<0||typeof c.visible!=='boolean')throw new Error('参考模型显示状态无效');data.models[at].visible=c.visible;}
    else throw new Error('参考模型命令不支持 '+c.op);
  }
  p.bim.federation=normalizeBimFederation(data,p);p.revision++;p.provenance.geometryReviewed=false;return normalizeBuildingProject(p);
}
/** Recognises a closed, axis-aligned rectangular prism; does not fit arbitrary solids. */
export function referenceBoxCandidate(model,element,{tolerance=1e-5}={}){
  if(!element.mesh?.indices.length)return {supported:false,reason:'没有三角网格'};
  const category=CATEGORIES[element.ifcClass];if(!['column','beam','foundation','slab','roof','equipment','furniture','cabletray','duct'].includes(category))return {supported:false,reason:'当前仅转换已验证的柱、梁、基础、板、屋面及矩形设备/家具/桥架/风管'};
  const points=[];for(let i=0;i<element.mesh.positions.length;i+=3)points.push(transformFederationPoint(element.mesh.positions.slice(i,i+3),model.transform));const bounds=geometryBounds(points),size=bounds.max.map((x,i)=>x-bounds.min[i]);
  if(size.some(x=>x<tolerance))return {supported:false,reason:'几何退化'};
  const corners=new Set();for(const p of points){let key='';for(let axis=0;axis<3;axis++){if(Math.abs(p[axis]-bounds.min[axis])<=tolerance)key+='0';else if(Math.abs(p[axis]-bounds.max[axis])<=tolerance)key+='1';else return {supported:false,reason:'含非长方体顶点、孔洞或斜向几何'};}corners.add(key);}if(corners.size!==8)return {supported:false,reason:'长方体角点不完整'};
  let area=0,volume=0;const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],sub=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  for(let i=0;i<element.mesh.indices.length;i+=3){const [a,b,c]=element.mesh.indices.slice(i,i+3).map(j=>points[j]),normal=cross(sub(b,a),sub(c,a));if(Math.hypot(...normal)<1e-12)continue;const unit=normal.map(x=>x/Math.hypot(...normal));if(unit.filter(x=>Math.abs(x)>1e-7).length!==1)return {supported:false,reason:'包含斜面'};area+=Math.hypot(...normal)/2;volume+=dot(sub(a,bounds.min),cross(sub(b,bounds.min),sub(c,bounds.min)))/6;}
  const expectedVolume=size.reduce((a,b)=>a*b,1),expectedArea=2*(size[0]*size[1]+size[0]*size[2]+size[1]*size[2]);if(Math.abs(Math.abs(volume)-expectedVolume)>Math.max(1e-7,expectedVolume*1e-5)||Math.abs(area-expectedArea)>Math.max(1e-7,expectedArea*1e-5))return {supported:false,reason:'面面积或闭合体积不符合完整长方体'};
  return {supported:true,category,bounds,size,volume:expectedVolume,surfaceArea:expectedArea};
}
export function referenceToBimElement(project,modelId,expressId,{id,levelId,name}={}){
  const model=project.bim?.federation?.models.find(m=>m.id===modelId),e=model?.elements.find(e=>e.expressId===expressId);if(!e)throw new Error('参考构件不存在');const candidate=referenceBoxCandidate(model,e);if(!candidate.supported)throw new Error(candidate.reason);
  const l=project.levels.find(l=>l.id===levelId),b=project.buildings.find(b=>b.id===l?.buildingId);if(!l||!b)throw new Error('请选择目标楼层');
  const properties=e.properties.filter(p=>['number','boolean','string'].includes(typeof p.value)).map(p=>({set:p.set,name:p.name,type:typeof p.value==='string'?'text':typeof p.value,value:p.value,unit:p.unit}));
  properties.push({set:'TA_SourceIFC',name:'GUID',type:'text',value:e.guid??'',unit:''},{set:'TA_SourceIFC',name:'SourceSHA256',type:'text',value:model.sourceSHA256,unit:''},{set:'TA_SourceIFC',name:'ExpressID',type:'number',value:e.expressId,unit:''});
  return {id:id??'EDIT-'+model.id+'-'+expressId,name:name??e.name,category:candidate.category,levelId,typeId:null,materialId:null,systemId:null,phase:'existing',locked:false,description:'从 '+model.sourceName+' 的已验证轴对齐长方体转换；来源仍独立保留。',classification:null,properties,geometry:{kind:'box',x:candidate.bounds.min[0]-b.x,y:candidate.bounds.min[1]-b.y,z:candidate.bounds.min[2]-l.elevation,width:candidate.size[0],depth:candidate.size[1],height:candidate.size[2],rotation:0}};
}
