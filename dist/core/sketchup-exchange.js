/** SketchUp reference geometry exchange. Local vertices and world translations
 * are metres; matrices are cumulative, affine, column-major. Reading this JSON
 * does not parse SKP, reconstruct BIM semantics or approve an engineering design.
 */
export const SKETCHUP_EXCHANGE_FORMAT = 'tensorarchitect-sketchup-exchange';
export const SKETCHUP_EXCHANGE_VERSION = 1;
export const SKETCHUP_EXCHANGE_LIMITS = Object.freeze({fileBytes:32*1024*1024,objects:30000,vertices:400000,triangles:400000,pathDepth:32,coordinate:1000000,diagnostics:200});
const LIMITS=SKETCHUP_EXCHANGE_LIMITS;
const plain=(x,l)=>{if(!x||typeof x!=='object'||Array.isArray(x)||![Object.prototype,null].includes(Object.getPrototypeOf(x)))throw new TypeError(l+' 必须是普通对象');return x;};
function keys(x,allowed,l){plain(x,l);for(const k of Object.keys(x))if(!allowed.includes(k))throw new TypeError(l+' 未知字段 '+k);}
function text(x,l,max=500,empty=false){if(typeof x!=='string'||x.length>max||(!empty&&!x.trim())||/[\u0000-\u001f\u007f]/.test(x))throw new TypeError(l+' 需要有界文本');return x;}
function number(x,l,min=-LIMITS.coordinate,max=LIMITS.coordinate){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw new RangeError(l+' 数值无效或越界');return Object.is(x,-0)?0:x;}
function integer(x,l,min,max){number(x,l,min,max);if(!Number.isSafeInteger(x))throw new RangeError(l+' 必须是安全整数');return x;}
function array(x,l,max,min=0){if(!Array.isArray(x)||x.length<min||x.length>max)throw new RangeError(l+' 数量需要 '+min+'–'+max);return x;}
function bool(x,l){if(typeof x!=='boolean')throw new TypeError(l+' 必须是布尔值');return x;}
function sourceId(x,l){text(x,l,30);if(!/^[1-9][0-9]*$/.test(x))throw new TypeError(l+' 必须是持久 ID 字符串');return x;}
function fileName(x,l){text(x,l,240);if(/[\\/]/.test(x)||x==='.'||x==='..')throw new TypeError(l+' 只保留文件名');return x;}
function material(x,l){if(x===null)return null;keys(x,['name','color','texture','source'],l);const color=array(x.color,l+' RGBA',4,4).map(v=>number(v,l+' RGBA',0,1));let texture=null;
  if(x.texture!==null){keys(x.texture,['fileName','widthMetres','heightMetres'],l+' 贴图');texture={fileName:fileName(x.texture.fileName,l+' 贴图文件名'),widthMetres:number(x.texture.widthMetres,l+' 贴图宽度',Number.MIN_VALUE),heightMetres:number(x.texture.heightMetres,l+' 贴图高度',Number.MIN_VALUE)};}
  if(!['face','instance'].includes(x.source))throw new TypeError(l+' 来源无效');return {name:text(x.name,l+' 名称'),color,texture,source:x.source};
}
export function sketchUpTransformDeterminant(matrix){return matrix[0]*(matrix[5]*matrix[10]-matrix[9]*matrix[6])-matrix[4]*(matrix[1]*matrix[10]-matrix[9]*matrix[2])+matrix[8]*(matrix[1]*matrix[6]-matrix[5]*matrix[2]);}
function transform(raw){const m=array(raw,'累计变换',16,16).map(v=>number(v,'累计变换'));if(m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)throw new RangeError('仅接受规范化的仿射变换，末行为 0,0,0,1');
  const scales=[Math.hypot(m[0],m[1],m[2]),Math.hypot(m[4],m[5],m[6]),Math.hypot(m[8],m[9],m[10])];
  if(scales.some(s=>s<1e-9)||Math.abs(sketchUpTransformDeterminant(m))/(scales[0]*scales[1]*scales[2])<1e-12)throw new RangeError('累计变换退化，不能生成有效几何');return m;
}
function worldPoint(m,p){return [0,1,2].map(i=>number(m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12],'世界坐标'));}
function triangleArea(a,b,c){const u=b.map((v,i)=>v-a[i]),v=c.map((x,i)=>x-a[i]);return .5*Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);}
function bounds(points){if(!points.length)return null;const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const p of points)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}return {min,max,width:max[0]-min[0],depth:max[1]-min[1],height:max[2]-min[2]};}
const colorHex=rgba=>'#'+rgba.slice(0,3).map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
const defaultColor=[.66,.73,.69,1];

