/** Bounded, local openBIM exchange. IFC geometry remains in building-io.js. */
import { normalizeBuildingProject } from './building-project.js';
import { exportBuildingIFC, reconstructLegacyBuildingIFCForValidation, buildingIFCRegistry as nativeBuildingIFCRegistry, buildingIFCGuid } from './building-io.js';
import {federationObjectRefs} from './bim-federation-schema.js';
import { applyBimCommands, bimQuantities, exportBimQuantitiesCSV, exportBimScheduleCSV, exportBimOBJ } from './bim-model.js';
import { deriveStairGeometry } from './building-stairs.js';
import { createBimDrawingSet } from './bim-drawings.js';

/** Exchange registry includes source GUIDs without claiming native IFC contains external models. */
export function buildingIFCRegistry(input){const p=normalizeBuildingProject(input);return [...nativeBuildingIFCRegistry(p),...federationObjectRefs(p).map(r=>({objectId:r.id,ifcGuid:r.ifcGuid,ifcClass:r.ifcClass,kind:'external-reference',modelId:r.modelId}))];}
export const BIM_EXCHANGE_MAX_BYTES = 32 * 1024 * 1024;
export const BCF_SCHEMA_SOURCE = 'https://github.com/buildingSMART/BCF-XML/tree/92fdcf4bfaa8f0576e7562730f341fc7781e2065/Schemas';
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', {fatal:true});
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IFC_GUID = /^[0-3][0-9A-Za-z_$]{21}$/;
const PREFIX = '<?xml version="1.0" encoding="UTF-8"?>\n';
const CRC_TABLE = Array.from({length:256}, (_, i) => {let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=CRC_TABLE[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function safePath(name){return typeof name==='string'&&name.length<=240&&!name.includes('\\')&&!name.includes('\0')&&!name.startsWith('/')&&name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(p));}
function bytesOf(value){if(typeof value==='string')return encoder.encode(value);if(value instanceof Uint8Array)return value;if(value instanceof ArrayBuffer)return new Uint8Array(value);throw new TypeError('交换文件必须是文本或二进制字节。');}
function header(size){const bytes=new Uint8Array(size);return {bytes,view:new DataView(bytes.buffer)};}

/** ZIP STORE deliberately needs no CDN, package loader or network at runtime. */
export function createBCFArchive(files){return createStoredArchive(files,BIM_EXCHANGE_MAX_BYTES,2048,'BCF');}
/** Large design deliveries keep a separate bound; BCF parsing remains limited to 32 MiB. */
export function createDesignArchive(files){return createStoredArchive(files,128*1024*1024,8192,'设计成果');}
function createStoredArchive(files,maxBytes,maxFiles,label){
  if(!Array.isArray(files)||files.length>maxFiles)throw new RangeError(label+' 文件数量超过上限。');
  const local=[],central=[],names=new Set();let offset=0,total=0;
  for(const file of files){
    if(!safePath(file.name)||names.has(file.name))throw new RangeError('BCF 文件路径无效或重复。');names.add(file.name);
    const name=encoder.encode(file.name),body=bytesOf(file.content),crc=crc32(body);total+=body.length;
    if(total>maxBytes)throw new RangeError(label+' 内容超过 '+(maxBytes/1024/1024)+' MiB 上限。');
    const a=header(30+name.length),v=a.view;
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,body.length,true);v.setUint32(22,body.length,true);v.setUint16(26,name.length,true);a.bytes.set(name,30);local.push(a.bytes,body);
    const b=header(46+name.length),w=b.view;
    w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(14,33,true);w.setUint32(16,crc,true);w.setUint32(20,body.length,true);w.setUint32(24,body.length,true);w.setUint16(28,name.length,true);w.setUint32(42,offset,true);b.bytes.set(name,46);central.push(b.bytes);offset+=a.bytes.length+body.length;
  }
  const size=central.reduce((s,b)=>s+b.length,0),end=header(22);end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,files.length,true);end.view.setUint16(10,files.length,true);end.view.setUint32(12,size,true);end.view.setUint32(16,offset,true);
  if(offset+size+22>maxBytes)throw new RangeError(label+' ZIP 超过 '+(maxBytes/1024/1024)+' MiB 上限。');
  const result=new Uint8Array(offset+size+22);let cursor=0;for(const b of [...local,...central,end.bytes]){result.set(b,cursor);cursor+=b.length;}return result;
}

async function inflateBounded(data,expected){
  if(typeof DecompressionStream!=='function')throw new Error('当前浏览器不能解压 DEFLATE BCF；请使用未压缩 BCF ZIP 或更新浏览器。');
  const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>expected||size>BIM_EXCHANGE_MAX_BYTES)throw new RangeError('BCF 解压大小超过声明或上限。');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>{});throw error;}
  if(size!==expected)throw new RangeError('BCF 解压后的大小与目录不一致。');const out=new Uint8Array(size);let at=0;for(const b of chunks){out.set(b,at);at+=b.length;}return out;
}

