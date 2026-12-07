/** Architectural authoring contract and geometry. SI metres, stable semantic IDs.
 * Pure module: deliberately no project/model/IO imports. Hosted objects are derived
 * from nodes, grids, level heights and type construction, never cached as truth.
 */
import {normalizeBimGeometry,elementGeometry,boxPart,geometryBounds} from './bim-geometry.js';
import {deriveStairGeometry} from './building-stairs.js';
const EPS=1e-8;
const obj=(v,l)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(l+' 必须是普通对象');return v;};
const keys=(v,a,l)=>{obj(v,l);for(const k of Object.keys(v))if(!a.includes(k))throw new TypeError(l+' 含未知字段 '+k);};
const num=(v,l,min=-10000,max=10000)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(l+' 超出有限范围 '+min+' 至 '+max);return Object.is(v,-0)?0:v;};
const text=(v,l,max=200)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw new TypeError(l+' 文本无效');return v.trim();};
const id=(v,l)=>{const s=text(v,l,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['__proto__','constructor','prototype'].includes(s))throw new TypeError(l+' ID 无效');return s;};
const array=(v,l,max=2000)=>{if(!Array.isArray(v)||v.length>max)throw new RangeError(l+' 数组超限');return v;};
const bool=(v,l)=>{if(typeof v!=='boolean')throw new TypeError(l+' 须为布尔值');return v;};
const choice=(v,a,l)=>{if(!a.includes(v))throw new RangeError(l+' 不在支持范围');return v;};
const ref=(v,map,l,optional=false)=>{if(optional&&v==null)return null;const k=id(v,l);if(!map.has(k))throw new RangeError(l+' 引用不存在 '+k);return k;};
const length=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const area=r=>r.reduce((s,p,i)=>{const q=r[(i+1)%r.length];return s+p[0]*q[1]-q[0]*p[1];},0)/2;
const deep=v=>structuredClone(v);
export const AUTHORING_COLLECTIONS=Object.freeze(['grids','nodes','walls','openings','rooms','slabs','constraints']);
export const emptyAuthoringData=()=>({schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]});