export function parseSketchUpExchange(contents){if(typeof contents!=='string'||new TextEncoder().encode(contents).length>LIMITS.fileBytes)throw new RangeError('SketchUp 交换文件超过 32 MiB 或不是文本');let input;try{input=JSON.parse(contents);}catch{throw new TypeError('SketchUp 交换文件不是有效 JSON');}return normalizeSketchUpExchange(input);}

export function normalizeSketchUpExchange(input){
  keys(input,['format','version','name','units','coordinateSystem','source','options','objects','diagnostics'],'SketchUp 交换文件');
  if(input.format!==SKETCHUP_EXCHANGE_FORMAT||input.version!==1||input.units!=='m'||input.coordinateSystem!=='right-handed-z-up')throw new TypeError('SketchUp 交换格式、版本、米制单位或坐标系不受支持');
  keys(input.source,['fileName','sketchupVersion','exporterVersion','exportedAt','modelGuid','savedFileSHA256','modifiedSinceSave','displayUnit'],'SketchUp 来源');
  const s=input.source,exportedAt=text(s.exportedAt,'导出时间',40);if(!/^\d{4}-\d{2}-\d{2}T/.test(exportedAt)||!Number.isFinite(Date.parse(exportedAt)))throw new TypeError('SketchUp 导出时间无效');
  if(s.savedFileSHA256!==null&&(typeof s.savedFileSHA256!=='string'||!/^[a-f0-9]{64}$/.test(s.savedFileSHA256)))throw new TypeError('已保存 SKP 文件摘要无效');
  const source={fileName:fileName(s.fileName,'源 SKP 文件名'),sketchupVersion:text(s.sketchupVersion,'SketchUp 版本',80),exporterVersion:text(s.exporterVersion,'导出器版本',80),exportedAt,modelGuid:text(s.modelGuid,'模型 GUID',160),savedFileSHA256:s.savedFileSHA256,modifiedSinceSave:bool(s.modifiedSinceSave,'模型未保存状态'),displayUnit:text(s.displayUnit,'显示单位',100)};
  keys(input.options,['visibility','textures'],'导出选项');if(!['visible','all'].includes(input.options.visibility)||input.options.textures!=='metadata-only')throw new TypeError('SketchUp 可见性或贴图选项不受支持');
  const options={visibility:input.options.visibility,textures:'metadata-only'},ids=new Set(),paths=new Set();let vertexCount=0,triangleCount=0;
  const objects=array(input.objects,'SketchUp 面对象',LIMITS.objects,1).map(o=>{
    keys(o,['id','name','tag','sourceFaceId','instancePath','transform','positions','indices','frontMaterial','backMaterial'],'SketchUp 面对象');
    const sourceFaceId=sourceId(o.sourceFaceId,'面持久 ID');
    const instancePath=array(o.instancePath,'实例路径',LIMITS.pathDepth).map(part=>{keys(part,['id','name','kind','tag','definitionGuid'],'实例路径项');if(!['group','component'].includes(part.kind))throw new TypeError('实例路径类别无效');return {id:sourceId(part.id,'实例持久 ID'),name:text(part.name,'实例名称',500,true),kind:part.kind,tag:text(part.tag,'实例标签',240,true),definitionGuid:part.definitionGuid===null?null:text(part.definitionGuid,'组件定义 GUID',160)};});
    const pathKey=[...instancePath.map(p=>p.id),sourceFaceId].join(':'),id=text(o.id,'对象 ID',1200);if(id!=='su:'+pathKey)throw new TypeError('对象 ID 必须关联完整实例路径和面 ID');if(ids.has(id)||paths.has(pathKey))throw new RangeError('SketchUp 面实例 ID 重复');ids.add(id);paths.add(pathKey);
    const matrix=transform(o.transform),rawPositions=array(o.positions,'局部顶点',LIMITS.vertices*3,9),rawIndices=array(o.indices,'三角形索引',LIMITS.triangles*3,3);
    if(rawPositions.length%3||rawIndices.length%3)throw new RangeError('SketchUp 顶点和三角形长度必须是 3 的倍数');vertexCount+=rawPositions.length/3;triangleCount+=rawIndices.length/3;if(vertexCount>LIMITS.vertices||triangleCount>LIMITS.triangles)throw new RangeError('SketchUp 总网格超过当前预算，请按工作集拆分');
    const positions=rawPositions.map(v=>number(v,'局部米制坐标')),indices=rawIndices.map(v=>integer(v,'三角形索引',0,positions.length/3-1));
    const points=[];for(let i=0;i<positions.length;i+=3)points.push(worldPoint(matrix,positions.slice(i,i+3)));
    for(let i=0;i<indices.length;i+=3){const a=indices[i],b=indices[i+1],c=indices[i+2];if(a===b||a===c||b===c||triangleArea(points[a],points[b],points[c])<1e-18)throw new RangeError('SketchUp 面包含退化三角形');}
    return {id,name:text(o.name,'面对象名称',500),tag:text(o.tag,'面标签',240,true),sourceFaceId,instancePath,transform:matrix,positions,indices,frontMaterial:material(o.frontMaterial,'正面材质'),backMaterial:material(o.backMaterial,'背面材质')};
  });
  const diagnostics=array(input.diagnostics,'SketchUp 导出诊断',LIMITS.diagnostics).map(d=>{keys(d,['severity','code','message','count'],'SketchUp 诊断');if(!['info','warning','error'].includes(d.severity))throw new TypeError('SketchUp 诊断级别无效');return {severity:d.severity,code:text(d.code,'诊断代码',100),message:text(d.message,'诊断说明',2000),count:integer(d.count,'诊断计数',0,1000000000)};});
  return {format:SKETCHUP_EXCHANGE_FORMAT,version:1,name:text(input.name,'模型名称',240),units:'m',coordinateSystem:'right-handed-z-up',source,options,objects,diagnostics};
}