/** Read both STORE and DEFLATE, checking CRC and paths before exposing XML. */
export async function readBCFArchive(input){
  const bytes=bytesOf(input);if(bytes.length>BIM_EXCHANGE_MAX_BYTES||bytes.length<22)throw new RangeError('BCF ZIP 大小无效。');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=n=>v.getUint16(n,true),u32=n=>v.getUint32(n,true);
  let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){end=i;break;}
  if(end<0)throw new RangeError('BCF ZIP 结束目录缺失。');
  const count=u16(end+10),size=u32(end+12),start=u32(end+16);
  if(u16(end+4)||u16(end+6)||u16(end+8)!==count||count>2048||count===65535||start+size!==end)throw new RangeError('BCF 不支持分卷、ZIP64 或损坏的 ZIP 目录。');
  const entries=[],names=new Set(),ranges=[];let at=start,total=0;
  for(let i=0;i<count;i++){
    if(at+46>end||u32(at)!==0x02014b50)throw new RangeError('BCF ZIP 中央目录损坏。');
    const flags=u16(at+8),method=u16(at+10),crc=u32(at+16),compressed=u32(at+20),uncompressed=u32(at+24),nl=u16(at+28),el=u16(at+30),cl=u16(at+32),local=u32(at+42),external=u32(at+38);
    if(at+46+nl+el+cl>end||flags&1||flags&0x2040||![0,8].includes(method)||u16(at+34)||((external>>>16)&0xf000)===0xa000)throw new RangeError('BCF ZIP 加密、符号链接或压缩方式不受支持。');
    const name=decoder.decode(bytes.subarray(at+46,at+46+nl));at+=46+nl+el+cl;
    if(names.has(name))throw new RangeError('BCF ZIP 含重复文件。');names.add(name);
    if(name.endsWith('/')&&safePath(name.slice(0,-1))&&uncompressed===0)continue;
    if(!safePath(name))throw new RangeError('BCF ZIP 含路径逃逸。');total+=uncompressed;
    if(total>BIM_EXCHANGE_MAX_BYTES||compressed>BIM_EXCHANGE_MAX_BYTES)throw new RangeError('BCF 解压后超过 32 MiB 上限。');
    if(local+30>start||u32(local)!==0x04034b50||u16(local+6)!==flags||u16(local+8)!==method)throw new RangeError('BCF ZIP 本地文件头不一致。');
    const localName=u16(local+26),localExtra=u16(local+28),body=local+30+localName+localExtra;
    if(body+compressed>start||decoder.decode(bytes.subarray(local+30,local+30+localName))!==name)throw new RangeError('BCF ZIP 本地路径或文件范围不一致。');
    if(!(flags&8)&&(u32(local+14)!==crc||u32(local+18)!==compressed||u32(local+22)!==uncompressed))throw new RangeError('BCF ZIP 本地校验信息不一致。');
    if(ranges.some(([lo,hi])=>local<hi&&body+compressed>lo))throw new RangeError('BCF ZIP 文件区域重叠。');ranges.push([local,body+compressed]);entries.push({name,method,crc,uncompressed,data:bytes.subarray(body,body+compressed)});
  }
  if(at!==end)throw new RangeError('BCF ZIP 目录长度不一致。');
  const files=new Map();for(const e of entries){const data=e.method===0?e.data.slice():await inflateBounded(e.data,e.uncompressed);if(data.length!==e.uncompressed||crc32(data)!==e.crc)throw new RangeError('BCF ZIP 文件 CRC 或长度校验失败。');files.set(e.name,data);}return files;
}

function decodeXML(value){
  if(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.test(value))throw new TypeError('XML 实体无效。');
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,(_,key)=>{const known={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(key[0]!=='#')return known[key];const n=key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1));if(!Number.isInteger(n)||n>0x10ffff||n<32&&![9,10,13].includes(n)||n>=0xd800&&n<=0xdfff||n===0xfffe||n===0xffff)throw new TypeError('XML 字符无效。');return String.fromCodePoint(n);});
}

