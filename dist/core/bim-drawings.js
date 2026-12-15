/** Full-model BIM coordination drawings. A3 SVG has a real paper scale; DXF
 * uses model-space millimetres and native object IDs in XDATA. Projections are
 * explicitly wireframe, never presented as a hidden-line or detail drawing.
 */
import {roomKeyPlans,roomPlanSVG} from './project-delivery/room-key-plans.js';
import {buildingProjectKey,normalizeBuildingProject} from './building-project.js';
import {listBimObjects,BIM_CATEGORIES} from './bim-model.js';
import {federationObjects} from './bim-federation.js';
import {geometrySection} from './bim-geometry.js';
import {buildingDrawingFileId} from './building-drawings.js';
import {deriveStairGeometry} from './building-stairs.js';

const EPS=1e-8,MAX_PRIMITIVES=50000;
const xml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text=value=>String(value??'').replace(/[\r\n\x00-\x1f]/g,' ');
const caption=(value,n=120)=>{const a=[...text(value)];return a.length>n?a.slice(0,n-1).join('')+'…':a.join('');};
const textUnits=value=>[...String(value)].reduce((s,c)=>s+(c.charCodeAt(0)>255?1:.55),0);
function fitLabel(value,width,height){const size=Math.max(1.2,Math.min(height,width/Math.max(1,textUnits(value)))),maxUnits=width/size;let label='',units=0;for(const c of [...value]){const weight=textUnits(c);if(units+weight>maxUnits-1){label+='…';break;}label+=c;units+=weight;}return {size,label};}
const number=value=>{if(!Number.isFinite(value))throw new TypeError('图纸含非有限坐标');return Number(value.toFixed(7)).toString();};
// Readable paper dimensions are rounded to millimetres. The original measured
// length remains in the SVG / DXF object metadata and the model geometry.
const dimensionText=millimetres=>number(Math.round(millimetres));
const readableAngle=degrees=>{let value=degrees;while(value>90)value-=180;while(value<=-90)value+=180;return value;};
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const pointKey=p=>p.map(v=>Math.round(v/1e-7)).join(',');
const edgeKey=(a,b)=>[pointKey(a),pointKey(b)].sort().join('|');
const LAYERS=Object.fromEntries(BIM_CATEGORIES.map((c,i)=>['TA_'+c.id.toUpperCase(),{name:c.label,color:1+i%6}]));
Object.assign(LAYERS,{TA_HATCH:{name:'剖面填充',color:8},TA_GRID:{name:'轴网',color:8},TA_TEXT:{name:'文字',color:7},TA_DIM:{name:'尺寸',color:7},TA_LEVEL:{name:'标高',color:8}});
function finite(value,label,min=-100000,max=100000){if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new RangeError(label+' 不在允许范围');return value;}
function bounds(points){const min=[Infinity,Infinity],max=[-Infinity,-Infinity];for(const p of points)for(let i=0;i<2;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}if(!points.length)return {min:[0,0],max:[1,1]};return {min,max};}
function clipFace(points,cut){
  if(!cut)return points;
  const inside=p=>cut.positive?p[cut.axis]>=cut.position-EPS:p[cut.axis]<=cut.position+EPS,out=[];
  for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],ai=inside(a),bi=inside(b);if(ai)out.push(a);if(ai!==bi){const t=(cut.position-a[cut.axis])/(b[cut.axis]-a[cut.axis]);out.push(a.map((v,k)=>k===cut.axis?cut.position:v+(b[k]-v)*t));}}
  return out;
}
function normal(points){for(let i=1;i<points.length-1;i++){const n=cross(sub(points[i],points[0]),sub(points[i+1],points[0])),length=Math.hypot(...n);if(length>EPS)return n.map(v=>v/length);}return null;}
/** Remove duplicate internal faces and coplanar triangulation edges first. */
function wireEdges(object,clip){
  const faces=new Map();for(const f of object.faces){const points=clipFace(f.points,clip);if(points.length<3)continue;const key=points.map(pointKey).sort().join('|');if(faces.has(key))faces.delete(key);else faces.set(key,points);}
  const edges=new Map();for(const points of faces.values()){const n=normal(points);if(!n)continue;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];if(Math.hypot(...sub(a,b))<EPS)continue;const key=edgeKey(a,b);if(!edges.has(key))edges.set(key,{points:[a,b],normals:[]});edges.get(key).normals.push(n);}}
  return [...edges.values()].filter(e=>e.normals.length===1||!e.normals.every(n=>Math.abs(dot(n,e.normals[0]))>1-1e-8)).map(e=>e.points);
}