export function normalizeConstruction(input,materials,category){
  if(input==null)return null;
  keys(input,['layers'],'构造做法');if(!['wall','slab','roof'].includes(category))throw new RangeError('做法层仅适用于墙、楼板和屋面类型');
  const layers=array(input.layers,'做法层',24).map((v,i)=>{keys(v,['name','materialId','thickness','function'],'做法层');return {name:text(v.name,'做法层名称'),materialId:ref(v.materialId,materials,'做法层材料'),thickness:num(v.thickness,'做法层厚度',.001,1.5),function:choice(v.function??'structure',['structure','substrate','insulation','finish','membrane'],'做法层功能')};});
  const thickness=layers.reduce((s,l)=>s+l.thickness,0);if(!layers.length||thickness>2)throw new RangeError('总做法厚度须为 0 至 2 m');return {layers};
}
export function normalizeOpeningParameters(input,category){
  if(input==null)return null;if(!['door','window'].includes(category))throw new RangeError('门窗参数仅适用于门窗类型');
  keys(input,['width','height','frameWidth','frameDepth','panelThickness','operation'],'门窗类型参数');
  const p={width:num(input.width,'门窗类型宽',.2,20),height:num(input.height,'门窗类型高',.2,20),frameWidth:num(input.frameWidth??.05,'框宽',.005,.5),frameDepth:num(input.frameDepth??.08,'框深',.01,.6),panelThickness:num(input.panelThickness??(category==='window'?.012:.04),'玻璃或门扇厚',.001,.2),operation:choice(input.operation??'fixed',['fixed','single-swing','double-swing','sliding'],'开启方式')};
  if(p.frameWidth*2>=Math.min(p.width,p.height)||p.panelThickness>p.frameDepth)throw new RangeError('门窗框/扇尺寸矛盾');return p;
}
export function authoringObjectRefs(project){
  const a=project.bim?.authoring;if(!a)return [];const levels=new Map(project.levels.map(l=>[l.id,l])),walls=new Map(a.walls.map(w=>[w.id,w]));
  return [...a.walls.map(w=>({...w,category:'wall'})),...a.openings.map(o=>({...o,category:o.kind,levelId:walls.get(o.wallId)?.levelId})),...a.rooms.map(r=>({...r,category:'space'})),...a.slabs].map(v=>({...v,id:v.id,name:v.name,category:v.category,levelId:v.levelId,buildingId:levels.get(v.levelId)?.buildingId,locked:v.locked,source:'authoring',hostId:v.wallId??null}));
}
export function authoringWallFrame(wall,authoring){
  const a=authoring.nodes.find(n=>n.id===wall.startNodeId),b=authoring.nodes.find(n=>n.id===wall.endNodeId);if(!a||!b)throw new RangeError('墙端点引用不存在');
  const span=Math.hypot(b.x-a.x,b.y-a.y);if(span<.05)throw new RangeError('墙段长度不得小于 50 mm');return {a:[a.x,a.y],b:[b.x,b.y],length:span,ux:(b.x-a.x)/span,uy:(b.y-a.y)/span};
}
export function authoringClearHeight(project,levelId){
  const level=project.levels.find(l=>l.id===levelId),slabs=(project.bim?.authoring?.slabs??[]).filter(s=>s.levelId===levelId&&s.attachment==='level-top');
  if(slabs.length===1){const slab=slabs[0],type=project.bim.types.find(t=>t.id===(project.bim.assignments?.find(a=>a.objectId===slab.id)?.typeId??slab.typeId)),layers=type?.construction?.layers,thickness=layers?.length?layers.reduce((s,l)=>s+l.thickness,0):slab.thickness;return level.height-thickness;}
  return level.height-level.slabThickness;
}
export function authoringWallDimensions(wall,project){
  const level=project.levels.find(l=>l.id===wall.levelId),type=project.bim?.types.find(t=>t.id===(project.bim.assignments?.find(a=>a.objectId===wall.id)?.typeId??wall.typeId)),layers=type?.construction?.layers??[];
  return {height:wall.heightMode==='level'?authoringClearHeight(project,wall.levelId):wall.height,thickness:layers.length?layers.reduce((s,l)=>s+l.thickness,0):wall.thickness,layers};
}
export function authoringOpeningDimensions(opening,wall,project){
  const type=project.bim?.types.find(t=>t.id===(project.bim.assignments?.find(a=>a.objectId===opening.id)?.typeId??opening.typeId)),parameters=type?.parameters,frame=authoringWallFrame(wall,project.bim.authoring),width=parameters?.width??opening.width,height=parameters?.height??opening.height;
  const offset=opening.anchor==='end'?frame.length-opening.offset-width:opening.anchor==='ratio'?opening.offset*(frame.length-width):opening.offset;
  return {width,height,offset,sill:opening.sill,frameWidth:parameters?.frameWidth??.05,frameDepth:parameters?.frameDepth??Math.min(.08,authoringWallDimensions(wall,project).thickness),panelThickness:parameters?.panelThickness??(opening.kind==='window'?.012:.04),operation:parameters?.operation??'fixed'};
}
function lineIntersect(a,u,b,v){const det=u[0]*v[1]-u[1]*v[0];if(Math.abs(det)<1e-9)throw new RangeError('房间相邻边平行或回折，无法求净边界');const d=[b[0]-a[0],b[1]-a[1]],t=(d[0]*v[1]-d[1]*v[0])/det;return [a[0]+t*u[0],a[1]+t*u[1]];}
function deriveBoundaryProfile(boundary,project,hole=false){
  const a=project.bim.authoring,lines=boundary.map(edge=>{const wall=a.walls.find(w=>w.id===edge.wallId),f=authoringWallFrame(wall,a),d=authoringWallDimensions(wall,project),start=edge.reverse?f.b:f.a,end=edge.reverse?f.a:f.b,u=edge.reverse?[-f.ux,-f.uy]:[f.ux,f.uy];return {start,end,u,p:[start[0]-u[1]*d.thickness/2,start[1]+u[0]*d.thickness/2]};});
  for(let i=0;i<lines.length;i++)if(length(lines[i].end,lines[(i+1)%lines.length].start)>EPS)throw new RangeError('房间墙环必须首尾相连');
  if((area(lines.map(l=>l.start))>EPS)===hole)throw new RangeError(hole?'空间内洞墙环须顺时针':'房间外墙环须逆时针，reverse 可反转墙');
  const profile=lines.map((line,i)=>{const previous=lines[(i+lines.length-1)%lines.length],point=lineIntersect(previous.p,previous.u,line.p,line.u);if(length(point,line.start)>Math.max(2,10*length(line.start,line.end)))throw new RangeError('房间墙交角过小，净边界求交超限');return point;});
  return profile;
}
export function deriveRoomProfile(room,project){return room.boundary?.length?deriveBoundaryProfile(room.boundary,project):room.profile;}
export function deriveRoomHoles(room,project){return room.holeBoundaries?.length?[...room.holeBoundaries.map(boundary=>deriveBoundaryProfile(boundary,project,true)),...(room.extraHoles??[])]:room.holes;}
function normalizeProfile(v,label){const g=normalizeBimGeometry({kind:'extrusion',profile:v.profile,holes:v.holes??[],z:0,height:1});return {profile:g.profile,holes:g.holes};}
export function normalizeAuthoringData(input,project,bim=project.bim,reservedIds){
  keys(input,['schemaVersion',...AUTHORING_COLLECTIONS],'建筑创作');if(input.schemaVersion!==1)throw new RangeError('建筑创作 schemaVersion 必须为 1');
  const allIds=new Set(reservedIds??[project.id,project.site.id,...['buildings','levels','spaces','walls','openings','program'].flatMap(k=>(project[k]??[]).map(v=>v.id)),...['materials','types','systems','elements'].flatMap(k=>(bim[k]??[]).map(v=>v.id))]);
  const named=(v,l)=>{const out={id:id(v.id,l+' ID'),name:text(v.name??v.id,l+' 名称')};if(allIds.has(out.id))throw new RangeError('创作对象 ID 重复 '+out.id);allIds.add(out.id);return out;};
  const buildings=new Map(project.buildings.map(v=>[v.id,v])),levels=new Map(project.levels.map(v=>[v.id,v])),types=new Map(bim.types.map(v=>[v.id,v])),materials=new Map(bim.materials.map(v=>[v.id,v]));
  const meta=(v,category)=>{const typeId=ref(v.typeId,types,'创作类型',true),type=types.get(typeId);if(type&&type.category!==category)throw new RangeError('创作构件与类型类别不一致');return {typeId,materialId:ref(v.materialId,materials,'创作材料',true),locked:bool(v.locked??false,'创作锁定'),phase:choice(v.phase??'new',['new','existing','demolished'],'创作阶段')};};
  const out=emptyAuthoringData(),ctx={...project,bim:{...bim,authoring:out}};out.slabs=array(input.slabs??[],'自由楼板',500);
  out.grids=array(input.grids??[],'轴网',200).map(v=>{keys(v,['id','name','buildingId','axis','position'],'轴网');return {...named(v,'轴网'),buildingId:ref(v.buildingId,buildings,'轴网建筑'),axis:choice(v.axis,['x','y'],'轴向'),position:num(v.position,'轴网坐标')};});
  const grids=new Map(out.grids.map(v=>[v.id,v]));
  out.nodes=array(input.nodes??[],'控制节点',2400).map(v=>{keys(v,['id','name','buildingId','x','y','gridXId','gridYId','locked'],'控制节点');const buildingId=ref(v.buildingId,buildings,'节点建筑'),gridXId=ref(v.gridXId,grids,'X 轴网',true),gridYId=ref(v.gridYId,grids,'Y 轴网',true),gx=grids.get(gridXId),gy=grids.get(gridYId);if(gx&&(gx.axis!=='x'||gx.buildingId!==buildingId)||gy&&(gy.axis!=='y'||gy.buildingId!==buildingId))throw new RangeError('节点轴网方向或建筑不匹配');return {...named(v,'控制节点'),buildingId,x:gx?.position??num(v.x,'节点 x'),y:gy?.position??num(v.y,'节点 y'),gridXId,gridYId,locked:bool(v.locked??false,'节点锁定')};});
  const nodes=new Map(out.nodes.map(v=>[v.id,v]));
  out.walls=array(input.walls??[],'自由墙',1200).map(v=>{keys(v,['id','name','levelId','startNodeId','endNodeId','thickness','heightMode','height','typeId','materialId','kind','locked','phase'],'自由墙');const levelId=ref(v.levelId,levels,'墙楼层'),startNodeId=ref(v.startNodeId,nodes,'墙起点'),endNodeId=ref(v.endNodeId,nodes,'墙终点'),buildingId=levels.get(levelId).buildingId;if(nodes.get(startNodeId).buildingId!==buildingId||nodes.get(endNodeId).buildingId!==buildingId)throw new RangeError('墙端点与楼层建筑不匹配');const w={...named(v,'自由墙'),levelId,startNodeId,endNodeId,thickness:num(v.thickness??.2,'墙厚',.02,2),heightMode:choice(v.heightMode??'level',['level','fixed'],'墙高模式'),height:num(v.height??3,'墙高',.2,30),kind:choice(v.kind??'external',['external','internal'],'墙类型'),...meta(v,'wall')};authoringWallFrame(w,out);const d=authoringWallDimensions(w,ctx),level=levels.get(levelId);if(d.height>authoringClearHeight(ctx,levelId)+EPS||d.height<.2)throw new RangeError('自由墙高度超出楼层净高');return w;});
  const walls=new Map(out.walls.map(v=>[v.id,v]));
  out.openings=array(input.openings??[],'自由门窗',1200).map(v=>{keys(v,['id','name','wallId','kind','anchor','offset','width','height','sill','typeId','materialId','locked','phase'],'自由门窗');const kind=choice(v.kind,['door','window'],'门窗类别'),wallId=ref(v.wallId,walls,'门窗宿主墙'),o={...named(v,'自由门窗'),wallId,kind,anchor:choice(v.anchor??'start',['start','end','ratio'],'门窗定位'),offset:num(v.offset??0,'门窗偏移',0,v.anchor==='ratio'?1:10000),width:num(v.width??1,'门窗宽',.2,20),height:num(v.height??2.1,'门窗高',.2,20),sill:num(v.sill??0,'窗台高',0,20),...meta(v,kind)},w=walls.get(wallId),d=authoringOpeningDimensions(o,w,ctx),wd=authoringWallDimensions(w,ctx),f=authoringWallFrame(w,out);if(d.offset<-EPS||d.offset+d.width>f.length+EPS||d.sill+d.height>wd.height+EPS)throw new RangeError('门窗 '+o.id+' 超出宿主墙');if(kind==='door'&&o.sill>EPS)throw new RangeError('门底须与楼面齐平');if(d.frameWidth*2>=Math.min(d.width,d.height)||d.frameDepth>wd.thickness+EPS)throw new RangeError('门窗框尺寸与洞口/宿主墙不一致');return o;});
  for(let i=0;i<out.openings.length;i++)for(let j=0;j<i;j++){const a=out.openings[i],b=out.openings[j];if(a.wallId!==b.wallId)continue;const wa=walls.get(a.wallId),x=authoringOpeningDimensions(a,wa,ctx),y=authoringOpeningDimensions(b,wa,ctx);if(Math.min(x.offset+x.width,y.offset+y.width)-Math.max(x.offset,y.offset)>EPS&&Math.min(x.sill+x.height,y.sill+y.height)-Math.max(x.sill,y.sill)>EPS)throw new RangeError('门窗洞口重叠 '+a.id+' / '+b.id);}
  out.rooms=array(input.rooms??[],'自由空间',500).map(v=>{keys(v,['id','name','levelId','kind','profile','holes','boundary','holeBoundaries','extraHoles','typeId','materialId','locked','phase'],'自由空间');const levelId=ref(v.levelId,levels,'空间楼层'),boundary=array(v.boundary??[],'空间墙环',256).map(e=>{keys(e,['wallId','reverse'],'空间墙边');const wallId=ref(e.wallId,walls,'空间墙边');if(walls.get(wallId).levelId!==levelId)throw new RangeError('空间墙环必须位于同一楼层');return {wallId,reverse:bool(e.reverse??false,'墙边反转')};});if(boundary.length&&boundary.length<3)throw new RangeError('空间墙环至少 3 条边');const r={...named(v,'自由空间'),levelId,kind:choice(v.kind??'other',['office','meeting','lobby','service','circulation','stair','lift','residential','storage','other'],'空间用途'),boundary,holeBoundaries:array(v.holeBoundaries??[],'空间内洞墙环',32).map(ring=>{const edges=array(ring,'空间内洞墙环',256).map(e=>{keys(e,['wallId','reverse'],'空间内洞边');const wallId=ref(e.wallId,walls,'空间内洞墙');if(walls.get(wallId).levelId!==levelId)throw new RangeError('空间内洞墙必须位于同一楼层');return {wallId,reverse:bool(e.reverse??false,'内洞墙反转')};});if(edges.length<3)throw new RangeError('空间内洞墙环至少 3 条边');return edges;}),profile:v.profile??[],holes:v.holes??[],extraHoles:array(v.extraHoles??[],'独立空间内洞',32),...meta(v,'space')};if(boundary.length)r.profile=deriveRoomProfile(r,ctx);if(r.holeBoundaries.length)r.holes=deriveRoomHoles(r,ctx);Object.assign(r,normalizeProfile(r,'空间'));return r;});
  out.slabs=array(input.slabs??[],'自由楼板',500).map(v=>{keys(v,['id','name','levelId','category','profile','holes','nodeIds','holeNodeIds','z','attachment','thickness','typeId','materialId','locked','phase','replacesDerivedId'],'自由楼板');const levelId=ref(v.levelId,levels,'板楼层'),category=choice(v.category??'slab',['slab','roof'],'板类别'),buildingId=levels.get(levelId).buildingId,nodesFor=(values,l)=>array(values??[],l,256).map(n=>{const k=ref(n,nodes,l);if(nodes.get(k).buildingId!==buildingId)throw new RangeError('板节点与楼层建筑不一致');return k;}),nodeIds=nodesFor(v.nodeIds,'板边界节点'),holeNodeIds=array(v.holeNodeIds??[],'板洞节点环',32).map(h=>nodesFor(h,'板洞节点'));if(nodeIds.length&&nodeIds.length<3||holeNodeIds.some(h=>h.length<3))throw new RangeError('板轮廓须至少 3 个节点');const coords=ids=>ids.map(k=>[nodes.get(k).x,nodes.get(k).y]),g=normalizeProfile({profile:nodeIds.length?coords(nodeIds):v.profile,holes:holeNodeIds.length?holeNodeIds.map(coords):v.holes??[]});return {...named(v,'自由楼板'),levelId,category,...g,nodeIds,holeNodeIds,z:num(v.z??0,'板底标高',-100,500),attachment:choice(v.attachment??'fixed',['fixed','level-top','level-bottom'],'楼板标高关联'),thickness:num(v.thickness??.2,'板厚',.02,2),replacesDerivedId:v.replacesDerivedId==null?null:id(v.replacesDerivedId,'替换原生板'),...meta(v,category)};});
  const replacements=new Set();for(const slab of out.slabs)if(slab.replacesDerivedId){if(slab.replacesDerivedId!=='slab-'+slab.levelId||slab.attachment!=='level-top')throw new RangeError('替换楼板须引用同层原生板并关联楼层顶部');if(replacements.has(slab.replacesDerivedId))throw new RangeError('原生楼板被重复替换');replacements.add(slab.replacesDerivedId);}
  for(const slab of out.slabs)authoringSlabGeometry(slab,ctx);
  out.constraints=array(input.constraints??[],'几何约束',500).map(v=>{keys(v,['id','name','kind','wallIds','value','tolerance'],'几何约束');const c={...named(v,'几何约束'),kind:choice(v.kind,['length','horizontal','vertical','parallel','perpendicular'],'约束类型'),wallIds:array(v.wallIds,'约束墙',2).map(w=>ref(w,walls,'约束墙')),value:v.kind==='length'?num(v.value,'约束长度',.05,10000):null,tolerance:num(v.tolerance??1e-6,'约束误差',1e-9,.01)};if(c.wallIds.length!==(['parallel','perpendicular'].includes(c.kind)?2:1)||new Set(c.wallIds).size!==c.wallIds.length)throw new RangeError('约束墙数量不符');const frames=c.wallIds.map(k=>authoringWallFrame(walls.get(k),out)),[f,g]=frames,error=c.kind==='length'?Math.abs(f.length-c.value):c.kind==='horizontal'?Math.abs(f.b[1]-f.a[1]):c.kind==='vertical'?Math.abs(f.b[0]-f.a[0]):c.kind==='parallel'?Math.abs(f.ux*g.uy-f.uy*g.ux):Math.abs(f.ux*g.ux+f.uy*g.uy);if(error>c.tolerance)throw new RangeError('几何约束失败 '+c.id+'，误差 '+error);return c;});
  const count=out.walls.length+out.openings.length+out.rooms.length+out.slabs.length;if(count+(bim.elements?.length??0)+project.spaces.length+project.walls.length+project.openings.length>3600)throw new RangeError('创作与 BIM 构件合计超过 3600');
  return out;
}