/** Small non-expanding XML tree parser, also usable in Node without a DOM. */
function parseXML(input){
  const text=typeof input==='string'?input:decoder.decode(input);
  if(encoder.encode(text).length>4*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(text)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))throw new TypeError('BCF XML 包含不支持的声明或超过上限。');
  const document={name:'#document',attrs:{},children:[],text:''},stack=[document];let cursor=0,count=0;
  const tokens=/<\?xml\s[^?]*\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[A-Za-z_][^<>]*>/g;
  for(const match of text.matchAll(tokens)){
    const between=text.slice(cursor,match.index);if(between.includes('<'))throw new TypeError('BCF XML 标记损坏。');stack.at(-1).text+=decodeXML(between);cursor=match.index+match[0].length;const token=match[0];
    if(token.startsWith('<?')){if(match.index!==0&&text.slice(0,match.index).trim())throw new TypeError('BCF XML 声明位置无效。');continue;}
    if(token.startsWith('<!--'))continue;if(token.startsWith('<![CDATA[')){stack.at(-1).text+=token.slice(9,-3);continue;}
    if(token.startsWith('</')){const name=token.slice(2,-1).trim();if(stack.length===1||stack.at(-1).name!==name)throw new TypeError('BCF XML 标签不匹配。');stack.pop();continue;}
    const self=/\/\s*>$/.test(token),inside=token.slice(1,self?token.lastIndexOf('/'):-1).trim(),nm=inside.match(/^[A-Za-z_][\w:.-]*/);if(!nm)throw new TypeError('BCF XML 元素名称无效。');
    const node={name:nm[0],attrs:Object.create(null),children:[],text:''};let rest=inside.slice(nm[0].length);
    while(rest.trim()){const a=rest.match(/^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/);if(!a||Object.hasOwn(node.attrs,a[1]))throw new TypeError('BCF XML 属性无效。');node.attrs[a[1]]=decodeXML(a[2]??a[3]);rest=rest.slice(a[0].length);}
    stack.at(-1).children.push(node);if(++count>100000||stack.length>64)throw new RangeError('BCF XML 结构超过上限。');if(!self)stack.push(node);
  }
  const tail=text.slice(cursor);if(tail.includes('<'))throw new TypeError('BCF XML 尾部损坏。');stack.at(-1).text+=decodeXML(tail);
  if(stack.length!==1||document.children.length!==1||document.text.trim())throw new TypeError('BCF XML 根元素无效。');return document.children[0];
}
const children=(node,name)=>node?.children.filter(c=>c.name===name)??[];
function child(node,name,required=false){const list=children(node,name);if(list.length>1||required&&list.length!==1)throw new TypeError('BCF XML 缺少或重复 '+name);return list[0];}
const value=(node,name,fallback='')=>child(node,name)?.text??fallback;
function isoDate(value,label){if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw new TypeError(label+' 时间无效。');return new Date(value).toISOString();}
function uuidFor(key){const a='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';let v=0n;for(const c of buildingIFCGuid('bcf',key))v=(v<<6n)|BigInt(a.indexOf(c));let h=v.toString(16).padStart(32,'0');h=h.slice(0,12)+'5'+h.slice(13,16)+'8'+h.slice(17);return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);}
function uuid(value,key){if(value!==undefined&&value!==''&&!UUID.test(value))throw new TypeError('BCF UUID 格式无效。');return value?value.toLowerCase():uuidFor(key);}
function exchangeUUID(id,key){return UUID.test(id)?id.toLowerCase():typeof id==='string'&&id.startsWith('bcf-')&&UUID.test(id.slice(4))?id.slice(4).toLowerCase():uuidFor(key);}
function vector(value,label){if(!Array.isArray(value)||value.length!==3||value.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))throw new TypeError(label+' 必须是有限三维向量。');return value;}
function normalizeVector(v,label){const length=Math.hypot(...vector(v,label));if(length<1e-9)throw new TypeError(label+' 不得为零向量。');return v.map(n=>n/length);}
function cameraData(camera,project){
  const b=project.buildings[0],top=Math.max(1,...project.levels.map(l=>l.elevation+l.height)),span=Math.max(b?.width??10,b?.depth??10,top),center=[(b?.x??0)+(b?.width??10)/2,(b?.y??0)+(b?.depth??10)/2,top/2];
  const c=camera??{position:[center[0]+span,center[1]-span,center[2]+span],direction:[-1,1,-1],up:[-1,1,2],scale:span*2};
  const position=vector(c.eye??c.position??c.viewpoint,'BCF 相机位置'),direction=normalizeVector(c.direction,'BCF 相机方向'),up=normalizeVector(c.up,'BCF 相机上方向');
  if(Math.abs(direction.reduce((s,n,i)=>s+n*up[i],0))>1e-5)throw new TypeError('BCF 相机方向与上方向必须垂直。');
  const scale=c.scale??c.viewToWorldScale??span*2;if(!Number.isFinite(scale)||scale<=0||scale>1e8)throw new TypeError('BCF 视图比例无效。');return {position,direction,up,scale};
}
const xyz=(name,values)=>'<'+name+'>'+values.map((n,i)=>'<'+['X','Y','Z'][i]+'>'+Number(n.toFixed(9))+'</'+['X','Y','Z'][i]+'>').join('')+'</'+name+'>';

/** A real BCF 2.1 package, with model GUID references and restorable camera. */
export function exportBIMBCF(input,{author='not-specified',createdAt=new Date().toISOString(),issues}={}){
  const project=normalizeBuildingProject(input),date=isoDate(createdAt,'BCF 导出'),registry=new Map(buildingIFCRegistry(project).map(r=>[r.objectId,r])),topics=issues??project.bim?.issues??project.issues??[],files=[];
  if(typeof author!=='string'||!author.trim()||author.length>200)throw new TypeError('BCF 作者无效。');
  files.push({name:'bcf.version',content:PREFIX+'<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>\n'});
  files.push({name:'project.bcfp',content:PREFIX+'<ProjectExtension><Project ProjectId="'+xml(project.id)+'"><Name>'+xml(project.name)+'</Name></Project><ExtensionSchema/></ProjectExtension>\n'});
  const used=new Set();
  for(const issue of topics){
    const topicId=exchangeUUID(issue.id,project.id+':issue:'+issue.id),viewId=uuid(undefined,project.id+':issue-view:'+issue.id),created=isoDate(issue.createdAt??date,'议题创建'),modified=isoDate(issue.modifiedAt??created,'议题修改');
    if(used.has(topicId))throw new RangeError('BCF 议题 ID 重复。');used.add(topicId);
    const ids=issue.elementIds??issue.objectIds??[],selected=ids.map(id=>{const r=registry.get(id);if(!r)throw new RangeError('BCF 议题引用不存在的模型对象：'+id);if(!IFC_GUID.test(r.ifcGuid??''))throw new RangeError('BCF 构件缺少有效源 GUID：'+id);return r;});
    const camera=cameraData(issue.viewpoint,project),selection=selected.length?'<Selection>'+selected.map(r=>'<Component IfcGuid="'+r.ifcGuid+'"><OriginatingSystem>TensorArchitect</OriginatingSystem><AuthoringToolId>'+xml(r.objectId)+'</AuthoringToolId></Component>').join('')+'</Selection>':'';
    const spacesVisible=selected.some(record=>record.ifcClass?.toUpperCase()==='IFCSPACE');
    const visual=PREFIX+'<VisualizationInfo Guid="'+viewId+'"><Components><ViewSetupHints SpacesVisible="'+spacesVisible+'" SpaceBoundariesVisible="false" OpeningsVisible="false"/>'+selection+'<Visibility DefaultVisibility="true"/></Components><OrthogonalCamera>'+xyz('CameraViewPoint',camera.position)+xyz('CameraDirection',camera.direction)+xyz('CameraUpVector',camera.up)+'<ViewToWorldScale>'+camera.scale+'</ViewToWorldScale></OrthogonalCamera></VisualizationInfo>\n';
    const comments=issue.comments??(issue.note?[{id:'note',author,text:issue.note,createdAt:created}]:[]);
    let headers=selected.some(r=>r.kind!=='external-reference')||!selected.length?'<File IfcProject="'+buildingIFCGuid(project.id,'project')+'" isExternal="true"><Filename>model.ifc</Filename><Date>'+date+'</Date></File>':'';
    for(const modelId of new Set(selected.filter(r=>r.kind==='external-reference').map(r=>r.modelId))){const m=project.bim.federation.models.find(m=>m.id===modelId),projectGuid=m.hierarchy.find(h=>h.ifcClass==='IFCPROJECT')?.guid;headers+='<File'+(projectGuid?' IfcProject="'+projectGuid+'"':'')+' isExternal="true"><Filename>'+xml(m.sourceName)+'</Filename><Date>'+date+'</Date></File>';}
    let markup=PREFIX+'<Markup><Header>'+headers+'</Header><Topic Guid="'+topicId+'" TopicType="'+xml(issue.discipline??'coordination')+'" TopicStatus="'+xml(issue.status??'open')+'"><Title>'+xml(issue.title)+'</Title><Priority>'+xml(issue.priority??'normal')+'</Priority><Labels>'+xml('TensorArchitectId:'+issue.id)+'</Labels><CreationDate>'+created+'</CreationDate><CreationAuthor>'+xml(author)+'</CreationAuthor><ModifiedDate>'+modified+'</ModifiedDate><ModifiedAuthor>'+xml(author)+'</ModifiedAuthor>'+(issue.assignedTo?'<AssignedTo>'+xml(issue.assignedTo)+'</AssignedTo>':'')+'<Description>'+xml(issue.description??issue.note??'')+'</Description></Topic>';
    for(const comment of comments){if(!comment.text?.trim())throw new TypeError('BCF 评论文本不能为空。');markup+='<Comment Guid="'+exchangeUUID(comment.id,project.id+':issue:'+issue.id+':comment:'+comment.id)+'"><Date>'+isoDate(comment.createdAt??created,'评论')+'</Date><Author>'+xml(comment.author?.trim()||'not-specified')+'</Author><Comment>'+xml(comment.text)+'</Comment><Viewpoint Guid="'+viewId+'"/></Comment>';}
    markup+='<Viewpoints Guid="'+viewId+'"><Viewpoint>viewpoint.bcfv</Viewpoint><Index>0</Index></Viewpoints></Markup>\n';
    files.push({name:topicId+'/markup.bcf',content:markup},{name:topicId+'/viewpoint.bcfv',content:visual});
  }
  return createBCFArchive(files);
}