function resolveOptions(project,input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('图纸选项必须为对象');
  for(const k of Object.keys(input))if(!['kind','levelId','axis','position','scale','cutHeight','objectIds','title'].includes(k))throw new RangeError('未知图纸选项 '+k);
  let objectIds=null;
  if(input.objectIds!==undefined){if(!Array.isArray(input.objectIds)||!input.objectIds.length||input.objectIds.length>5000||input.objectIds.some(id=>typeof id!=='string'||!id||id.length>200)||new Set(input.objectIds).size!==input.objectIds.length)throw new TypeError('图纸对象须为非空、不重复的构件ID清单');objectIds=[...input.objectIds];}
  const title=input.title??null;if(title!==null&&(typeof title!=='string'||!title.trim()||title.length>200||/[\u0000-\u001f]/.test(title)))throw new TypeError('图名须为有效的单行文字');
  const kind=input.kind??'plan';if(!['plan','section','elevation'].includes(kind))throw new RangeError('图纸类型须为 plan、section 或 elevation');
  const level=project.levels.find(l=>l.id===(input.levelId??project.levels[0]?.id));if(!level)throw new RangeError('图纸楼层不存在');
  const building=project.buildings.find(b=>b.id===level.buildingId),axis=input.axis??'y';if(!['x','y'].includes(axis))throw new RangeError('剖立面轴须为 x 或 y');
  if(input.position!==undefined)finite(input.position,'世界剖切坐标');
  const cutHeight=finite(input.cutHeight??1.2,'相对楼面切高',-1000,1000),scale=finite(input.scale??100,'出图比例分母',1,1000000);
  const position=finite(kind==='plan'?level.elevation+cutHeight:(input.position??(axis==='x'?building.x+building.width/2:building.y+building.depth/2)),'世界剖切坐标');
  return {kind,levelId:level.id,buildingId:building.id,axis,position,cutHeight,preferredScale:scale,level,building,objectIds,title};
}
function paperLayout(view){
  const width=Math.max(.01,view.bounds.max[0]-view.bounds.min[0]),height=Math.max(.01,view.bounds.max[1]-view.bounds.min[1]),available={width:362,height:187};
  const required=Math.max(width*1000/available.width,height*1000/available.height),preferred=view.view.preferredScale;
  const scales=[preferred,20,25,50,75,100,125,150,200,250,300,400,500,750,1000,2000,2500,5000,10000,20000,50000,100000,250000,500000,1000000].filter(s=>s>=preferred&&s>=required-1e-9).sort((a,b)=>a-b);
  if(!scales.length)throw new RangeError('模型超出 A3 可用比例范围，请缩小出图范围');
  const scale=scales[0],factor=1000/scale,drawWidth=width*factor,drawHeight=height*factor;
  return {paper:'A3',widthMm:420,heightMm:297,scale,preferredScale:preferred,scaleAdjusted:scale!==preferred,factor,origin:[25+(available.width-drawWidth)/2,43+(available.height-drawHeight)/2],drawingSize:[drawWidth,drawHeight]};
}

/** Exact line intersections against the section boundary; even-odd pairing keeps
 * holes empty. Hatches are model-space line primitives shared by SVG and DXF. */
function sectionHatches(section,projectPoint,spacing){
  const segments=section.segments.map(edge=>edge.map(projectPoint)),values=segments.flat().map(p=>p[1]-p[0]),out=[];
  if(!values.length)return out;const min=Math.min(...values),max=Math.max(...values),first=Math.ceil(min/spacing)*spacing;
  if((max-min)/spacing>3000)throw new RangeError('剖面填充线过多，请增大出图比例');
  for(let c=first;c<max-EPS;c+=spacing){const hits=[];for(const [a,b] of segments){const va=a[1]-a[0],vb=b[1]-b[0];if((va<=c&&vb>c)||(vb<=c&&va>c)){const t=(c-va)/(vb-va);hits.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}}hits.sort((a,b)=>a[0]-b[0]);const unique=hits.filter((p,i)=>!i||Math.hypot(...sub(p,hits[i-1]))>EPS);if(unique.length%2)continue;for(let i=0;i<unique.length;i+=2)if(Math.hypot(...sub(unique[i],unique[i+1]))>EPS)out.push([unique[i],unique[i+1]]);}
  return out;
}
function dimensionPrimitives(objectId,levelId,a,b,offset=.45){
  const length=Math.hypot(...sub(b,a));if(length<EPS)return [];const u=sub(b,a).map(v=>v/length),n=[-u[1],u[0]],shift=(p,d)=>p.map((v,i)=>v+n[i]*d),A=shift(a,offset),B=shift(b,offset),common={objectId,levelId,category:'dimension',layer:'TA_DIM',sourceIds:[objectId],measurementMetres:length};
  const lines=[[shift(a,offset*.15),shift(a,offset*1.2)],[shift(b,offset*.15),shift(b,offset*1.2)],[A,B]].map(points=>({...common,type:'line',role:'associated-dimension',points}));
  for(const p of [A,B])lines.push({...common,type:'line',role:'dimension-tick',points:[p.map((v,i)=>v-(u[i]+n[i])*.06),p.map((v,i)=>v+(u[i]+n[i])*.06)]});
  const rotation=readableAngle(Math.atan2(u[1],u[0])*180/Math.PI),radians=rotation*Math.PI/180,textNormal=[-Math.sin(radians),Math.cos(radians)];
  return [...lines,{...common,type:'text',role:'dimension-value',points:[A.map((v,i)=>(v+B[i])/2+textNormal[i]*.09)],text:dimensionText(length*1000),paperHeight:2.1,anchor:'middle',rotation}];
}
// Place register numbers in distinct paper-space cells. Leaders connect each displaced
// number to its own bound, including when several storeys share the same XY location.
function layoutIssueLabels(view) {
  const {factor,origin}=view.layout;
  const {X,Y}=paperCoordinates(view);
  const world=([x,y])=>[view.bounds.min[0]+(x-origin[0])/factor,view.bounds.max[1]-(y-origin[1])/factor];
  const occupied=new Set(),leaders=[];
  const labels=view.primitives.filter(p=>p.role==='object-label');
  if(labels.length>50*38)throw new RangeError('当前 A3 图幅无法排下所有构件编号，请按较小范围建立议题。');
  for(const label of labels){
    const anchor=label.points[0],x=X(anchor[0]),y=Y(anchor[1]);
    const col=Math.min(49,Math.max(0,Math.floor((x-20)/7)));
    const row=Math.min(37,Math.max(0,Math.floor((y-40)/5)));
    let best=null;
    for(let radius=0;radius<=50&&!best;radius++){
      for(let dy=-radius;dy<=radius;dy++){
        const step=Math.abs(dy)===radius?1:2*radius;
        for(let dx=-radius;dx<=radius;dx+=step){
          const c=col+dx,r=row+dy,key=c+':'+r;
          if(c<0||c>49||r<0||r>37||occupied.has(key))continue;
          const px=23.5+7*c,py=42.5+5*r,dist=Math.hypot(px-x,py-y);
          if(!best||dist<best.dist)best={key,px,py,dist};
        }
      }
    }
    if(!best)throw new RangeError('当前 A3 图幅无法排下所有构件编号，请按较小范围建立议题。');
    occupied.add(best.key);
    label.points=[world([best.px,best.py+1])];label.anchor='middle';
    if(best.dist>2.5){
      const end=[best.px+(x-best.px)*1.5/best.dist,best.py+(y-best.py)*1.5/best.dist];
      leaders.push({...label,type:'line',role:'label-leader',points:[anchor,world(end)]});
    }
  }
  if(view.primitives.length+leaders.length>MAX_PRIMITIVES)throw new RangeError('含引线的定位图超过 50,000 个图元。');
  view.primitives.push(...leaders);
}