function cellQ(cells){
  let volume=0,surface=0;for(const c of cells){const d=[c.u1-c.u0,c.v1-c.v0,c.z1-c.z0];volume+=d[0]*d[1]*d[2];surface+=2*(d[0]*d[1]+d[0]*d[2]+d[1]*d[2]);}
  const axes=[['u','v','z'],['v','u','z'],['z','u','v']];for(let i=0;i<cells.length;i++)for(let j=0;j<i;j++)for(const [axis,x,y] of axes){const a=cells[i],b=cells[j];if(Math.abs(a[axis+'0']-b[axis+'1'])<EPS||Math.abs(a[axis+'1']-b[axis+'0'])<EPS)surface-=2*Math.max(0,Math.min(a[x+'1'],b[x+'1'])-Math.max(a[x+'0'],b[x+'0']))*Math.max(0,Math.min(a[y+'1'],b[y+'1'])-Math.max(a[y+'0'],b[y+'0']));}
  return {netVolume:volume,surfaceArea:Math.max(0,surface)};
}
export function authoringWallCells(wall,project){
  const d=authoringWallDimensions(wall,project),f=authoringWallFrame(wall,project.bim.authoring),openings=project.bim.authoring.openings.filter(o=>o.wallId===wall.id).map(o=>authoringOpeningDimensions(o,wall,project)),us=[...new Set([0,f.length,...openings.flatMap(o=>[o.offset,o.offset+o.width])])].sort((a,b)=>a-b),zs=[...new Set([0,d.height,...openings.flatMap(o=>[o.sill,o.sill+o.height])])].sort((a,b)=>a-b),cells=[];
  if((us.length-1)*(zs.length-1)>5000)throw new RangeError('自由墙洞口分解超过 5000 单元');
  for(let i=0;i<us.length-1;i++)for(let j=0;j<zs.length-1;j++){const u=(us[i]+us[i+1])/2,z=(zs[j]+zs[j+1])/2;if(!openings.some(o=>u>o.offset-EPS&&u<o.offset+o.width+EPS&&z>o.sill-EPS&&z<o.sill+o.height+EPS))cells.push({u0:us[i],u1:us[i+1],v0:-d.thickness/2,v1:d.thickness/2,z0:zs[j],z1:zs[j+1]});}
  return cells;
}
function meshCells(cells,frame,origin){
  const transform=(u,v,z)=>[origin[0]+frame.a[0]+u*frame.ux-v*frame.uy,origin[1]+frame.a[1]+u*frame.uy+v*frame.ux,origin[2]+z];
  const parts=cells.map(c=>boxPart([[c.u0,c.v0,c.z0],[c.u1,c.v0,c.z0],[c.u1,c.v1,c.z0],[c.u0,c.v1,c.z0],[c.u0,c.v0,c.z1],[c.u1,c.v0,c.z1],[c.u1,c.v1,c.z1],[c.u0,c.v1,c.z1]].map(p=>transform(...p)))),vertices=parts.flatMap(p=>p.vertices),faces=parts.flatMap((p,i)=>p.faces.map(f=>f.map(n=>n+i*8)));
  return {vertices,faces,parts,bounds:geometryBounds(vertices),cells};
}
export function authoringSlabGeometry(slab,project){
  const level=project.levels.find(l=>l.id===slab.levelId),typeId=project.bim.assignments?.find(a=>a.objectId===slab.id)?.typeId??slab.typeId,type=project.bim.types.find(t=>t.id===typeId),layers=type?.construction?.layers??[],thickness=layers.length?layers.reduce((s,l)=>s+l.thickness,0):slab.thickness,z=slab.attachment==='level-top'?level.height-thickness:slab.attachment==='level-bottom'?-thickness:slab.z;
  const stairOpenings=slab.replacesDerivedId?deriveStairGeometry(project).openings.filter(o=>o.slabId===slab.id):[],stairHoles=stairOpenings.map(o=>[[o.x,o.y],[o.x+o.width,o.y],[o.x+o.width,o.y+o.depth],[o.x,o.y+o.depth]]),geometry=normalizeBimGeometry({kind:'extrusion',profile:slab.profile,holes:[...slab.holes,...stairHoles],z,height:thickness});
  return {geometry,baseHoles:slab.holes,stairOpenings,layers,thickness,z};
}
export function deriveAuthoringObjects(project){
  const a=project.bim?.authoring;if(!a)return [];const result=[],types=new Map(project.bim.types.map(t=>[t.id,t])),levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
  const context=v=>{const l=levels.get(v.levelId),b=buildings.get(l.buildingId);return {level:l,building:b,origin:[b.x,b.y,l.elevation]};};
  const push=(value,category,g,extra={})=>result.push({...value,category,ifcClass:({wall:'IfcWall',door:'IfcDoor',window:'IfcWindow',space:'IfcSpace',slab:'IfcSlab',roof:'IfcSlab'})[category],source:'authoring',buildingId:levels.get(value.levelId).buildingId,geometry:null,mesh:g,...extra});
  for(const wall of a.walls){const d=authoringWallDimensions(wall,project),f=authoringWallFrame(wall,a),cells=authoringWallCells(wall,project),g=meshCells(cells,f,context(wall).origin),q=cellQ(cells),netArea=q.netVolume/d.thickness;g.quantities={length:f.length,area:netArea,grossVolume:f.length*d.height*d.thickness,...q};push(wall,'wall',g,{frame:f,dimensions:d,materialLayers:d.layers.map(layer=>({...layer,netVolume:netArea*layer.thickness})),wallCells:cells});}
  for(const opening of a.openings){const wall=a.walls.find(w=>w.id===opening.wallId),frame=authoringWallFrame(wall,a),d=authoringOpeningDimensions(opening,wall,project),f=d.frameWidth,z=d.sill,x=d.offset,w=d.width,h=d.height,t=d.frameDepth,pt=d.panelThickness,cells=[{u0:x,u1:x+f,z0:z,z1:z+h,v0:-t/2,v1:t/2},{u0:x+w-f,u1:x+w,z0:z,z1:z+h,v0:-t/2,v1:t/2},{u0:x+f,u1:x+w-f,z0:z+h-f,z1:z+h,v0:-t/2,v1:t/2}],bottom=opening.kind==='window'?f:0;if(bottom)cells.push({u0:x+f,u1:x+w-f,z0:z,z1:z+f,v0:-t/2,v1:t/2});cells.push({u0:x+f,u1:x+w-f,z0:z+bottom,z1:z+h-f,v0:-pt/2,v1:pt/2});const item={...opening,levelId:wall.levelId},g=meshCells(cells,frame,context(item).origin);g.quantities={length:w,area:w*h,grossVolume:w*h*t,...cellQ(cells)};push(item,opening.kind,g,{hostId:wall.id,dimensions:d,wallCells:cells,frame});}
  for(const room of a.rooms){const {level}=context(room),profile=deriveRoomProfile(room,project),geometry={kind:'extrusion',profile,holes:room.holes,z:0,height:authoringClearHeight(project,room.levelId)},g=elementGeometry({levelId:room.levelId,geometry},project);g.quantities.area=g.quantities.netVolume/geometry.height;push(room,'space',g,{profile,holes:room.holes});}
  for(const slab of a.slabs){const {geometry,layers,thickness,z,baseHoles,stairOpenings}=authoringSlabGeometry(slab,project),g=elementGeometry({levelId:slab.levelId,geometry},project);push(slab,slab.category,g,{geometry,baseHoles,stairOpenings,materialLayers:layers.map(layer=>({...layer,netVolume:g.quantities.area*layer.thickness})),dimensions:{thickness,z}});}
  return result;
}