/** Import BCF topics without silently guessing unknown model references. */
export async function importBIMBCF(input,projectInput){
  const project=normalizeBuildingProject(projectInput),files=await readBCFArchive(input),registry=new Map(),diagnostics=[],issues=[],topicIds=new Set();
  for(const r of buildingIFCRegistry(project)){if(!r.ifcGuid)continue;if(!registry.has(r.ifcGuid))registry.set(r.ifcGuid,[]);registry.get(r.ifcGuid).push(r);}
  const read=name=>{if(!files.has(name))throw new TypeError('BCF 缺少 '+name);return parseXML(files.get(name));};
  const version=read('bcf.version');if(version.name!=='Version'||version.attrs.VersionId!=='2.1')throw new TypeError('仅支持 BCF 2.1 交换；未导入其他版本。');
  if(files.has('project.bcfp')){const ext=read('project.bcfp'),origin=child(ext,'Project')?.attrs.ProjectId;if(origin&&origin!==project.id)diagnostics.push({code:'different-project',message:'BCF 项目 ID 与当前项目不同；仅按实际 IFC GUID 关联。',projectId:origin});}
  const names=[...files.keys()].filter(n=>n.endsWith('/markup.bcf')).sort();if(names.length>500)throw new RangeError('BCF 议题数超过 500。');
  const existingTopics=new Map();
  for(const issue of project.bim?.issues??[]){
    const guid=exchangeUUID(issue.id,project.id+':issue:'+issue.id);
    if(existingTopics.has(guid))throw new TypeError('本机存在同一 BCF 议题 GUID 的多条记录：'+guid);
    existingTopics.set(guid,issue.id);
  }
  for(const name of names){
    const folder=name.slice(0,-11),markup=read(name),topic=child(markup,'Topic',true),topicId=topic.attrs.Guid;
    if(markup.name!=='Markup'||!UUID.test(folder)||!UUID.test(topicId??'')||folder.toLowerCase()!==topicId.toLowerCase()||topicIds.has(topicId.toLowerCase()))throw new TypeError('BCF 议题标识或目录无效。');topicIds.add(topicId.toLowerCase());
    const nativeId=children(topic,'Labels').map(n=>n.text).find(s=>s.startsWith('TensorArchitectId:'))?.slice(18),id=existingTopics.get(topicId.toLowerCase())??(nativeId&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(nativeId)&&exchangeUUID(nativeId,project.id+':issue:'+nativeId)===topicId.toLowerCase()?nativeId:'bcf-'+topicId.toLowerCase());
    const selected=new Set(),unknown=new Set(),viewRefs=new Set();let viewpoint=null;
    for(const item of children(markup,'Viewpoints')){
      const filename=value(item,'Viewpoint'),viewId=item.attrs.Guid;
      if(!UUID.test(viewId??'')||viewRefs.has(viewId)||!safePath(filename)||filename.includes('/'))throw new TypeError('BCF 视点引用无效。');viewRefs.add(viewId);
      const visual=read(folder+'/'+filename);if(visual.name!=='VisualizationInfo'||visual.attrs.Guid!==viewId)throw new TypeError('BCF 视点 GUID 不匹配。');
      for(const component of children(child(child(visual,'Components'),'Selection'),'Component')){
        const key=component.attrs.IfcGuid;if(!IFC_GUID.test(key??''))throw new TypeError('BCF 构件 GUID 无效。');const matches=registry.get(key)??[],toolId=value(component,'AuthoringToolId'),r=matches.length===1?matches[0]:matches.find(r=>r.objectId===toolId);if(r)selected.add(r.objectId);else{unknown.add(key);if(matches.length>1)diagnostics.push({code:'ambiguous-ifc-guid',issueId:id,ifcGuid:key,message:'同一 GUID 出现在多个参考模型中，缺少可消歧的对象 ID；未任意绑定。'});}
      }
      const orth=child(visual,'OrthogonalCamera'),persp=child(visual,'PerspectiveCamera');if(Boolean(orth)===Boolean(persp))throw new TypeError('BCF 需要且只能有一个相机。');
      const c=orth??persp,vec=tag=>{const t=child(c,tag,true);return ['X','Y','Z'].map(a=>Number(value(t,a,'NaN')));},cam={eye:vec('CameraViewPoint'),direction:vec('CameraDirection'),up:vec('CameraUpVector'),scale:orth?Number(value(c,'ViewToWorldScale')):cameraData(null,project).scale};
      const checked=cameraData(cam,project);if(!viewpoint)viewpoint={eye:checked.position,direction:checked.direction,up:checked.up,scale:checked.scale};
      if(persp)diagnostics.push({code:'perspective-to-orthographic',issueId:id,message:'原透视视点已保留位置和方向，比例按当前项目估计；未声称精确保留视场。'});
      if(children(visual,'ClippingPlanes').length||children(visual,'Lines').length||children(visual,'Bitmap').length||child(child(visual,'Components'),'Coloring'))diagnostics.push({code:'viewpoint-features-unsupported',issueId:id,message:'视点包含未应用的裁切、标线、位图或着色；已保留选中构件与相机。'});
      if(value(item,'Snapshot'))diagnostics.push({code:'snapshot-not-persisted',issueId:id,message:'截图不写入项目；相机和构件引用已恢复。'});
    }
    if(unknown.size)diagnostics.push({code:'unresolved-ifc-guids',issueId:id,ifcGuids:[...unknown],message:'以下 IFC 构件在当前模型中不存在，未按名称猜测绑定。'});
    const comments=[],commentIds=new Set();
    for(const c of children(markup,'Comment')){
      const guid=c.attrs.Guid?.toLowerCase();if(!UUID.test(guid??'')||commentIds.has(guid))throw new TypeError('BCF 评论标识无效。');commentIds.add(guid);
      const view=child(c,'Viewpoint')?.attrs.Guid;if(view&&!viewRefs.has(view))throw new TypeError('BCF 评论指向不存在的视点。');
      const author=value(c,'Author'),text=value(c,'Comment');if(!author.trim()||!text.trim())throw new TypeError('BCF 评论作者或文本为空。');const original=project.bim?.issues.find(v=>v.id===id)?.comments.find(v=>exchangeUUID(v.id,project.id+':issue:'+id+':comment:'+v.id)===guid.toLowerCase());comments.push({id:original?.id??'bcf-'+guid.toLowerCase(),author:original?.author===''&&author==='not-specified'?'':author,text,createdAt:isoDate(value(c,'Date'),'评论')});
    }
    let status=topic.attrs.TopicStatus??'open',priority=value(topic,'Priority','normal');
    if(!['open','in-progress','resolved','accepted'].includes(status)){diagnostics.push({code:'mapped-status',issueId:id,original:status,message:'外部议题状态映射为 open。'});status='open';}
    if(!['low','normal','high','critical'].includes(priority)){diagnostics.push({code:'mapped-priority',issueId:id,original:priority,message:'外部优先级映射为 normal。'});priority='normal';}
    const title=value(topic,'Title');if(!title.trim()||!value(topic,'CreationAuthor').trim())throw new TypeError('BCF 标题或创建者缺失。');
    const createdAt=isoDate(value(topic,'CreationDate'),'议题创建');issues.push({id,title,status,priority,discipline:topic.attrs.TopicType??'coordination',assignedTo:value(topic,'AssignedTo'),description:value(topic,'Description'),elementIds:[...selected],createdAt,modifiedAt:isoDate(value(topic,'ModifiedDate',createdAt),'议题修改'),comments,viewpoint});
    if(children(markup,'Viewpoints').length>1)diagnostics.push({code:'additional-viewpoints',issueId:id,message:'多个视点的构件选中集已合并，相机采用第一个；其余相机未写入当前单视点模型。'});
  }
  return {issues,diagnostics};
}