/** A coordination issue may span storeys, reference models and host geometry. Its locator is
 * an XY orthographic projection of exactly those objects in their current placement. */
export function createBimIssueDrawing(input, issueId, {scale=100}={}) {
  const project=normalizeBuildingProject(input);
  const issue=project.bim?.issues.find(item=>item.id===issueId);
  if(!issue?.elementIds.length)throw new RangeError('议题不存在或没有关联构件。');
  const selected=new Set(issue.elementIds);
  const references=federationObjects(project,{objectIds:selected,includeHidden:true,includeUnmeshed:true,includeVoids:true});
  const objects=new Map(references.map(object=>[object.id,object]));
  if(objects.size<selected.size)for(const object of listBimObjects(project)){
    if(selected.has(object.id))objects.set(object.id,object);
  }
  const primitives=[],register=[];
  for(const [i,id] of issue.elementIds.entries()){
    const object=objects.get(id);
    if(!object?.faces.length)throw new RangeError('议题构件缺少可投影的已加载几何：'+id+(object?.geometryStatus?' ('+object.geometryStatus+')':''));
    const model=project.bim.federation?.models.find(m=>m.id===object.sourceModelId);
    const identity=model?{ifcGuid:object.ifcGuid,expressId:object.expressId,ifcClass:object.ifcClass,sourceSHA256:model.sourceSHA256}:{};
    const numberOnSheet=i+1, seen=new Set(), layer='TA_'+object.category.toUpperCase();
    const attrs={objectId:id,levelId:object.levelId,category:object.category,numberOnSheet,...identity};
    for(const edge of wireEdges(object,null)){
      const points=edge.map(([x,y])=>[x,y]);
      if(Math.hypot(...sub(points[0],points[1]))<EPS)continue;
      const key=edgeKey(...points);
      if(seen.has(key))continue;
      seen.add(key);
      primitives.push({...attrs,type:'line',role:'projection',points,layer:LAYERS[layer]?layer:'TA_REFERENCE'});
      if(primitives.length>=MAX_PRIMITIVES)throw new RangeError('议题定位图超过 50,000 个图元。');
    }
    if(!seen.size)throw new RangeError('议题构件没有可读的水平投影：'+id);
    const labelPoint=object.bounds.max.slice(0,2);
    primitives.push({...attrs,type:'text',layer:'TA_TEXT',role:'object-label',points:[labelPoint],text:String(numberOnSheet),paperHeight:2.7,anchor:'middle'});
    register.push({numberOnSheet,objectId:id,name:object.name,source:object.source,levelId:object.levelId,
      sourceModelId:object.sourceModelId??null,...identity,worldBounds:object.bounds});
  }
  const sourceIds=new Set(references.map(o=>o.sourceModelId));
  const sources=(project.bim.federation?.models??[]).filter(m=>sourceIds.has(m.id)).map(m=>({id:m.id,
    filename:m.sourceName,sha256:m.sourceSHA256,transform:m.transform}));
  const info={issueId:issue.id,issueModifiedAt:issue.modifiedAt,issueStatus:issue.status,projectRevision:project.revision};
  const result={id:'BIM-issue-'+issue.id,projectId:project.id,projectName:project.name,revision:project.revision,
    title:caption(issue.title,65)+' · 构件定位图',subtitle:'世界 XY 平面正投影 · 全部关联楼层 · '+selected.size+' 个构件 · 编号见图纸清单',
    view:{kind:'issue-plan',preferredScale:finite(scale,'出图比例分母',1,1000000),projectId:project.id,...info},
    bounds:bounds(primitives.flatMap(p=>p.points)),objects:[...selected],primitives};
  result.heading=sources.length===1&&references.length===selected.size?sources[0].filename:project.name;
  result.layout=paperLayout(result);
  layoutIssueLabels(result);
  const index={format:'tensorarchitect-bim-issue-drawing',schemaVersion:1,projectId:project.id,projectName:project.name,...info,
    issueTitle:issue.title,projection:'world-xy-orthographic',modelUnits:'m',dxfUnits:'mm',paper:'A3',
    scale:result.layout.scale,sources,objects:register,engineeringApproved:false};
  const rows=register.map(o=>'<tr><td>'+o.numberOnSheet+'</td><td>'+xml(o.name)+'</td><td>'+xml(o.ifcClass??'')+'</td><td>'+xml(o.ifcGuid??o.objectId)+'</td><td>'+xml(o.expressId??'')+'</td><td>'+xml(o.levelId??'')+'</td></tr>').join('');
  const registerHTML='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+xml(issue.title)+' · 构件清单</title>'+
    '<style>body{font:15px/1.5 system-ui;margin:2em;color:#203c3a}table{border-collapse:collapse;font-size:13px}td,th{padding:.35em .6em;border:1px solid #b9c6bf;text-align:left}th{background:#eef3ef}@media print{thead{display:table-header-group}tr{break-inside:avoid}}</style>'+
    '<h1>'+xml(issue.title)+'</h1><p>'+xml(project.name)+' · 模型修订 '+project.revision+' · '+register.length+' 个构件</p>'+
    '<p><a href="issue-plan.svg">打开 A3 定位图</a></p><table><thead><tr><th>图上编号</th><th>名称</th><th>IFC 类别</th><th>构件 GUID 或本机 ID</th><th>STEP 编号</th><th>楼层 ID</th></tr></thead><tbody>'+rows+'</tbody></table></html>';
  return {svg:svgFor(result),dxf:dxfFor(result),registerHTML,index};
}

