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
export function applyFederationCommands(input,commands,{expectedRevision}={}){
  const p=normalizeBuildingProject(input);if(!p.bim)throw new Error('先启用 BIM 项目');if(expectedRevision!==undefined&&p.revision!==expectedRevision)throw new Error('参考模型修改起点已过期');
  if(!Array.isArray(commands)||!commands.length||commands.length>30)throw new RangeError('参考模型命令须为 1–30 项');const data=structuredClone(p.bim.federation??{schemaVersion:1,models:[]});
  for(const c of commands){if(!c||Object.keys(c).some(k=>!['op','id','model','transform','visible'].includes(k)))throw new TypeError('参考模型命令字段无效');const at=data.models.findIndex(m=>m.id===c.id);
    if(c.op==='add'){const m=normalizeIfcReferenceModel(c.model);if(data.models.some(v=>v.id===m.id))throw new Error('此参考模型已存在；更新请显式替换');data.models.push(m);}
    else if(c.op==='replace'){if(at<0)throw new Error('待替换参考模型不存在');const m=normalizeIfcReferenceModel(c.model);if(m.id!==c.id)throw new Error('替换须保持模型 ID');data.models[at]=m;}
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