const topicFields=['title','status','priority','discipline','assignedTo','description'];

function changedTopicFields(current, incoming, project) {
  const changed=topicFields.filter(field=>current[field]!==incoming[field]);
  const existingIds=new Set(current.elementIds);
  if(existingIds.size!==incoming.elementIds.length || incoming.elementIds.some(id=>!existingIds.has(id)))changed.push('elementIds');
  // BCF writes vectors to nine decimals, then normalizes direction and up on read.
  if(incoming.viewpoint){
    const a=cameraData(current.viewpoint,project),b=cameraData(incoming.viewpoint,project);
    if(a.scale!==b.scale || ['position','direction','up'].some(k=>a[k].some((v,i)=>Math.abs(v-b[k][i])>2e-9)))changed.push('viewpoint');
  }else if(current.viewpoint)changed.push('viewpoint');
  return changed;
}

/** Plan atomic receiving commands for this project revision, retaining independent comments by UUID. */
export async function prepareBIMBCFImport(bytes, project) {
  const {issues,diagnostics}=await importBIMBCF(bytes,project);
  const existing=new Map((project.bim?.issues??[]).map(issue=>[issue.id,issue]));
  const unresolved=new Set(diagnostics.filter(d=>d.code==='unresolved-ifc-guids').map(d=>d.issueId));
  const commands=[],outcomes=[];
  for(const issue of issues){
    const current=existing.get(issue.id);
    const outcome={issueId:issue.id,topicGuid:exchangeUUID(issue.id,project.id+':issue:'+issue.id),incomingModifiedAt:issue.modifiedAt,priorModifiedAt:current?.modifiedAt??null,
      topicAction:'unchanged',selectedObjectCount:issue.elementIds.length,addedCommentIds:[],changedFields:[]};
    outcomes.push(outcome);
    if(!current){
      outcome.topicAction='added';outcome.addedCommentIds=issue.comments.map(c=>c.id);
      commands.push({op:'add',collection:'issues',value:issue});
      continue;
    }
    const note=(code,message,detail={})=>diagnostics.push({code,issueId:issue.id,message:issue.title+'：'+message,...detail});
    const changes={}, order=Date.parse(issue.modifiedAt)-Date.parse(current.modifiedAt);
    if(order<0){outcome.topicAction='older-retained';note('stale-topic','收到较早的议题版本，已保留当前状态、视点与构件。');}
    else if(unresolved.has(issue.id)){outcome.topicAction='incomplete-retained';note('topic-references-incomplete','部分构件引用未定位，已保留当前议题字段。');}
    else {
      const fields=changedTopicFields(current,issue,project);
      if(order===0 && fields.length){outcome.topicAction='conflict-retained';note('concurrent-topic','修改时间相同但内容不同，已保留本机议题，需核对来件。',{fields});}
      if(order>0){
        outcome.topicAction='updated';outcome.changedFields=fields;
        for(const field of fields)changes[field]=issue[field];
        changes.modifiedAt=issue.modifiedAt;
      }
    }
    const comments=new Map(current.comments.map(c=>[c.id,c]));
    for(const comment of issue.comments){
      const old=comments.get(comment.id);
      if(!old){comments.set(comment.id,comment);outcome.addedCommentIds.push(comment.id);}
      else if(old.text!==comment.text || old.author!==comment.author || Date.parse(old.createdAt)!==Date.parse(comment.createdAt))
        note('conflicting-comment','同一评论 GUID 的内容有差异，已保留原记录，需核对来件。',{commentId:comment.id});
    }
    if(comments.size!==current.comments.length)changes.comments=[...comments.values()];
    if(Object.keys(changes).length)commands.push({op:'update',collection:'issues',id:issue.id,changes});
  }
  // The editor accepts 300 commands at a time. Validate every batch on temporary snapshots
  // before the caller publishes any change, including for a full 500-topic BCF file.
  let nextProject=project;
  for(let offset=0;offset<commands.length;offset+=300){
    nextProject=applyBimCommands(nextProject,commands.slice(offset,offset+300));
  }
  return {project:nextProject,commands,diagnostics,outcomes,topicCount:issues.length};
}