/** Derived geometry and annotations, all 2D model coordinates still in metres. */
class EmptyDrawingView extends RangeError {
  constructor(view){
    super('当前剖切位置或阶段范围没有可出图的实体，请调整视图范围');
    const {kind,levelId,axis,position}=view;
    this.request={kind,levelId,axis,position};
  }
}

export function createBimDrawingView(input,options={}){
  const project=normalizeBuildingProject(input),view=resolveOptions(project,options),level=view.level,building=view.building,all=listBimObjects(project);
  const selected=view.objectIds===null?null:new Set(view.objectIds);
  const references=selected&&[...selected].some(id=>id.startsWith('IFCREF:'))
    ?federationObjects(project,{objectIds:selected,includeHidden:true,includeUnmeshed:true,includeVoids:true}):[];
  for(const object of references){
    if(!object.faces.length)throw new RangeError('所选 IFC 构件缺少可出图的几何：'+object.id);
    all.push(object);
  }
  const known=new Set(all.map(o=>o.id));
  if(selected)for(const id of selected)if(!known.has(id))throw new RangeError('图纸引用不存在的模型对象 '+id);
  // A floor plan also shows the staircase arriving from below and the real
  // hole in its retained floor. These solids belong to the lower source level,
  // so a simple same-level / cut-height filter would omit the top-storey stair.
  const incoming=new Set(view.kind==='plan'?deriveStairGeometry(project).stairs.filter(s=>s.toLevelId===level.id).flatMap(s=>[...s.flights.map(f=>f.id),...s.landings.map(l=>l.id),s.opening.slabId]):[]);
  const objects=all.filter(o=>(!selected||selected.has(o.id))&&(o.buildingId===building.id||o.source==='ifc-reference')&&o.phase!=='demolished'&&o.category!=='space'&&!o.assembly&&o.faces.length&&(view.kind!=='plan'||o.levelId===level.id||incoming.has(o.id)||(o.bounds&&o.bounds.min[2]<level.elevation+level.height-EPS&&o.bounds.max[2]>level.elevation+EPS)));
  const projectPoint=point=>view.kind==='plan'?[point[0],point[1]]:view.axis==='x'?[point[1],point[2]]:[point[0],point[2]],primitives=[];
  const add=(object,points,role)=>{const projected=points.map(projectPoint);if(Math.hypot(...sub(projected[1],projected[0]))<EPS)return;primitives.push({type:'line',objectId:object.id,levelId:object.levelId,category:object.category,layer:'TA_'+object.category.toUpperCase(),role,points:projected});if(primitives.length>MAX_PRIMITIVES)throw new RangeError('图纸超过 50,000 条线，请减少选定建筑中的复杂构件后出图');};
  const cut=view.kind==='section'?{axis:view.axis==='x'?0:1,position:view.position,positive:view.axis==='y'}:null;
  for(const object of objects){const seen=new Set(),role=view.kind==='plan'&&object.bounds?.min[2]>view.position+EPS?'overhead':'projection';for(const points of wireEdges(object,cut)){const p=points.map(projectPoint),key=edgeKey(...p);if(seen.has(key))continue;seen.add(key);add(object,points,role);}}
  if(view.kind!=='elevation'){
    const byId=new Map(objects.map(o=>[o.id,o])),sections=geometrySection(objects,{axis:view.kind==='plan'?'z':view.axis,position:view.position});
    for(const section of sections){const object=byId.get(section.id);for(const segment of section.segments)add(object,segment,'cut');if(['wall','slab','roof','column','beam','foundation','stair'].includes(object.category))for(const points of sectionHatches(section,projectPoint,Math.max(.05,view.preferredScale*.0015)))primitives.push({type:'line',objectId:object.id,levelId:object.levelId,category:object.category,layer:'TA_HATCH',role:'hatch',points});}
  }
  // A selected native room is a deliverable plan in its own right, including interior rings.
  if(view.kind==='plan'&&selected){
    for(const room of all.filter(o=>selected.has(o.id)&&o.source==='authoring'&&o.category==='space'&&o.levelId===level.id&&o.phase!=='demolished')){
      for(const ring of [room.profile,...room.holes]){
        const world=ring.map(([x,y])=>[building.x+x,building.y+y,level.elevation]);
        world.forEach((point,i)=>add(room,[point,world[(i+1)%world.length]],'space-boundary'));
      }
    }
  }
  if(!primitives.length)throw new EmptyDrawingView(view);
  const geometryBounds=bounds(primitives.flatMap(p=>p.points));
  if(view.kind==='plan'){
    for(const s of project.spaces.filter(s=>s.levelId===level.id&&(!selected||selected.has(s.id)))){const points=[[building.x+s.x+s.width/2,building.y+s.y+s.depth/2]];primitives.push({type:'text',objectId:s.id,levelId:s.levelId,category:'space',layer:'TA_TEXT',role:'space-label',points,text:s.name+' / '+number(Math.round(s.width*s.depth*100)/100)+' m²',paperHeight:2.1,anchor:'middle',maxWidth:s.width});}
  }
  if(view.kind==='plan'&&project.bim?.authoring){
    const authoring=project.bim.authoring;
    for(const object of all.filter(o=>o.source==='authoring'&&o.levelId===level.id&&o.phase!=='demolished'&&(!selected||selected.has(o.id)))){
      if(object.category==='space'){
        const candidates=object.faces.filter(f=>f.points.length===3&&f.points.every(p=>Math.abs(p[2]-level.elevation)<1e-6)).map(f=>({points:f.points,area:Math.abs((f.points[1][0]-f.points[0][0])*(f.points[2][1]-f.points[0][1])-(f.points[2][0]-f.points[0][0])*(f.points[1][1]-f.points[0][1]))})).sort((a,b)=>b.area-a.area),triangle=candidates[0]?.points;
        const point=triangle?[0,1].map(i=>triangle.reduce((s,p)=>s+p[i],0)/3):[0,1].map(i=>(object.bounds.min[i]+object.bounds.max[i])/2);
        primitives.push({type:'text',objectId:object.id,levelId:level.id,category:'space',layer:'TA_TEXT',role:'space-label',points:[point],text:object.name+' / '+number(Math.round(object.quantities.area*100)/100)+' m²',paperHeight:2.2,anchor:'middle',maxWidth:Math.max(2,Math.sqrt(object.quantities.area)/2)});
      }
      if(object.category==='wall'){
        const f=object.frame,origin=[building.x,building.y],a=f.a.map((v,i)=>v+origin[i]),b=f.b.map((v,i)=>v+origin[i]);primitives.push(...dimensionPrimitives(object.id,level.id,a,b,-.55));
        if(object.materialLayers?.length){let v=-object.dimensions.thickness/2;for(const layer of object.materialLayers.slice(0,-1)){v+=layer.thickness;for(const cell of object.wallCells.filter(c=>view.position-level.elevation>c.z0+EPS&&view.position-level.elevation<c.z1-EPS)){const points=[cell.u0,cell.u1].map(u=>[building.x+f.a[0]+u*f.ux-v*f.uy,building.y+f.a[1]+u*f.uy+v*f.ux]);primitives.push({type:'line',objectId:object.id,levelId:level.id,category:'wall',layer:'TA_WALL',role:'construction-layer',materialId:layer.materialId,points});}}}
      }
      if(['door','window'].includes(object.category)){const f=object.frame,d=object.dimensions,points=[d.offset,d.offset+d.width].map(u=>[building.x+f.a[0]+u*f.ux,building.y+f.a[1]+u*f.uy]);primitives.push(...dimensionPrimitives(object.id,level.id,...points,.35));}
    }
    for(const grid of authoring.grids.filter(g=>g.buildingId===building.id)){const coordinate=grid.position+(grid.axis==='x'?building.x:building.y),points=grid.axis==='x'?[[coordinate,geometryBounds.min[1]-.8],[coordinate,geometryBounds.max[1]+.8]]:[[geometryBounds.min[0]-.8,coordinate],[geometryBounds.max[0]+.8,coordinate]];primitives.push({type:'line',objectId:grid.id,levelId:level.id,category:'grid',layer:'TA_GRID',role:'grid',points});primitives.push({type:'text',objectId:grid.id,levelId:level.id,category:'grid',layer:'TA_TEXT',role:'grid-label',points:[points[0]],text:grid.name,paperHeight:2.6,anchor:'middle',paperOffsetY:3});}
  }
  if(primitives.length>MAX_PRIMITIVES)throw new RangeError('含标注的图纸超过 50,000 个图元');
  if(view.kind!=='plan')for(const floor of project.levels.filter(l=>l.buildingId===building.id)){
    const z=floor.elevation;primitives.push({type:'line',objectId:floor.id,levelId:floor.id,category:'level',layer:'TA_LEVEL',role:'level-marker',points:[[geometryBounds.min[0],z],[geometryBounds.max[0],z]]});primitives.push({type:'text',objectId:floor.id,levelId:floor.id,category:'level',layer:'TA_TEXT',role:'level-label',points:[[geometryBounds.min[0],z]],text:floor.name+' '+(z>=0?'+':'')+number(z)+' m',paperHeight:2.2,anchor:'start',paperOffsetY:-2});
  }
  const direction=view.axis==='x'?'东侧看向 −X':'南侧看向 +Y',title=view.title??(view.kind==='plan'?level.name+' · BIM 综合平面':view.kind==='section'?'BIM '+view.axis.toUpperCase()+' 向综合剖面':'BIM '+(view.axis==='x'?'东':'南')+'立面线框');
  const subtitle=view.kind==='plan'?'水平剖切 z='+number(view.position)+' m，相对楼面 '+number(view.cutHeight)+' m；上方构件虚线投影':view.kind==='section'?'世界剖切平面 '+view.axis+'='+number(view.position)+' m；'+direction+'，保留剖切后方真实投影':direction+'；完整模型正投影线框，未进行隐藏线消除';
  const visibleIds=[...new Set(primitives.filter(p=>p.category!=='level').map(p=>p.objectId))];
  const result={id:'BIM-'+view.kind+'-'+level.id+(view.kind==='plan'?'':'-'+view.axis),projectId:project.id,projectName:project.name,revision:project.revision,title,subtitle,view:{kind:view.kind,levelId:view.levelId,buildingId:view.buildingId,axis:view.axis,position:view.position,cutHeight:view.cutHeight,preferredScale:view.preferredScale},bounds:geometryBounds,objects:visibleIds,primitives};
  if(references.length){
    const selectedReferences=new Map(references.map(object=>[object.id,object]));
    for(const primitive of primitives){
      const object=selectedReferences.get(primitive.objectId);
      if(!object)continue;
      Object.assign(primitive,{ifcGuid:object.ifcGuid,sourceSHA256:object.sourceSHA256,expressId:object.expressId});
      if(!LAYERS[primitive.layer])primitive.layer='TA_REFERENCE';
    }
  }
  result.layout=paperLayout(result);return result;
}