function meshFromNormalized(model){const positions=[],indices=[],vertices=[],faces=[],objects=[],groups=[];
  for(const o of model.objects){const firstVertex=vertices.length,firstIndex=indices.length,firstFace=faces.length,color=o.frontMaterial?.color??defaultColor,hex=colorHex(color),mirrored=sketchUpTransformDeterminant(o.transform)<0,points=[];let surfaceAreaM2=0;
    for(let i=0;i<o.positions.length;i+=3){const p=worldPoint(o.transform,o.positions.slice(i,i+3));points.push(p);vertices.push(p);positions.push(...p);}
    for(let i=0;i<o.indices.length;i+=3){let tri=o.indices.slice(i,i+3);if(mirrored)tri=[tri[0],tri[2],tri[1]];surfaceAreaM2+=triangleArea(...tri.map(j=>points[j]));const world=tri.map(j=>j+firstVertex);indices.push(...world);faces.push({indices:world,objectId:o.id,color:hex,kind:'sketchup-reference'});}
    const indexCount=indices.length-firstIndex;objects.push({id:o.id,name:o.name,tag:o.tag,kind:'sketchup-reference',firstVertex,vertexCount:points.length,firstFace,faceCount:indexCount/3,firstIndex,indexCount,color:[...color],bounds:bounds(points),surfaceAreaM2,mirrored,instancePath:structuredClone(o.instancePath),sourceFaceId:o.sourceFaceId});groups.push({start:firstIndex,count:indexCount,color:[...color],objectId:o.id});
  }
  return {positions,indices,vertices,faces,objects,groups,bounds:bounds(vertices),units:'m',engineeringApproved:false,scope:'SketchUp reference triangle surfaces; no semantic BIM reconstruction, quantities, solid-volume certification or engineering approval.'};
}
export function sketchUpExchangeMesh(input){return meshFromNormalized(normalizeSketchUpExchange(input));}
export function analyzeSketchUpExchange(input){const model=normalizeSketchUpExchange(input),mesh=meshFromNormalized(model),diagnostics=structuredClone(model.diagnostics);
  diagnostics.push({severity:'warning',code:'reference-geometry-only',message:'已读取实际参考几何。墙、板、梁、设备及楼层语义仍需明确确认；没有执行结构、机电或法规审查。',count:model.objects.length});
  if(model.source.modifiedSinceSave)diagnostics.push({severity:'warning',code:'unsaved-model-changes',message:'导出时模型有未保存修改；savedFileSHA256 仅识别磁盘上已保存的 SKP，不证明当前交换几何与它完全相同。',count:1});
  if(model.source.savedFileSHA256===null)diagnostics.push({severity:'warning',code:'saved-file-hash-unavailable',message:'未取得已保存 SKP 的摘要；应另行登记收到的原始文件及版本。',count:1});
  if(model.options.visibility==='visible')diagnostics.push({severity:'warning',code:'visibility-filtered',message:'本次只包含导出时模型设置下可见的面；可能遗漏被隐藏的专业构件。',count:1});
  const errors=diagnostics.filter(d=>d.severity==='error');
  return {format:'tensorarchitect-sketchup-intake-report',version:1,status:errors.length?'requires-correction':'reference-ready',executed:true,skpParsedInBrowser:false,engineeringApproved:false,source:structuredClone(model.source),counts:{objects:model.objects.length,vertices:mesh.vertices.length,triangles:mesh.faces.length,mirroredObjects:mesh.objects.filter(o=>o.mirrored).length,texturedFaces:model.objects.filter(o=>o.frontMaterial?.texture||o.backMaterial?.texture).length},bounds:mesh.bounds,surfaceAreaM2:mesh.objects.reduce((sum,o)=>sum+o.surfaceAreaM2,0),surfaceAreaScope:'逐面三角形面积相加；重叠未扣除，不等于建筑面积、材料用量或外表面积。',objects:mesh.objects.map(o=>({id:o.id,name:o.name,tag:o.tag,sourceFaceId:o.sourceFaceId,instancePath:o.instancePath,bounds:o.bounds,surfaceAreaM2:o.surfaceAreaM2,mirrored:o.mirrored})),diagnostics,requiredReviews:['核对原 SKP 与当前交换文件版本、单位、整体尺寸和轴向。','核对被隐藏对象、剖切显示、贴图及未导出实体的影响。','确认楼层、构件类别、材料性能与设计意图后再建立专业分析模型。']};
}
export function exportSketchUpOBJ(input){const model=normalizeSketchUpExchange(input),mesh=meshFromNormalized(model),lines=['# TensorArchitect SketchUp reference mesh','# Units: metres; right-handed world Z up. No BIM semantics or engineering approval.','# '+model.name];
  for(const p of mesh.vertices)lines.push('v '+p.join(' '));for(const o of mesh.objects){lines.push('o '+o.id,'# '+o.name,'# display_rgba '+o.color.join(' '));for(let i=o.firstIndex;i<o.firstIndex+o.indexCount;i+=3)lines.push('f '+mesh.indices.slice(i,i+3).map(v=>v+1).join(' '));}return lines.join('\n')+'\n';
}
const xml=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export function exportSketchUpSVG(input,{view='isometric'}={}){if(!['isometric','plan'].includes(view))throw new TypeError('参考视图只支持 isometric 或 plan');const model=normalizeSketchUpExchange(input);if(model.objects.reduce((sum,o)=>sum+o.indices.length/3,0)>50000)throw new RangeError('SVG 参考预览最多 50000 个三角形；模型仍可作为网格读取或导出 OBJ，请拆分预览工作集。');const mesh=meshFromNormalized(model),project=p=>view==='plan'?[p[0],-p[1]]:[(p[0]-p[1])*Math.sqrt(3)/2,(p[0]+p[1])*.5-p[2]],projected=mesh.vertices.map(project),min=[Infinity,Infinity],max=[-Infinity,-Infinity];for(const p of projected)for(let i=0;i<2;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}const width=Math.max(max[0]-min[0],.001),height=Math.max(max[1]-min[1],.001),scale=Math.min(920/width,620/height),point=p=>[(p[0]-min[0])*scale+30,(p[1]-min[1])*scale+60];
  // Painter ordering is a preview approximation; this is not a hidden-line CAD drawing.
  const order=mesh.faces.map((f,i)=>({f,i,depth:f.indices.reduce((v,j)=>v+(view==='plan'?mesh.vertices[j][2]:mesh.vertices[j][0]+mesh.vertices[j][1]+mesh.vertices[j][2]),0)/3})).sort((a,b)=>a.depth-b.depth||a.i-b.i);
  const shapes=order.map(({f})=>`<polygon points="${f.indices.map(i=>point(projected[i]).map(v=>v.toFixed(3)).join(',')).join(' ')}" fill="${f.color}" stroke="#314c41" stroke-width="0.35"><title>${xml(f.objectId)}</title></polygon>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${(width*scale+60).toFixed(3)} ${(height*scale+105).toFixed(3)}" role="img" aria-label="${xml(model.name)}"><rect width="100%" height="100%" fill="#f5f8f6"/><text x="24" y="27" fill="#183b2e" font-size="17">${xml(model.name)} · ${view==='plan'?'参考俯视':'参考轴测'}</text>${shapes.join('')}<text x="24" y="${(height*scale+87).toFixed(3)}" fill="#475c52" font-size="12">米制参考网格；预览未执行 CAD 消隐或专业设计。</text></svg>`;
}