export function exportBIMIFC(input,options={}){
  const project=normalizeBuildingProject(input);if(!project.bim)throw new TypeError('请先升级为 BIM 项目再使用完整 BIM 交换。');
  const text=exportBuildingIFC(project,options);if(encoder.encode(text).length>BIM_EXCHANGE_MAX_BYTES)throw new RangeError('IFC 超过 32 MiB 受控导入上限；未生成无法回读的文件。');return text;
}

function stepString(text){
  if(text.includes('\\')){
    const hex=text.slice(4,-4);
    if(text.length<8||!text.startsWith('\\X2\\')||!text.endsWith('\\X0\\')||hex.length%4!==0||/[^0-9A-Fa-f]/.test(hex))throw new TypeError('不支持此 IFC STEP 字符编码；只接受本平台 UTF-16 X2 导出。');
    // Keep raw UTF-16 units (BOM, lone surrogates, and split pairs included).
    // Avoid retaining one concatenation node per character in large properties.
    const chunks=[],units=new Uint16Array(Math.min(4096,hex.length/4));
    for(let offset=0;offset<hex.length;){
      const size=Math.min(units.length,(hex.length-offset)/4);
      for(let i=0;i<size;i++,offset+=4)units[i]=parseInt(hex.slice(offset,offset+4),16);
      chunks.push(String.fromCharCode(...units.subarray(0,size)));
    }
    return chunks.join('');
  }
  return text;
}

