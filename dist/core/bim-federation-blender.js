/** Identity-preserving Blender scene bridge. Only verified box transforms return as BIM edits. */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {listBimObjects,applyBimCommands} from './bim-model.js';
import {buildingIFCRegistry} from './building-io.js';
import {federationObjects} from './bim-federation.js';
const sha=async data=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(v=>v.toString(16).padStart(2,'0')).join('');
const textBytes=x=>new TextEncoder().encode(x);
export async function blenderMeshFingerprint(vertices,faces){const size=vertices.length*12+4+faces.reduce((n,f)=>n+4+4*f.length,0),bytes=new Uint8Array(size),v=new DataView(bytes.buffer);let at=0;for(const p of vertices)for(const x of p){v.setFloat32(at,x,true);at+=4;}v.setUint32(at,faces.length,true);at+=4;for(const f of faces){v.setUint32(at,f.length,true);at+=4;for(const i of f){v.setUint32(at,i,true);at+=4;}}return sha(bytes);}
export async function createBimBlenderScene(input){
  const p=normalizeBuildingProject(input),registry=new Map(buildingIFCRegistry(p).map(r=>[r.objectId,r.ifcGuid])),objects=[];
  for(const o of [...listBimObjects(p),...federationObjects(p)]){if(o.category==='space'||!o.faces.length)continue;const vertices=[],faces=[],faceColors=[];
    for(const f of o.faces){const at=vertices.length;vertices.push(...f.points);faces.push(f.points.map((_,i)=>at+i));faceColors.push(f.fill??'#a6adb2');}
    objects.push({id:o.id,name:o.name,ifcGuid:o.ifcGuid??registry.get(o.id)??null,ifcClass:o.ifcClass,source:o.source,sourceModelId:o.sourceModelId??null,levelId:o.levelId,materialId:o.materialId??null,category:o.category,editableTransform:o.source==='bim'&&o.geometry?.kind==='box'&&!o.locked,vertices,faces,faceColors,meshFingerprint:await blenderMeshFingerprint(vertices,faces),properties:o.properties});
  }
  return {format:'tensorarchitect-blender-scene',schemaVersion:1,projectId:p.id,projectName:p.name,revision:p.revision,projectKey:buildingProjectKey(p),sourceSHA256:await sha(textBytes(JSON.stringify(p))),units:'m',axis:'Z_UP',materials:p.bim?.materials.map(m=>({id:m.id,name:m.name,color:m.color}))??[],objects,limitations:['Geometry is a representation of the source model.','Only unmodified mesh topology plus non-shearing transforms of unlocked authored boxes can be returned as editable BIM geometry.','Other edits remain Blender presentation changes and are rejected by BIM return import.','External IFC references retain their GUID and are read-only in this bridge.']};
}
const near=(a,b,t=1e-5)=>Math.abs(a-b)<=t;
function matrix(value){if(!Array.isArray(value)||value.length!==4||value.some(r=>!Array.isArray(r)||r.length!==4||r.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e9)))throw new Error('Blender 变换必须是有限 4×4 矩阵');if(value[3].some((v,i)=>!near(v,i===3?1:0,1e-8)))throw new Error('Blender 不支持透视变换');return value;}
const transform=(p,m,w=1)=>m.slice(0,3).map(r=>r[0]*p[0]+r[1]*p[1]+r[2]*p[2]+w*r[3]);
const identity=m=>m.every((r,i)=>r.every((v,j)=>near(v,i===j?1:0,1e-7)));
export async function applyBimBlenderReturn(input,returned,{expectedRevision}={}){
  const p=normalizeBuildingProject(input);if(expectedRevision!==undefined&&p.revision!==expectedRevision)throw new Error('模型修订已经变化');
  if(!returned||returned.format!=='tensorarchitect-blender-return'||returned.schemaVersion!==1||returned.projectId!==p.id||returned.projectKey!==buildingProjectKey(p))throw new Error('Blender 返回文件不属于当前模型版本');
  if(returned.sourceSHA256!==await sha(textBytes(JSON.stringify(p))))throw new Error('Blender 来源模型摘要不一致');
  if(!Array.isArray(returned.objects)||returned.objects.length>20000)throw new Error('Blender 返回对象数组无效');
  const scene=await createBimBlenderScene(p),source=new Map(scene.objects.map(o=>[o.id,o])),seen=new Set(),commands=[];
  for(const item of returned.objects){if(!item||Object.keys(item).some(k=>!['id','ifcGuid','meshFingerprint','matrix'].includes(k)))throw new Error('Blender 返回对象字段无效');if(seen.has(item.id))throw new Error('Blender 返回对象重复');seen.add(item.id);const before=source.get(item.id);if(!before)throw new Error('Blender 返回未知构件 '+item.id);if(item.ifcGuid!==before.ifcGuid||item.meshFingerprint!==before.meshFingerprint)throw new Error('构件 GUID 或网格已改动，当前不支持此类几何回传：'+item.id);
    const m=matrix(item.matrix);if(identity(m))continue;if(!before.editableTransform)throw new Error('此构件不支持 Blender 变换回传：'+item.id);
    const e=p.bim.elements.find(e=>e.id===item.id),g=e.geometry,l=p.levels.find(l=>l.id===e.levelId),b=p.buildings.find(b=>b.id===l.buildingId),a=g.rotation*Math.PI/180;
    const origin=transform([b.x+g.x,b.y+g.y,l.elevation+g.z],m),x=transform([Math.cos(a)*g.width,Math.sin(a)*g.width,0],m,0),y=transform([-Math.sin(a)*g.depth,Math.cos(a)*g.depth,0],m,0),z=transform([0,0,g.height],m,0),width=Math.hypot(...x),depth=Math.hypot(...y),height=z[2];
    if(!near(x[2],0)||!near(y[2],0)||!near(z[0],0)||!near(z[1],0)||height<=0||width<=0||depth<=0||Math.abs(x.reduce((n,v,i)=>n+v*y[i],0))>1e-5*width*depth||x[0]*y[1]-x[1]*y[0]<=0)throw new Error('回传仅支持保持竖向、无剪切且非镜像的箱体变换');
    commands.push({op:'update',collection:'elements',id:e.id,changes:{geometry:{...g,x:origin[0]-b.x,y:origin[1]-b.y,z:origin[2]-l.elevation,width,depth,height,rotation:Math.atan2(x[1],x[0])*180/Math.PI}}});
  }
  if(seen.size!==source.size)throw new Error('Blender 返回文件缺失源构件；删除须在 BIM 工作台显式执行');
  if(returned.materials!==undefined){if(!Array.isArray(returned.materials)||returned.materials.length>300)throw new Error('Blender 材料数组无效');const ids=new Set();for(const m of returned.materials){if(!m||Object.keys(m).some(k=>!['id','color'].includes(k))||typeof m.color!=='string'||!/^#[0-9a-f]{6}$/i.test(m.color)||ids.has(m.id))throw new Error('Blender 材料记录无效');ids.add(m.id);const before=p.bim.materials.find(v=>v.id===m.id);if(!before)throw new Error('Blender 材料不属于源模型');if(before.color!==m.color.toLowerCase())commands.push({op:'update',collection:'materials',id:m.id,changes:{color:m.color.toLowerCase()}});}}
  return {project:commands.length?applyBimCommands(p,commands,{expectedRevision:p.revision}):p,changes:commands.length,commands,camera:returned.camera??null};
}
