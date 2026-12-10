/** External IFC ingest using the pinned official web-ifc geometry engine. */
import {FEDERATION_LIMITS,normalizeIfcReferenceModel,normalizeGeometryGuids} from './bim-federation-schema.js';
const scalar=x=>x==null?null:typeof x==='object'&&'value'in x?x.value:x;
const str=x=>String(scalar(x)??'');
const ref=x=>x&&typeof x==='object'&&typeof x.value==='number'?x.value:null;
const vec=v=>{const a=[];for(let i=0;i<v.size();i++)a.push(v.get(i));return a;};
const rgba=c=>[c.x,c.y,c.z,c.w].map(v=>Math.min(1,Math.max(0,Number.isFinite(v)?v:1)));
const prefixes={EXA:1e18,PETA:1e15,TERA:1e12,GIGA:1e9,MEGA:1e6,KILO:1e3,HECTO:1e2,DECA:10,DECI:.1,CENTI:.01,MILLI:.001,MICRO:1e-6,NANO:1e-9,PICO:1e-12};
const apply=(p,m)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
const safeValue=v=>{const s=scalar(v);if(s==null||['string','number','boolean'].includes(typeof s))return s;if(Array.isArray(s))return s.map(safeValue);return JSON.stringify(s);};
// Reference meshes store positions, triangle indices and colour groups. The
// tessellator may repeat a position for each face normal. Index only exact
// coordinate matches within this placement, preserving triangle order/winding.
function appendMeshPart(positions, indices, vertex, index, transform, previousVertices) {
  if (vertex.length % 6 || index.length % 3) throw new Error('IFC 几何缓冲区长度无效');
  const distinct = new Map(), remap = new Uint32Array(vertex.length / 6);
  for (let k = 0; k < vertex.length; k += 6) {
    const x = vertex[k], y = vertex[k+1], z = vertex[k+2];
    const key = x + ',' + y + ',' + z;
    let target = distinct.get(key);
    if (target === undefined) {
      target = positions.length / 3;
      if (previousVertices + target >= FEDERATION_LIMITS.vertices) throw new RangeError('IFC 几何超过当前 400000 顶点上限，未截断导入');
      const world = apply([x,y,z],transform);
      positions.push(world[0],-world[2],world[1]);
      distinct.set(key,target);
    }
    remap[k/6] = target;
  }
  for (const source of index) {
    if (source >= remap.length) throw new Error('IFC 三角形索引越界');
    indices.push(remap[source]);
  }
}
function bytes(input){if(input instanceof Uint8Array)return input;if(input instanceof ArrayBuffer)return new Uint8Array(input);if(typeof input==='string')return new TextEncoder().encode(input);throw new TypeError('IFC 输入应为 UTF-8 文本或字节');}
async function digest(data){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export async function createBrowserIfcAPI(){const {IfcAPI}=await import('../vendor/web-ifc/web-ifc-api.js');const api=new IfcAPI();api.SetWasmPath(new URL('../vendor/web-ifc/',import.meta.url).href,true);await api.Init(undefined,true);return api;}

/** Fully parses a source or rejects it. Missing/unsupported geometry remains an explicit element record. */
export async function importIFCReference(input,{api:providedAPI,id,name,sourceName='reference.ifc',geometryGuids,inheritedGeometryGuids,indexOnly=false,now=()=>new Date().toISOString(),onProgress=()=>{}}={}){
  if(geometryGuids!==undefined&&inheritedGeometryGuids!==undefined)throw new TypeError('请指定一种几何选择来源。');
  if(typeof indexOnly!=='boolean')throw new TypeError('仅索引模式须为布尔值。');
  if(indexOnly&&(geometryGuids!==undefined||inheritedGeometryGuids!==undefined))throw new TypeError('仅索引模式不能同时指定几何选择。');
  const inherited=inheritedGeometryGuids!==undefined;
  const requested=inherited?inheritedGeometryGuids:geometryGuids;
  const selection=indexOnly?new Set():requested===undefined?null:inherited&&Array.isArray(requested)&&!requested.length?new Set():normalizeGeometryGuids(requested);
  const data=bytes(input);if(!data.length||data.length>FEDERATION_LIMITS.fileBytes)throw new RangeError('外部 IFC 文件须在 1 字节至 128 MiB 范围');
  const start=new TextDecoder().decode(data.subarray(0,1024));if(!/ISO-10303-21/i.test(start))throw new TypeError('仅支持 STEP IFC；请先解压 IFCZIP，或转换 IFCXML');
  const sha=await digest(data),api=providedAPI??await createBrowserIfcAPI();let modelID=-1;
  try{
    modelID=api.OpenModel(data,{COORDINATE_TO_ORIGIN:false,CIRCLE_SEGMENTS:32,MEMORY_LIMIT:512*1024*1024,ALLOW_INCOMPATIBLE_SCHEMA_ALIASES:false});
    if(modelID<0)throw new Error('IFC 解析失败或模式未受当前解析器支持');
    const diagnostics=[],cache=new Map();
    const diagnostic=(code,message,expressId=null,severity='warning')=>diagnostics.push({severity,code,message:String(message).slice(0,2000),expressId});
    const line=n=>{if(n==null)return null;if(!cache.has(n))cache.set(n,api.GetLine(modelID,n,false,false));return cache.get(n);};
    const type=l=>l?api.GetNameFromTypeCode(l.type).toUpperCase():'';
    const typed=n=>{const code=api.GetTypeCodeFromName(n);return code?vec(api.GetLineIDsWithType(modelID,code,true)):[];};
    const related=new Map(),contained=new Map(),parent=new Map(),typeFor=new Map(),materialFor=new Map(),systemFor=new Map();
    const push=(map,key,item)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(item);};
    for(const n of typed('IFCRELDEFINESBYPROPERTIES')){const r=line(n),p=ref(r.RelatingPropertyDefinition);for(const o of r.RelatedObjects??[])push(related,ref(o),p);}
    for(const n of typed('IFCRELDEFINESBYTYPE')){const r=line(n);for(const o of r.RelatedObjects??[])typeFor.set(ref(o),ref(r.RelatingType));}
    for(const n of typed('IFCRELCONTAINEDINSPATIALSTRUCTURE')){const r=line(n);for(const o of r.RelatedElements??[])contained.set(ref(o),ref(r.RelatingStructure));}
    for(const n of typed('IFCRELAGGREGATES')){const r=line(n);for(const o of r.RelatedObjects??[])parent.set(ref(o),ref(r.RelatingObject));}
    for(const n of typed('IFCRELVOIDSELEMENT')){const r=line(n);parent.set(ref(r.RelatedOpeningElement),ref(r.RelatingBuildingElement));}
    for(const n of typed('IFCRELFILLSELEMENT')){const r=line(n);parent.set(ref(r.RelatedBuildingElement),ref(r.RelatingOpeningElement));}
    for(const n of typed('IFCRELASSOCIATESMATERIAL')){const r=line(n);for(const o of r.RelatedObjects??[])push(materialFor,ref(o),ref(r.RelatingMaterial));}
    for(const n of typed('IFCRELASSIGNSTOGROUP')){const r=line(n),g=line(ref(r.RelatingGroup));if(g&&type(g).includes('SYSTEM'))for(const o of r.RelatedObjects??[])push(systemFor,ref(o),{expressId:g.expressID,guid:scalar(g.GlobalId),ifcClass:type(g),name:str(g.Name)});}
    const unitLabel=u=>{const a=line(ref(u));if(!a)return '';return [str(a.Prefix),str(a.Name)||type(a)].filter(Boolean).join('');};
    const propertySets=(ids,source)=>{
      const values=[];
      for(const pid of ids){const p=line(pid);if(!p)continue;for(const item of p.HasProperties??p.Quantities??[]){const q=line(ref(item));if(!q)continue;
        const qtype=type(q),v=q.NominalValue??q.LengthValue??q.AreaValue??q.VolumeValue??q.CountValue??q.WeightValue??q.TimeValue??q.EnumerationValues??q.ListValues;
        if(v===undefined){diagnostic('PROPERTY_KIND_UNSUPPORTED','保留属性名称；当前未转换 '+qtype+' 的结构化取值',q.expressID);values.push({set:str(p.Name),name:str(q.Name),value:null,dataType:qtype,unit:unitLabel(q.Unit),source});}
        else values.push({set:str(p.Name),name:str(q.Name),value:safeValue(v),dataType:v?.constructor?.name??qtype,unit:unitLabel(q.Unit),source:qtype.startsWith('IFCQUANTITY')?'quantity':source});
      }}return values;
    };
    const typesCache=new Map();const getType=n=>{const tid=typeFor.get(n);if(!tid)return null;if(typesCache.has(tid))return typesCache.get(tid);const t=line(tid),out={expressId:tid,guid:scalar(t.GlobalId),ifcClass:type(t),name:str(t.Name),properties:propertySets([...(t.HasPropertySets??[]).map(ref),...(related.get(tid)??[])],'type')};typesCache.set(tid,out);return out;};
    const getMaterials=(n)=>{
      const rows=[],seen=new Set(),walk=(mid,depth=0)=>{if(mid==null||seen.has(mid)||depth>8)return;seen.add(mid);const m=line(mid);if(!m)return;const k=type(m);
        if(k==='IFCMATERIAL')rows.push({name:str(m.Name),thickness:null,category:str(m.Category)});
        else if(k==='IFCMATERIALLAYER'){const material=line(ref(m.Material));rows.push({name:str(material?.Name)||str(m.Name),thickness:scalar(m.LayerThickness),category:str(m.Category)||str(material?.Category)});}
        else{for(const key of ['ForLayerSet','ForProfileSet','Material','ForLayerEndSet','ForProfileEndSet'])if(m[key])walk(ref(m[key]),depth+1);for(const key of ['MaterialLayers','Materials','MaterialProfiles','MaterialConstituents'])for(const r of m[key]??[])walk(ref(r),depth+1);}
      };for(const rid of [...(materialFor.get(n)??[]),...(materialFor.get(typeFor.get(n))??[])])walk(rid);return rows;
    };
    const spatialIds=new Set([...typed('IFCSPATIALSTRUCTUREELEMENT'),...typed('IFCSPATIALELEMENT'),...typed('IFCPROJECT')]);
    const hierarchy=[...spatialIds].map(n=>{const e=line(n);return {expressId:n,guid:scalar(e.GlobalId),ifcClass:type(e),name:str(e.Name),parentExpressId:parent.get(n)??null,elevation:scalar(e.Elevation)};});
    const level=n=>{let at=contained.get(n)??parent.get(n),guard=new Set();while(at&&!guard.has(at)){guard.add(at);const p=line(at);if(type(p)==='IFCBUILDINGSTOREY')return p;at=parent.get(at)??contained.get(at);}return null;};
    const units={lengthName:'METRE',lengthScaleToMetres:1,propertyValues:'source-unit values; geometry converted to metres'};
    function lengthUnit(uid,seen=new Set()){if(seen.has(uid))throw new Error('IFC 长度单位循环引用');seen.add(uid);const u=line(uid);if(!u)return null;const k=type(u);
      if(k==='IFCSIUNIT'&&str(u.UnitType)==='LENGTHUNIT'){const prefix=str(u.Prefix),scale=prefix?prefixes[prefix]:1;if(!scale)throw new Error('不支持的 SI 前缀 '+prefix);return {lengthName:prefix+str(u.Name),lengthScaleToMetres:scale};}
      if(k==='IFCCONVERSIONBASEDUNIT'&&str(u.UnitType)==='LENGTHUNIT'){const c=line(ref(u.ConversionFactor)),base=lengthUnit(ref(c.UnitComponent),seen);if(!base)throw new Error('转换长度单位缺少基础单位');return {lengthName:str(u.Name),lengthScaleToMetres:Number(scalar(c.ValueComponent))*base.lengthScaleToMetres};}return null;
    }
    const projects=typed('IFCPROJECT');if(!projects.length)throw new Error('IFC 缺少 IfcProject');
    let declaredLength=false;for(const project of projects){const ua=line(ref(line(project).UnitsInContext));for(const u of ua?.Units??[]){const l=lengthUnit(ref(u));if(l){if(declaredLength&&Math.abs(l.lengthScaleToMetres-units.lengthScaleToMetres)>1e-12)throw new Error('多项目长度单位不一致，请拆分 IFC');Object.assign(units,l);declaredLength=true;}}}
    if(!declaredLength)throw new Error('IFC 未声明受支持的长度单位；不猜测比例');
    const georeference=[];for(const name of ['IFCMAPCONVERSION','IFCMAPCONVERSIONSCALED','IFCPROJECTEDCRS','IFCRIGIDOPERATION'])for(const n of typed(name)){if(georeference.some(v=>v.expressId===n))continue;const l=line(n),attributes={};for(const [k,v]of Object.entries(l)){if(['type','expressID'].includes(k))continue;if(v&&typeof v==='object'&&v.type===5)attributes[k]='#'+v.value;else attributes[k]=safeValue(v);}georeference.push({ifcClass:type(l),expressId:n,attributes});}
    if(georeference.length)diagnostic('MAP_CRS_METADATA','已保留地图转换与坐标系；显示使用 IFC 项目坐标，不自动重投影地理坐标。',null,'info');
    const productIds=typed('IFCPRODUCT');if(productIds.length>FEDERATION_LIMITS.elements)throw new RangeError('IFC 构件数超过 20000，未截断导入');
    const elements=[];let totalVertices=0,totalTriangles=0;
    for(let i=0;i<productIds.length;i++){
      const n=productIds[i],e=line(n),l=level(n),record={expressId:n,guid:scalar(e.GlobalId),ifcClass:type(e),name:str(e.Name)||type(e)+' #'+n,description:str(e.Description),tag:str(e.Tag),levelExpressId:l?.expressID??null,levelName:str(l?.Name),type:getType(n),materials:getMaterials(n),systems:systemFor.get(n)??[],properties:propertySets(related.get(n)??[],'instance'),geometryStatus:e.Representation?'unsupported':'no-representation',mesh:null};
      if(e.Representation && selection && !selection.has(record.guid)){
        record.geometryStatus='outside-selection';
      }else if(e.Representation){
        let flat;
        try{flat=api.GetFlatMesh(modelID,n);const positions=[],indices=[],groups=[];
          for(let j=0;j<flat.geometries.size();j++){const placed=flat.geometries.get(j);if(placed.geomType&&placed.geomType!==0){diagnostic('WIRE_GEOMETRY','曲线或点表示已保留对象资料，当前参考视图仅绘制三角面。',n);continue;}
            const g=api.GetGeometry(modelID,placed.geometryExpressID);
            try{
              const indexCount=g.GetIndexDataSize(),begin=indices.length;
              if(totalTriangles+(begin+indexCount)/3>FEDERATION_LIMITS.triangles)throw new RangeError('IFC 几何超过当前 400000 三角形上限，未截断导入');
              if(!indexCount)continue;
              const vertex=api.GetVertexArray(g.GetVertexData(),g.GetVertexDataSize()),index=api.GetIndexArray(g.GetIndexData(),indexCount);
              appendMeshPart(positions,indices,vertex,index,placed.flatTransformation,totalVertices);
              groups.push({start:begin,count:index.length,color:rgba(placed.color)});
            }finally{g.delete?.();}
          }
          if(indices.length){totalVertices+=positions.length/3;totalTriangles+=indices.length/3;record.mesh={positions,indices,groups};record.geometryStatus='mesh';}
          else diagnostic('GEOMETRY_UNSUPPORTED','此对象有 IFC 表示但未产生三角网格；对象和属性仍保留。',n);
        }catch(error){if(error instanceof RangeError)throw error;record.geometryStatus='error';diagnostic('GEOMETRY_ERROR',error.message,n,'error');}finally{flat?.delete?.();}
      }
      if(!record.guid)diagnostic('GUID_MISSING','对象缺少 IFC GUID；仍保留 STEP ID，不能用于跨文件 GUID 协调。',n);
      if(!e.Representation&&!spatialIds.has(n))diagnostic('NO_REPRESENTATION','对象未提供 IFC 几何表示；已保留资料，视图不会补造实体。',n,'info');
      elements.push(record);if(i%25===0||i===productIds.length-1)onProgress({stage:'geometry',completed:i+1,total:productIds.length,triangles:totalTriangles});
    }
    if(inherited){
      const present=new Set(elements.map(e=>e.guid));
      for(const guid of selection)if(!present.has(guid))selection.delete(guid);
    }
    diagnostic('GEOMETRY_FRAME','网格以米和 Z 向上保存，已应用所有 IFC 放置矩阵；源属性和材料层厚度保留原始单位。',null,'info');
    return normalizeIfcReferenceModel({id:id??'IFC-'+sha.slice(0,16),name:name??sourceName.replace(/\.ifc$/i,''),sourceName,sourceSHA256:sha,sourceBytes:data.length,ifcSchema:api.GetModelSchema(modelID),importedAt:now(),units,transform:{translation:[0,0,0],rotationZ:0},visible:true,...(selection?{geometryGuids:[...selection]}:{}),hierarchy,georeference,elements,diagnostics,parser:'web-ifc 0.0.81 / single-thread WASM'});
  }finally{if(modelID>=0)api.CloseModel(modelID);if(!providedAPI)api.Dispose?.();}
}