/** Parse values and entity references, never eval STEP or embedded JavaScript. */
function parseNativeSTEP(text){
  if(typeof text!=='string'||encoder.encode(text).length>BIM_EXCHANGE_MAX_BYTES)throw new TypeError('IFC 必须是最多 32 MiB 的文本。');
  if(!/^\s*ISO-10303-21;/i.test(text)||!text.includes("FILE_SCHEMA(('IFC4'))"))throw new TypeError('受控导入仅支持本平台 IFC4 STEP 文件。');
  const start=text.indexOf('\nDATA;'),end=text.lastIndexOf('\nENDSEC;');if(start<0||end<=start||!/^\s*END-ISO-10303-21;\s*$/.test(text.slice(end+8)))throw new TypeError('IFC DATA 区或结束标识无效。');
  const source=text.slice(start+6,end),entities=new Map();let at=0,values=0;
  function skip(){while(at<source.length){if(/\s/.test(source[at])){at++;continue;}if(source.startsWith('/*',at)){const stop=source.indexOf('*/',at+2);if(stop<0)throw new TypeError('IFC 注释未闭合。');at=stop+2;continue;}break;}}
  function expect(char){skip();if(source[at++]!==char)throw new TypeError('IFC STEP 语法错误，预期 '+char+'。');}
  function word(){skip();const m=source.slice(at).match(/^[A-Za-z_][A-Za-z0-9_]*/);if(!m)throw new TypeError('IFC 实体名无效。');at+=m[0].length;return m[0].toUpperCase();}
  function list(depth){expect('(');skip();const out=[];if(source[at]===')'){at++;return out;}for(;;){out.push(value(depth+1));skip();const c=source[at++];if(c===')')return out;if(c!==',')throw new TypeError('IFC 参数列表损坏。');}}
  function value(depth){
    if(depth>64||++values>1500000)throw new RangeError('IFC 实体嵌套或参数数量超过上限。');skip();const c=source[at];
    if(c==='$'||c==='*'){at++;return {token:c};}
    if(c==='(')return list(depth);
    if(c==='#'){at++;const m=source.slice(at).match(/^[1-9][0-9]*/);if(!m)throw new TypeError('IFC 引用无效。');at+=m[0].length;return {ref:Number(m[0])};}
    if(c==="'"){
      const begin=++at;
      let escaped=false;
      for(;;){
        const quote=source.indexOf("'",at);
        if(quote<0)throw new TypeError('IFC 字符串未闭合。');
        at=quote+1;
        if(source[at]==="'"){escaped=true;at++;continue;}
        const payload=source.slice(begin,quote);
        return stepString(escaped?payload.replace(/''/g,"'"):payload);
      }
    }
    if(c==='.'){
      const m=source.slice(at).match(/^\.[A-Za-z][A-Za-z0-9_]*\./);if(m){at+=m[0].length;return {enum:m[0].toUpperCase()};}
    }
    const number=source.slice(at).match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/);
    if(number){at+=number[0].length;const n=Number(number[0]);if(!Number.isFinite(n))throw new TypeError('IFC 数值非有限。');return Object.is(n,-0)?0:n;}
    const type=word();return {type,args:list(depth)};
  }
  for(;;){skip();if(at>=source.length)break;expect('#');const m=source.slice(at).match(/^[1-9][0-9]*/);if(!m)throw new TypeError('IFC 实体编号无效。');at+=m[0].length;const id=Number(m[0]);expect('=');const type=word(),args=list(0);expect(';');if(entities.has(id)||entities.size>=200000)throw new RangeError('IFC 实体编号重复或数量超过上限。');entities.set(id,{type,args});}
  function refs(value){if(Array.isArray(value)){for(const v of value)refs(v);}else if(value&&typeof value==='object'){if(Object.hasOwn(value,'ref')){if(!entities.has(value.ref))throw new TypeError('IFC 引用了缺失实体 #'+value.ref);}else if(value.args)refs(value.args);}}
  for(const e of entities.values())refs(e.args);return entities;
}

/** Native roundtrip is accepted only when every actual entity still matches. */
export function importBIMIFC(text){
  try{
    const entities=parseNativeSTEP(text),sets=[...entities.values()].filter(e=>e.type==='IFCPROPERTYSET'&&e.args[2]==='TA_InternalRoundtrip');
    if(sets.length!==1)throw new TypeError('不支持任意外部 IFC 可编辑导入：文件缺少唯一的本平台 v2 交换元数据。请保留原 IFC 使用专业查看器；未创建替代模型。');
    const properties=sets[0].args[4];if(!Array.isArray(properties))throw new TypeError('IFC 回读属性引用无效。');
    const source=properties.map(v=>entities.get(v.ref)).filter(e=>e?.type==='IFCPROPERTYSINGLEVALUE'&&e.args[0]==='CanonicalProject');
    if(source.length!==1||source[0].args[2]?.type!=='IFCTEXT'||typeof source[0].args[2].args[0]!=='string')throw new TypeError('IFC 缺少可验证的本平台项目来源。');
    const project=normalizeBuildingProject(JSON.parse(source[0].args[2].args[0]));if(project.schemaVersion!==2||!project.bim)throw new TypeError('IFC 来源不是 BIM schema2。');
    const policies=properties.map(v=>entities.get(v.ref)).filter(e=>e?.type==='IFCPROPERTYSINGLEVALUE'&&e.args[0]==='ReviewGeometryPolicy');
    if(policies.length>1||(policies.length===1&&(policies[0].args[2]?.type!=='IFCTEXT'||policies[0].args[2].args[0]!=='diagnostic-properties-v1')))throw new TypeError('IFC 待审几何量策略无效。');
    const precision=properties.map(v=>entities.get(v.ref)).filter(e=>e?.type==='IFCPROPERTYSINGLEVALUE'&&e.args[0]==='CartesianPointPrecisionPolicy');
    if(precision.length>1||(precision.length===1&&(precision[0].args[2]?.type!=='IFCTEXT'||precision[0].args[2].args[0]!=='decimal12-v1')))throw new TypeError('IFC 坐标精度策略无效。');
    const options={createdAt:'2000-01-01T00:00:00.000Z'};
    const expected=parseNativeSTEP(precision.length?exportBIMIFC(project,options):reconstructLegacyBuildingIFCForValidation(project,options,!policies.length));
    if(expected.size!==entities.size)throw new TypeError('IFC 实体数量与来源模型不一致；已拒绝仅依据内嵌 JSON 导入。');
    for(const [id,e] of expected){const actual=entities.get(id);if(!actual||JSON.stringify(actual)!==JSON.stringify(e))throw new TypeError('IFC 实体 #'+id+' ('+e.type+') 的实际几何、属性或关联与来源不一致；不支持此改写，未导入。');}
    const legacyReviewWarning=!policies.length&&[...entities.values()].some(e=>e.type==='IFCPROPERTYSINGLEVALUE'&&e.args[0]==='QuantityEligible'&&(e.args[2]?.type!=='IFCBOOLEAN'||e.args[2].args[0]?.enum!=='.T.'));
    return {project,diagnostics:[...(legacyReviewWarning?[{code:'legacy-review-quantities',message:'历史 IFC 可能包含待审诊断工程量；不得用于正式计量，请重新导出。'}]:[]),{code:'native-roundtrip-scope',message:'已逐实体核对本平台 IFC4 几何、材料、类型、属性和关联；第三方任意 IFC 或更改实体编号的重写文件不在本轮支持范围。'}],validation:{status:'passed',schema:'IFC4',scope:'native-v2-roundtrip',method:'parsed STEP entity graph compared with canonical source',entities:entities.size,geometryAndMetadata:'passed',independentOCC:'not-run-in-browser'}};
  }catch(error){return {project:null,diagnostics:[{code:'ifc-import-rejected',message:String(error?.message??error)}],validation:{status:'rejected',scope:'native-v2-roundtrip',independentOCC:'not-run-in-browser'}};}
}

