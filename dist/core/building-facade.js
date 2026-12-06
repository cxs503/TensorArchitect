/** Explicit extraction from the building model into the retained facade physics workbench. */
import { normalizeBuildingProject, openingSegment, buildingProjectKey } from './building-project.js';
import { normalizeScene } from './facade-scene.js';
import { createFacadeProject } from './facade-io.js';

const SIDES={south:{name:'南侧',azimuth:180,u:[1,0],n:[0,-1]},north:{name:'北侧',azimuth:0,u:[-1,0],n:[0,1]},east:{name:'东侧',azimuth:90,u:[0,1],n:[1,0]},west:{name:'西侧',azimuth:270,u:[0,-1],n:[-1,0]}};
const EPS=1e-6;
const near=(a,b)=>Math.abs(a-b)<EPS;
function safeId(value,prefix){if(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value))return value;let h=0xcbf29ce484222325n;for(const c of value){h^=BigInt(c.codePointAt(0));h=BigInt.asUintN(64,h*0x100000001b3n);}return prefix+'-'+h.toString(16);}

export function createFacadeFromBuilding(input,options){
  const p=normalizeBuildingProject(input);
  if(!options||!options.location||!options.scenario||!Object.hasOwn(options,'glassSHGC'))throw new TypeError('提取立面前必须明确输入经纬度、时区、设计日工况和玻璃 SHGC；不自动采用验证样例的物理参数。');
  if(typeof options.glassSHGC!=='number'||!Number.isFinite(options.glassSHGC)||options.glassSHGC<0||options.glassSHGC>1)throw new TypeError('玻璃 SHGC 必须为 0–1 的有限数值。');
  const b=p.buildings.find(v=>v.id===options.buildingId),side=SIDES[options.side];
  if(!b||!side)throw new RangeError('请选择实际建筑及南/北/东/西侧立面。');
  const levels=p.levels.filter(l=>l.buildingId===b.id),byLevel=new Map(levels.map(l=>[l.id,l]));
  if(!levels.length)throw new RangeError('选中建筑没有楼层，不能提取立面。');
  const base=Math.min(...levels.map(l=>l.elevation)),top=Math.max(...levels.map(l=>l.elevation+l.height));
  const horizontal=['south','north'].includes(options.side),width=horizontal?b.width:b.depth;
  const originPlan=options.side==='south'?[b.x,b.y]:options.side==='north'?[b.x+b.width,b.y+b.depth]:options.side==='east'?[b.x+b.width,b.y]:[b.x,b.y+b.depth];
  const angle=p.site.northDegrees*Math.PI/180;
  const world=([x,y],z)=>({x:x*Math.cos(angle)-y*Math.sin(angle),y:z,z:x*Math.sin(angle)+y*Math.cos(angle)});
  const exteriorWall=w=>w.kind==='external'&&byLevel.has(w.levelId)&&(options.side==='south'?near(w.y1,w.y2)&&near(w.y1-w.thickness/2,0):options.side==='north'?near(w.y1,w.y2)&&near(w.y1+w.thickness/2,b.depth):options.side==='east'?near(w.x1,w.x2)&&near(w.x1+w.thickness/2,b.width):near(w.x1,w.x2)&&near(w.x1-w.thickness/2,0));
  const walls=new Map(p.walls.filter(exteriorWall).map(w=>[w.id,w]));
  const windows=p.openings.filter(o=>o.kind==='window'&&walls.has(o.wallId)).sort((a,c)=>a.id.localeCompare(c.id)).map(o=>{
    const w=walls.get(o.wallId),l=byLevel.get(w.levelId),s=openingSegment(w,o),loX=Math.min(s.x1,s.x2),hiX=Math.max(s.x1,s.x2),loY=Math.min(s.y1,s.y2),hiY=Math.max(s.y1,s.y2);
    const u=options.side==='south'?loX:options.side==='north'?b.width-hiX:options.side==='east'?loY:b.depth-hiY;
    return {id:safeId(o.id,'BW'),name:(o.id+' · '+o.name).slice(0,160),u,v:l.elevation-base+o.sill,width:o.width,height:o.height,glassSHGC:options.glassSHGC,overhang:0,leftFin:0,rightFin:0,locked:o.locked||w.locked||l.locked||b.locked};
  });
  if(!windows.length)throw new RangeError('该侧实际外墙上没有窗洞；不能虚构窗户来启动立面分析。');
  if(windows.length>48)throw new RangeError('该侧超过当前立面专项的 48 窗上限，请按可核对的子范围进行专项研究。');
  const obstacles=[];
  for(const other of p.buildings.filter(v=>v.id!==b.id)){
    const ls=p.levels.filter(l=>l.buildingId===other.id);if(!ls.length)continue;
    const points=[[other.x,other.y],[other.x+other.width,other.y],[other.x,other.y+other.depth],[other.x+other.width,other.y+other.depth]].map(([x,y])=>{const dx=x-originPlan[0],dy=y-originPlan[1];return {u:dx*side.u[0]+dy*side.u[1],n:dx*side.n[0]+dy*side.n[1]};});
    const minN=Math.min(...points.map(q=>q.n)),maxN=Math.max(...points.map(q=>q.n));if(maxN<=EPS)continue;
    if(minN<.001)throw new RangeError('周边建筑 '+other.id+' 跨越或过于接近选定立面平面，当前专项箱体格式不能无损表达；请先核对场地范围。');
    const minU=Math.min(...points.map(q=>q.u)),maxU=Math.max(...points.map(q=>q.u)),lower=Math.min(...ls.map(l=>l.elevation)),upper=Math.max(...ls.map(l=>l.elevation+l.height));
    obstacles.push({id:safeId('CTX-'+other.id,'CTX'),name:other.name,u:minU,v:lower-base,n:minN,width:maxU-minU,height:upper-lower,depth:maxN-minN});
  }
  const facadeId=safeId('F-'+b.id+'-'+options.side,'F');
  const scene=normalizeScene({format:'tensorarchitect-facade-scene',schemaVersion:2,id:safeId(p.id+'-'+b.id+'-'+options.side,'SC'),name:(p.name+' · '+side.name+'立面').slice(0,160),revision:p.revision,units:'m',
    facade:{id:facadeId,name:side.name+'立面',width,height:top-base,azimuth:(side.azimuth-p.site.northDegrees+360)%360,origin:world(originPlan,base)},
    location:structuredClone(options.location),scenario:structuredClone(options.scenario),windows,obstacles,
    constraints:{maxProjection:2,minSkyView:.35,catalogue:[0,.3,.6,.9,1.2,1.5,1.8,2]},
    provenance:{kind:'building-model-extraction',reference:`${p.id} / ${b.id} / revision ${p.revision} / ${buildingProjectKey(p)}`,
      note:'窗洞和前方建筑箱体由建筑项目提取。经纬度、工况及SHGC由操作者提供；统一SHGC需逐窗核对。门视为不透明，墙厚/窗洞凹入和地形未进入旧专项；初始遮阳为0，研究筛选阈值为默认值，需按项目调整。此文件为独立专项快照，不会自动回写建筑项目。',geometryReviewed:false}});
  return createFacadeProject(scene);
}