function paperCoordinates(view){const {factor,origin}=view.layout;return {X:x=>origin[0]+(x-view.bounds.min[0])*factor,Y:y=>origin[1]+(view.bounds.max[1]-y)*factor};}
function svgFor(view){
  const {X,Y}=paperCoordinates(view),{scale,preferredScale,scaleAdjusted,drawingSize,origin}=view.layout;
  let body='';
  for(const e of view.primitives){
    const referenceAttrs=(e.numberOnSheet?' data-register-number="'+e.numberOnSheet+'"':'')+(e.sourceSHA256?' data-source-sha256="'+xml(e.sourceSHA256)+'" data-ifc-guid="'+xml(e.ifcGuid)+'" data-express-id="'+e.expressId+'"':'');
    const attrs=referenceAttrs+' data-object-id="'+xml(e.objectId)+'" data-level-id="'+xml(e.levelId)+'" data-layer="'+e.layer+'" data-role="'+e.role+'"'+(e.measurementMetres!==undefined?' data-measurement-metres="'+number(e.measurementMetres)+'"':'');
    if(e.type==='text'){
      const available=e.maxWidth?Math.max(3,e.maxWidth*1000/scale-2):100,{size,label}=fitLabel(e.text,available,e.paperHeight);
      body+='<text x="'+number(X(e.points[0][0]))+'" y="'+number(Y(e.points[0][1])+(e.paperOffsetY??0))+'" font-size="'+number(size)+'" text-anchor="'+(e.anchor??'middle')+'"'+(e.rotation?' transform="rotate('+number(-e.rotation)+' '+number(X(e.points[0][0]))+' '+number(Y(e.points[0][1])+(e.paperOffsetY??0))+')"':'')+attrs+'>'+xml(label)+'</text>';
    }else{
      const locator=view.view.kind==='issue-plan'&&e.role==='projection',cut=e.role==='cut',dash=['overhead','level-marker','grid'].includes(e.role),stroke=cut||locator?'#203c3a':e.role==='hatch'?'#b6bdb7':e.role==='level-marker'||e.role==='grid'?'#879793':'#899894',width=cut?.42:locator?.28:e.role==='hatch'||e.role==='label-leader'?.08:.14;
      body+='<line x1="'+number(X(e.points[0][0]))+'" y1="'+number(Y(e.points[0][1]))+'" x2="'+number(X(e.points[1][0]))+'" y2="'+number(Y(e.points[1][1]))+'" stroke="'+stroke+'" stroke-width="'+width+'"'+(dash?' stroke-dasharray="1.4 .9"':'')+attrs+'/>';
    }
  }
  const x0=origin[0],x1=x0+drawingSize[0],y0=origin[1],y1=y0+drawingSize[1],dim=(view.bounds.max[0]-view.bounds.min[0])*1000,dimV=(view.bounds.max[1]-view.bounds.min[1])*1000;
  const dimensions='<g stroke="#526762" stroke-width=".18" fill="none" data-role="overall-dimensions"><path d="M'+number(x0)+' '+number(y1+2)+'v8M'+number(x1)+' '+number(y1+2)+'v8M'+number(x0)+' '+number(y1+7)+'H'+number(x1)+'M'+number(x1+2)+' '+number(y0)+'h8M'+number(x1+2)+' '+number(y1)+'h8M'+number(x1+7)+' '+number(y0)+'V'+number(y1)+'"/></g><text x="'+number((x0+x1)/2)+'" y="'+number(y1+6)+'" text-anchor="middle" font-size="2.4" data-role="horizontal-dimension" data-measurement-metres="'+number(dim/1000)+'">'+dimensionText(dim)+' mm</text><text x="'+number(x1+10)+'" y="'+number((y0+y1)/2)+'" font-size="2.4" transform="rotate(-90 '+number(x1+10)+' '+number((y0+y1)/2)+')" text-anchor="middle" data-role="vertical-dimension" data-measurement-metres="'+number(dimV/1000)+'">'+dimensionText(dimV)+' mm</text>';
  const scaleNote=scaleAdjusted?'首选 1:'+number(preferredScale)+'，按图幅调整为 1:'+number(scale):'出图比例 1:'+number(scale),metadata={format:'TensorArchitect BIM drawing',units:'mm',worldUnits:'m',dimensionDisplayPrecisionMm:1,...view.view,scale,scaleAdjusted,bounds:view.bounds,objectIds:view.objects,projection:'wireframe-no-hidden-line-removal'};
  return '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297" role="img" aria-label="'+xml(view.title)+'" data-kind="'+view.view.kind+'" data-scale="'+number(scale)+'" data-units="mm" '+(view.view.position===undefined?'':'data-cut-position="'+number(view.view.position)+'"')+'>'+
    '<title>'+xml((view.heading??view.projectName)+' · '+view.title)+'</title><metadata>'+xml(JSON.stringify(metadata))+'</metadata><style>text{font-family:Arial,"Noto Sans SC",sans-serif;fill:#203c3a}line,path{stroke-linecap:round;stroke-linejoin:round}</style><rect width="420" height="297" fill="white"/><rect x="10" y="10" width="400" height="277" fill="none" stroke="#3a5650" stroke-width=".25"/>'+
    '<text x="16" y="20" font-size="5">'+xml(caption(view.heading??view.projectName,62))+'</text><text x="16" y="28" font-size="4">'+xml(view.title)+'</text><text x="16" y="35" font-size="2.4">'+xml(caption(view.subtitle,130))+'</text><g id="bim-model-geometry">'+body+'</g>'+dimensions+
    '<path d="M16 253H404" stroke="#3a5650" stroke-width=".2"/><text x="16" y="260" font-size="2.5">尺寸 mm（显示取整）；标高 m · '+xml(scaleNote)+' · A3，实际大小 100% 打印</text><text x="16" y="267" font-size="2.3">'+(view.view.kind==='issue-plan'?'数字对应清单中的构件编号。叠放构件可在 CAD 中按对象编号或 GUID 定位。':'粗线为实际剖切，细线为模型投影，虚线为切面上方/标高。剖立面未进行隐藏线消除。')+'</text><text x="16" y="274" font-size="2.3">'+(view.view.kind==='issue-plan'?'本图采用当前模型版本与参考模型定位 · 协调复核草案':'建筑、结构与机电同源模型 · 现状及新建 · 协调草案，非施工节点或专业签审图')+'</text><text x="16" y="282" font-size="2.4">'+xml(view.id)+' · 项目修订 '+view.revision+'</text><text x="325" y="260" font-size="3.4">1:'+number(scale)+' · A3</text><path d="M350 272v-2h20v2M360 270v2" fill="none" stroke="#203c3a" stroke-width=".3"/><text x="350" y="277" font-size="2.2">0</text><text x="370" y="277" text-anchor="end" font-size="2.2">'+number(20*scale/1000)+' m</text></svg>\n';
}