/** General bounded ZIP container; same binary/CRC rules as BCF. */
export const exportBimArchive=createBCFArchive;
const jsonText=value=>JSON.stringify(value,null,2)+'\n';
async function sha256(content){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytesOf(content)))].map(v=>v.toString(16).padStart(2,'0')).join('');}

export async function createBimDelivery(input,{createdAt=new Date().toISOString(),author='not-specified'}={}){
  const project=normalizeBuildingProject(input);if(!project.bim)throw new TypeError('BIM 交付需要 schema2 项目。');
  const files=[
    {name:'project.tensorarchitect-building.json',content:jsonText(project)},
    {name:'model.ifc',content:exportBIMIFC(project,{createdAt})},
    {name:'issues.bcfzip',content:exportBIMBCF(project,{createdAt,author})},
    {name:'quantities.csv',content:exportBimQuantitiesCSV(project)},
    {name:'schedule.csv',content:exportBimScheduleCSV(project)},
    {name:'quantities.json',content:jsonText(bimQuantities(project))},
    {name:'ifc-guid-registry.json',content:jsonText(buildingIFCRegistry(project))},
    {name:'stair-geometry.json',content:jsonText(deriveStairGeometry(project))},
    {name:'model.obj',content:exportBimOBJ(project)},
    {name:'README.txt',content:'TensorArchitect BIM 协调交付\n\n'+project.name+'\n\n项目 JSON 保留可编辑模型、类型、材料、属性、机电系统、议题及视点。model.ifc 是实际 IFC4 实体：原生扫掠体、真实门窗/楼梯板洞、类型/材料/分类/Psets/QTO。issues.bcfzip 是真实 BCF 2.1 议题/构件 GUID/相机/评论包。作者 not-specified 表示未提供原始作者，不代表实名身份。\n\n受控 IFC 回读仅接受本平台 v2 导出，并逐实体检查实际 IFC 与项目数据一致。第三方任意 IFC、实体修改或重新编号会被明确拒绝；不会从内嵌 JSON 忽略实际实体。Python 独立验收命令：python scripts/validate-bim-files.py --ifc model.ifc --project project.tensorarchitect-building.json --bcf issues.bcfzip --output validation.json。此交付包未声称已在当前设备执行该验收。\n\n量以米/平方米/立方米计；area 是类别相关截面/面积，不能汇总作为法定建筑面积。墙交接体积未统一扣减。材料单价/密度/碳因子只有显式输入才计算；示例值是软件示例假设。结构承载、机电流量/压力/热工/电气性能和工程签审未执行。OBJ 圆截面为显示离散网格，IFC 保留解析圆和空心截面。\n\nmanifest.json 中每项 SHA-256 绑定实际交付字节，不是工程或专业软件接收认证。\n'},
  ];
  if(project.bim.federation?.models.length){
    files.push({name:'references/index.json',content:jsonText({format:'tensorarchitect-reference-index',schemaVersion:1,nativeIfcContainsReferences:false,originalSourceFilesIncluded:false,referenceGeometryAndMetadata:'project.tensorarchitect-building.json:bim.federation',models:project.bim.federation.models.map(m=>({id:m.id,sourceName:m.sourceName,sourceSHA256:m.sourceSHA256,sourceBytes:m.sourceBytes,ifcSchema:m.ifcSchema,transform:m.transform,units:m.units,elements:m.elements.length,meshedElements:m.elements.filter(e=>e.mesh).length,...(m.geometryGuids?{geometryGuids:m.geometryGuids,geometryOutsideSelection:m.elements.filter(e=>e.geometryStatus==='outside-selection').length}:{}),diagnostics:m.diagnostics}))})});
    files.find(f=>f.name==='README.txt').content+='\n外部 IFC 参考模型：project JSON 保存已解析的来源 GUID、属性与显示网格；references/index.json 记录原文件摘要和对位变换。model.ifc 与 model.obj 导出当前原生可编辑构件，不合并外部参考模型。原始外部 IFC 字节没有包含在此交付包内，需按源摘要另行提供。BCF 保留外部模型的原始 GUID 和文件名。\n';
  }
  files.push(...createBimDrawingSet(project).files);
  const manifest={kind:'tensorarchitect-bim-delivery',schemaVersion:1,createdAt:isoDate(createdAt,'交付'),projectId:project.id,revision:project.revision,engineeringApproved:false,professionalApplicationAcceptance:'not-run',independentValidation:'run-validator-separately',files:[]};
  for(const f of files)manifest.files.push({name:f.name,sizeBytes:bytesOf(f.content).length,sha256:await sha256(f.content)});
  files.push({name:'manifest.json',content:jsonText(manifest)});return exportBimArchive(files);
}

