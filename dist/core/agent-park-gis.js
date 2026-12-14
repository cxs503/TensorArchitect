import {normalizeProjectDossier} from './project-dossier.js';
import {AGENT_SCENE_LIMITS,normalizeAgentScene} from './agent-scene.js';

// Units of the projected grid. Do not treat geographic degrees as metres.
const metresPerUnit = new Map([[2926,1200/3937],[26910,1]]);
const maxBytes = 1024*1024;

async function featureSet(dossier,selection,geometryType) {
  const document=dossier.documents.find(row=>row.id===selection?.documentId);
  if (!document || !document.sha256 || typeof selection.text!=='string' || selection.text.length>maxBytes)
    throw new Error('需要当前档案中有摘要的 GIS 原件，单个文件上限为 1 MiB。');
  const bytes=new TextEncoder().encode(selection.text);
  if (bytes.length!==document.bytes || bytes.length>maxBytes) throw new Error('GIS 原件字节数不匹配。');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  if (sha256!==document.sha256) throw new Error('GIS 原件摘要不匹配。');
  const data=JSON.parse(selection.text.replace(/^\uFEFF/,''));
  if (data.geometryType!==geometryType || data.exceededTransferLimit || data.hasZ || data.hasM ||
      !Array.isArray(data.features) || typeof data.objectIdFieldName!=='string' || !data.objectIdFieldName)
    throw new Error('需要完整的二维 Esri 查询结果和明确的对象 ID 字段。');
  const wkid=data.spatialReference?.wkid;
  if (!metresPerUnit.has(wkid) || (data.spatialReference.latestWkid??wkid)!==wkid)
    throw new Error('支持的投影坐标系为 EPSG:2926 和 EPSG:26910。');
  const ids=selection.objectIds;
  if (!Array.isArray(ids) || !ids.length || ids.length>AGENT_SCENE_LIMITS.objects ||
      !ids.every(Number.isSafeInteger) || new Set(ids).size!==ids.length) throw new Error('请明确选择互不重复的整数对象 ID。');
  const features=ids.map(id=>{
    const rows=data.features.filter(f=>f?.attributes?.[data.objectIdFieldName]===id);
    if (rows.length!==1) throw new Error('GIS 对象 ID 缺失或不唯一：'+id);
    const geometry=rows[0].geometry;
    if (geometry?.curveRings || geometry?.curvePaths || geometry?.hasZ || geometry?.hasM) throw new Error('需要二维直线要素。');
    if (geometry?.spatialReference && (geometry.spatialReference.wkid!==wkid || (geometry.spatialReference.latestWkid??wkid)!==wkid)) throw new Error('要素与图层坐标系不一致。');
    const parts=geometryType==='esriGeometryPolygon'?geometry?.rings:geometry?.paths;
    if (parts?.length!==1 || !Array.isArray(parts[0])) throw new Error('当前只支持单环场地和单段折线，每处孔洞或分部都须保留并单独处理。');
    const points=parts[0];
    if (points.length<2 || points.length>AGENT_SCENE_LIMITS.vertices+1 ||
        !points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))) throw new Error('GIS 要素需要有限二维坐标。');
    if (geometryType==='esriGeometryPolygon' && (points.length<4 || points[0].some((v,i)=>v!==points.at(-1)[i])))
      throw new Error('原场地环必须显式闭合。');
    return {id,points};
  });
  return {features,wkid,receipt:{documentId:document.id,originalName:document.originalName,sha256,objectIds:[...ids]}};
}

export async function importParkGIS(input) {
  const dossier=normalizeProjectDossier(input.dossier);
  if (input.projectId!==dossier.id || input.sourceRevision!==dossier.sourceRevision) throw new Error('项目身份或资料版本不匹配。');
  const [site,trails]=await Promise.all([featureSet(dossier,input.boundary,'esriGeometryPolygon'),featureSet(dossier,input.trails,'esriGeometryPolyline')]);
  if (site.features.length!==1 || site.wkid!==trails.wkid) throw new Error('请选择一处公园边界，两个图层必须使用同一投影。');
  const {widthM}=input;
  if (!Number.isFinite(widthM) || widthM<=0 || widthM>20) throw new Error('请给出 0 至 20 米范围内的正设计宽度。');
  const ring=site.features[0].points;
  const originXY=[Math.min(...ring.map(p=>p[0])),Math.min(...ring.map(p=>p[1]))];
  const factor=metresPerUnit.get(site.wkid);
  const local=points=>points.map(([x,y])=>[(x-originXY[0])*factor,(y-originXY[1])*factor]);
  const scene=normalizeAgentScene({format:'tensorarchitect-agent-scene',version:1,name:dossier.name,units:'m',
    site:{boundary:local(ring)},objects:trails.features.map(({id,points})=>({id:'trail-'+id,name:'步道 '+id,kind:'trail',
      geometry:{type:'path',points:local(points),width:widthM,z:0,height:0},material:{color:'#97612e'}})),
    assumptions:['宽度为方案输入。原件提供投影平面位置，未输入高程、横坡、铺装结构和现场实测净宽。']});
  return {format:'tensorarchitect-park-gis-intake',version:1,projectId:dossier.id,sourceRevision:dossier.sourceRevision,
    brief:dossier.brief,sources:{boundary:site.receipt,trails:trails.receipt},
    frame:{wkid:site.wkid,originXY,metresPerGridUnit:factor,axes:'projected easting, northing',elevation:'unspecified'},
    designWidthM:widthM,scene,engineeringApproved:false};
}