function cadDimensions(view){
  const s=view.layout.scale/1000,[a,b]=[view.bounds.min,view.bounds.max],project=view.projectId,base={objectId:project,levelId:view.view.levelId,category:'dimension',layer:'TA_DIM',role:'dimension'};
  const lines=[[[a[0],a[1]-2*s],[a[0],a[1]-10*s]],[[b[0],a[1]-2*s],[b[0],a[1]-10*s]],[[a[0],a[1]-7*s],[b[0],a[1]-7*s]],[[b[0]+2*s,a[1]],[b[0]+10*s,a[1]]],[[b[0]+2*s,b[1]],[b[0]+10*s,b[1]]],[[b[0]+7*s,a[1]],[b[0]+7*s,b[1]]]].map(points=>({...base,type:'line',points}));
  return [...lines,{...base,type:'text',points:[[(a[0]+b[0])/2,a[1]-6*s]],text:dimensionText((b[0]-a[0])*1000)+' mm',measurementMetres:b[0]-a[0],paperHeight:2.4,anchor:'middle'},{...base,type:'text',points:[[b[0]+10*s,(a[1]+b[1])/2]],text:dimensionText((b[1]-a[1])*1000)+' mm',measurementMetres:b[1]-a[1],paperHeight:2.4,anchor:'middle',rotation:90}];
}
function dxfFor(view){
  const rows=[],pair=(code,value)=>rows.push(String(code),String(value)),scale=view.layout.scale;let handle=0x30;const h=()=>((handle++).toString(16).toUpperCase());
  const layers=view.primitives.some(p=>p.layer==='TA_REFERENCE')?{...LAYERS,TA_REFERENCE:{name:'外部参考',color:7}}:LAYERS;
  const table=(name,id,count)=>{pair(0,'TABLE');pair(2,name);pair(5,id);pair(330,'0');pair(100,'AcDbSymbolTable');pair(70,count);};
  pair(0,'SECTION');pair(2,'HEADER');pair(9,'$ACADVER');pair(1,'AC1021');pair(9,'$INSUNITS');pair(70,4);pair(9,'$MEASUREMENT');pair(70,1);pair(9,'$LUNITS');pair(70,2);pair(9,'$LUPREC');pair(70,3);pair(9,'$LTSCALE');pair(40,number(scale/100));pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'TABLES');table('LTYPE','1',2);
  for(const [name,pattern] of [['CONTINUOUS',[]],['DASHED',[150,-75]]]){pair(0,'LTYPE');pair(5,h());pair(330,'1');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbLinetypeTableRecord');pair(2,name);pair(70,0);pair(3,name);pair(72,65);pair(73,pattern.length);pair(40,pattern.reduce((s,n)=>s+Math.abs(n),0));for(const p of pattern){pair(49,p);pair(74,0);}}pair(0,'ENDTAB');
  table('LAYER','2',Object.keys(layers).length+1);for(const [name,l] of [['0',{color:7}],...Object.entries(layers)]){pair(0,'LAYER');pair(5,h());pair(330,'2');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbLayerTableRecord');pair(2,name);pair(70,0);pair(62,l.color);pair(6,'CONTINUOUS');}pair(0,'ENDTAB');
  table('STYLE','3',1);pair(0,'STYLE');pair(5,h());pair(330,'3');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbTextStyleTableRecord');pair(2,'STANDARD');pair(70,0);pair(40,0);pair(41,1);pair(50,0);pair(71,0);pair(42,2.5);pair(3,'txt');pair(4,'');pair(0,'ENDTAB');
  table('APPID','4',1);pair(0,'APPID');pair(5,h());pair(330,'4');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbRegAppTableRecord');pair(2,'TA_BIM');pair(70,0);pair(0,'ENDTAB');
  table('BLOCK_RECORD','5',2);for(const [id,name] of [['10','*Model_Space'],['11','*Paper_Space']]){pair(0,'BLOCK_RECORD');pair(5,id);pair(330,'5');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbBlockTableRecord');pair(2,name);pair(70,0);}pair(0,'ENDTAB');pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'BLOCKS');for(const [id,name] of [['10','*Model_Space'],['11','*Paper_Space']]){pair(0,'BLOCK');pair(5,h());pair(330,id);pair(100,'AcDbEntity');pair(8,'0');pair(100,'AcDbBlockBegin');pair(2,name);pair(70,0);pair(10,0);pair(20,0);pair(30,0);pair(3,name);pair(1,'');pair(0,'ENDBLK');pair(5,h());pair(330,id);pair(100,'AcDbEntity');pair(8,'0');pair(100,'AcDbBlockEnd');}pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'ENTITIES');
  const roomPlan=view.view.kind==='room-plan';
  const headers=[(view.heading??view.projectName)+' · '+view.title,view.subtitle,'模型空间 1:1 mm；A3 建议比例 1:'+number(scale)+(roomPlan?'；房间轮廓与索引':view.view.kind==='issue-plan'?'；多标高 XY 正投影；编号见图纸清单':'；实际剖切 + 无隐藏线消除投影')+'；协调草案'].map((value,i)=>({type:'text',objectId:view.projectId,levelId:view.view.levelId,layer:'TA_TEXT',role:'drawing-header',points:[[view.bounds.min[0],view.bounds.max[1]+(14-i*4)*scale/1000]],text:value,paperHeight:2.5,anchor:'start'}));
  for(const e of [...view.primitives,...(roomPlan?[]:cadDimensions(view)),...headers]){
    pair(0,e.type==='text'?'TEXT':'LINE');pair(5,h());pair(330,'10');pair(100,'AcDbEntity');pair(8,e.layer);if(['overhead','level-marker','grid'].includes(e.role))pair(6,'DASHED');if(e.role==='cut')pair(370,40);
    if(e.type==='text'){
      const [x,y]=e.points[0].map(v=>v*1000),label=e.maxWidth?fitLabel(e.text,Math.max(3,e.maxWidth*1000/scale-2),e.paperHeight):{size:e.paperHeight,label:e.text};const adjustedY=y-(e.paperOffsetY??0)*scale;pair(100,'AcDbText');pair(10,number(x));pair(20,number(adjustedY));pair(30,0);pair(40,number(label.size*scale));pair(1,text(label.label));pair(50,e.rotation??0);pair(7,'STANDARD');pair(72,e.anchor==='start'?0:1);pair(11,number(x));pair(21,number(adjustedY));pair(31,0);pair(100,'AcDbText');pair(73,0);
    }else{pair(100,'AcDbLine');pair(10,number(e.points[0][0]*1000));pair(20,number(e.points[0][1]*1000));pair(30,0);pair(11,number(e.points[1][0]*1000));pair(21,number(e.points[1][1]*1000));pair(31,0);}
    pair(1001,'TA_BIM');for(const [key,value] of Object.entries({...(roomPlan?{projectRevision:view.revision,projectKey:view.register.projectKey,...(e.ringIndex!==undefined?{ringIndex:e.ringIndex}:{})}:{}),...(view.view.issueId?{issueId:view.view.issueId,issueModifiedAt:view.view.issueModifiedAt,projectRevision:view.revision}:{}),...(e.numberOnSheet?{numberOnSheet:e.numberOnSheet}:{}),...(e.sourceSHA256?{ifcGuid:e.ifcGuid??'',expressId:e.expressId,sourceSHA256:e.sourceSHA256}:{}),objectId:e.objectId,levelId:e.levelId??'',role:e.role,viewId:view.id,projectId:view.projectId,category:e.category??'',...(e.measurementMetres!==undefined?{measurementMetres:e.measurementMetres}:{}),scale:scale,projection:roomPlan?'room-profile-xy':'wireframe-no-hidden-line-removal'})){const s=key+'='+value;if(s.length>255)throw new RangeError('CAD 原生对象关联标识超长');pair(1000,s);}
  }
  pair(0,'ENDSEC');pair(0,'EOF');return rows.join('\n')+'\n';
}

export function exportBimDrawingSVG(project,options={}){return svgFor(createBimDrawingView(project,options));}
export function exportBimDrawingDXF(project,options={}){return dxfFor(createBimDrawingView(project,options));}

/** Common views for each building: every storey plan, two sections/elevations. */
export function createBimDrawingSet(input,{scale=100,cutHeight=1.2,allowEmptyViews=false}={}){
  if(typeof allowEmptyViews!=='boolean')throw new TypeError('是否保留空视图缺项须为布尔值');
  const p=normalizeBuildingProject(input),requests=[];
  for(const level of p.levels)requests.push({kind:'plan',levelId:level.id,scale,cutHeight});
  for(const building of p.buildings){const level=p.levels.find(l=>l.buildingId===building.id);if(!level)continue;for(const kind of ['section','elevation'])for(const axis of ['x','y'])requests.push({kind,levelId:level.id,axis,scale});}
  const files=[],sheets=[],omittedViews=[];
  for(const request of requests){
    let view;
    try { view=createBimDrawingView(p,request); }
    catch(error){
      if(!allowEmptyViews||!(error instanceof EmptyDrawingView))throw error;
      omittedViews.push({...error.request,reason:'empty-view'});
      continue;
    }
    const stem=buildingDrawingFileId(view.id),svg=stem+'.svg',dxf=stem+'.dxf';files.push({name:svg,content:svgFor(view)},{name:dxf,content:dxfFor(view)});sheets.push({id:view.id,title:view.title,view:view.view,scale:view.layout.scale,scaleAdjusted:view.layout.scaleAdjusted,paper:'A3',svg,dxf,objectIds:view.objects,primitiveCount:view.primitives.length,bounds:view.bounds});}
  // Keep the original coordination views. Add linked detail sheets so that
  // small spaces never depend on the abbreviated label in the overview.
  if(p.bim?.authoring?.rooms.length){
    for(const view of roomKeyPlans(p,listBimObjects(p),scale,buildingProjectKey(p))){
      const stem=buildingDrawingFileId(view.id),svg=stem+'.svg',dxf=stem+'.dxf';
      files.push({name:svg,content:roomPlanSVG(view,xml)},{name:dxf,content:dxfFor(view)});
      sheets.push({id:view.id,title:view.title,view:view.view,scale:view.layout.scale,
        scaleAdjusted:view.layout.scaleAdjusted,paper:'A3',svg,dxf,objectIds:view.objects,
        primitiveCount:view.primitives.length,bounds:view.bounds,roomRegister:view.register});
    }
  }
  const index={format:'tensorarchitect-bim-drawings',schemaVersion:1,projectId:p.id,projectRevision:p.revision,units:'mm',worldUnits:'m',projection:'wireframe-no-hidden-line-removal',...(omittedViews.length?{omittedViews}:{}),notes:['SVG 按所列实际比例在 A3 纸上以 100% 打印；DXF 是 1:1 毫米模型空间。','粗线对应真实剖切，投影保留可追溯的原生构件 ID，未执行隐藏线消除。','协调模型不包含完整施工节点或专业签审。'],sheets};files.push({name:'BIM-drawings-index.json',content:JSON.stringify(index,null,2)+'\n'});const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+xml(p.name)+' · 图册</title><style>@page{size:A3 landscape;margin:0}body{margin:0;background:#e7ece8;font-family:Arial,sans-serif}.toolbar{padding:16px}.sheet{width:420mm;height:297mm;margin:12px auto;background:white;break-after:page}.sheet svg{display:block;width:420mm;height:297mm}@media print{body{background:white}.toolbar{display:none}.sheet{margin:0}}</style><div class="toolbar"><button onclick="window.print()">打印 / 保存 PDF</button> A3 横向，实际大小 100%，关闭页眉页脚。模型修订 '+p.revision+'；图册为协调交付，专业审签未完成。'+(omittedViews.length?'预设视图中有 '+omittedViews.length+' 项未截取到实体，详见图纸索引。':'')+'</div>'+sheets.map(sheet=>'<section class="sheet">'+files.find(f=>f.name===sheet.svg).content+'</section>').join('')+'</html>';files.push({name:'BIM-drawing-book.html',content:html});return {files,index,sheets,html};
}
