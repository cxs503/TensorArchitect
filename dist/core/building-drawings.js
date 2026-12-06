/** Measured coordination drawings from the canonical rectangular building model.
 * CAD coordinates are millimetres. SVG coordinates are physical paper millimetres.
 * This module shares wall/slab subtraction with the IFC/OBJ writer; it does not
 * infer construction details, door operation, statutory approval or surveyed data.
 */
import {normalizeBuildingProject} from './building-project.js';
import {deriveStairGeometry, subtractRectangles} from './building-stairs.js';

const EPS = 1e-8;
const MM = 1000;
const SIDES = ['south', 'north', 'east', 'west'];
const SIDE_NAMES = {south:'南', north:'北', east:'东', west:'西'};
const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 5000, 10000, 20000, 50000, 100000];
export const BUILDING_DRAWING_VERSION = 1;
export const BUILDING_DRAWING_PAPER = Object.freeze({name:'A3', widthMm:420, heightMm:297});
export const BUILDING_DRAWING_LIMITATIONS = Object.freeze([
  '建筑协调图纸；矩形正交几何、简化门窗填充板，不含门扇开启方向、构造节点、材料做法或专业签审。',
  '总图采用项目场地原点；平面采用建筑局部 x/y；立面和剖面的竖向坐标为项目绝对标高。CAD 长度单位为 mm。',
  '平面按图头声明的楼面以上切高绘制真实墙体截面；高于切面的洞口用虚线，低墙及低于切面的洞口为投影。',
  '立面表达建筑外包矩形边界上的正投影，近侧边界遮挡后方对象；内退外墙、背景物体与透视效果不在此投影范围。',
  '剖面只绘制实际与声明平面相交的墙、板、门窗填充板、梯段和平台；不推断剖切后方的投影或基础。',
  '尺寸为由当前几何生成的 CAD 线和文字，非关联 DIMENSION；在 CAD 中另行编辑后须重新复核尺寸。',
  'SVG 与图册按 A3 物理尺寸和各页标注比例生成；打印须采用实际大小 100%，关闭适应页面和浏览器页眉页脚。',
]);

const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const number = value => {
  if (!Number.isFinite(value)) throw new TypeError('图纸包含非有限几何值。');
  return String(Number(value.toFixed(8)));
};
const cleanText = value => String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ');
const caption = (value, limit=95) => { const s=cleanText(value); return s.length>limit?s.slice(0,limit-1)+'…':s; };
const mapById = items => new Map(items.map(item => [item.id, item]));

/** Reversible compact encoding, preserving ordinary IDs and bounded CAD XDATA. */
export function buildingDrawingFileId(id) {
  const value=String(id);
  if(/^[A-Za-z0-9-]+$/.test(value))return value;
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits=0,available=0,encoded='';
  for(const byte of new TextEncoder().encode(value)) {
    bits=(bits<<8)|byte;available+=8;
    while(available>=6){available-=6;encoded+=alphabet[(bits>>>available)&63];}
  }
  if(available)encoded+=alphabet[(bits<<(6-available))&63];
  return 'id_'+encoded;
}

/** Compact per-instance marks; stable source IDs remain in CAD XDATA and the CSV. */
export function buildingOpeningMarks(project) {
  const counters={door:0,window:0},marks={};
  for(const opening of [...project.openings].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)) {
    marks[opening.id]=(opening.kind==='door'?'D':'W')+String(++counters[opening.kind]).padStart(3,'0');
  }
  return marks;
}

// Shared geometric definitions used by drawing, OBJ and IFC export.
export function wallFrame(wall) {
  const dx=wall.x2-wall.x1, dy=wall.y2-wall.y1, length=Math.hypot(dx,dy);
  return {length, ux:dx/length, uy:dy/length};
}
export function wallPoint(wall, u, v=0) {
  const {ux,uy}=wallFrame(wall);
  return [wall.x1+ux*u-uy*v, wall.y1+uy*u+ux*v];
}
export function wallMaterialCells(wall, openings) {
  const length=wallFrame(wall).length;
  const us=[...new Set([0,length,...openings.flatMap(o=>[o.offset,o.offset+o.width])])].sort((a,b)=>a-b);
  const zs=[...new Set([0,wall.height,...openings.flatMap(o=>[o.sill,o.sill+o.height])])].sort((a,b)=>a-b);
  const cells=[];
  for(let i=0;i<us.length-1;i++) for(let j=0;j<zs.length-1;j++) {
    const u0=us[i],u1=us[i+1],z0=zs[j],z1=zs[j+1],uc=(u0+u1)/2,zc=(z0+z1)/2;
    if(u1-u0<EPS||z1-z0<EPS||openings.some(o=>uc>o.offset-EPS&&uc<o.offset+o.width+EPS&&zc>o.sill-EPS&&zc<o.sill+o.height+EPS)) continue;
    cells.push({u0,u1,z0,z1});
  }
  return cells;
}
export function buildingSlabDefinitions(project) {
  const tops=new Map(project.buildings.map(b=>[b.id,project.levels.filter(l=>l.buildingId===b.id).sort((a,b)=>(b.elevation+b.height)-(a.elevation+a.height))[0]?.id]));
  return project.levels.map(l=>({id:'slab-'+l.id,levelId:l.id,buildingId:l.buildingId,elevation:l.elevation+l.height-l.slabThickness,thickness:l.slabThickness,kind:tops.get(l.buildingId)===l.id?'roof':'floor'})).filter(s=>!project.bim?.suppressedDerivedIds?.includes(s.id));
}
export function buildingSlabCells(ctx, slab) {
  const b=ctx.buildings.get(slab.buildingId);
  return subtractRectangles({x:0,y:0,width:b.width,depth:b.depth},ctx.stairs.openings.filter(o=>o.slabId===slab.id));
}

function context(input) {
  const project=normalizeBuildingProject(input);
  return {project,buildings:mapById(project.buildings),levels:mapById(project.levels),walls:mapById(project.walls),stairs:deriveStairGeometry(project)};
}
function boxForWall(wall, cell) {
  const points=[wallPoint(wall,cell.u0,-wall.thickness/2),wallPoint(wall,cell.u1,wall.thickness/2)];
  return {x:Math.min(...points.map(p=>p[0])),y:Math.min(...points.map(p=>p[1])),width:Math.abs(points[1][0]-points[0][0]),depth:Math.abs(points[1][1]-points[0][1])};
}
function fullWallBox(wall) { return boxForWall(wall,{u0:0,u1:wallFrame(wall).length}); }
function openingBox(wall, opening, thickness=wall.thickness) {
  return boxForWall({...wall,thickness},{u0:opening.offset,u1:opening.offset+opening.width});
}
function touchesPlane(box, axis, position) {
  const lo=axis==='x'?box.x:box.y, hi=lo+(axis==='x'?box.width:box.depth);
  return position>=lo-EPS&&position<=hi+EPS;
}
function boundaryPlane(building,side) {
  return {axis:['east','west'].includes(side)?'x':'y',position:side==='east'?building.width:side==='north'?building.depth:0};
}
function facingOpening(wall,building,side) {
  const horizontal=Math.abs(wall.y2-wall.y1)<EPS;
  if(horizontal!==['south','north'].includes(side))return false;
  const plane=boundaryPlane(building,side);
  return touchesPlane(fullWallBox(wall),plane.axis,plane.position);
}
function optionsForView(ctx, options={}) {
  const kind=options.kind??'site';
  if(!['site','plan','elevation','section'].includes(kind))throw new RangeError('图纸种类须为 site、plan、elevation 或 section。');
  const cutHeight=options.cutHeight??1.2;
  if(!Number.isFinite(cutHeight)||cutHeight<=0||cutHeight>20)throw new RangeError('平面切高须大于 0 且不超过 20 m。');
  const result={kind,cutHeight};
  if(kind==='site')return result;
  const level=kind==='plan'?ctx.levels.get(options.levelId??ctx.project.levels[0]?.id):null;
  if(kind==='plan'&&!level)throw new RangeError('没有对应的出图楼层。');
  const building=ctx.buildings.get(level?.buildingId??options.buildingId??ctx.project.buildings[0]?.id);
  if(!building)throw new RangeError('没有对应的出图建筑。');
  result.buildingId=building.id;
  if(level)result.levelId=level.id;
  if(kind==='elevation') {
    result.side=options.side??'south';
    if(!SIDES.includes(result.side))throw new RangeError('立面方向无效。');
  }
  if(kind==='section') {
    result.axis=options.axis??'y';
    if(!['x','y'].includes(result.axis))throw new RangeError('剖切轴须为 x 或 y。');
    const limit=result.axis==='x'?building.width:building.depth;
    result.position=options.position??limit/2;
    if(!Number.isFinite(result.position)||result.position<0||result.position>limit)throw new RangeError('剖切位置须在建筑局部范围内。');
  }
  return result;
}
function defaultSections(ctx, building) {
  const flight=ctx.stairs.stairs.find(s=>s.buildingId===building.id)?.flights[0]?.boxes[0];
  return [{kind:'section',buildingId:building.id,axis:'x',position:flight?flight.x+flight.width/2:building.width/2},
    {kind:'section',buildingId:building.id,axis:'y',position:building.depth/2}];
}
function viewId(view) {
  if(view.kind==='site')return 'site-plan';
  if(view.kind==='plan')return 'plan-'+buildingDrawingFileId(view.levelId);
  if(view.kind==='elevation')return 'elevation-'+buildingDrawingFileId(view.buildingId)+'-'+view.side;
  return 'section-'+buildingDrawingFileId(view.buildingId)+'-'+view.axis;
}

const LAYERS={
  TA_SITE:{color:8,stroke:'#65766a',width:.25}, TA_BUILDING:{color:3,stroke:'#375b4b',width:.35},
  TA_WALL_CUT:{color:7,stroke:'#1c3433',fill:'#41514d',width:.35}, TA_WALL_VIEW:{color:7,stroke:'#526a60',fill:'#e7e9e3',width:.22},
  TA_OPENING:{color:4,stroke:'#1c6475',fill:'#e6f3f5',width:.25}, TA_OVERHEAD:{color:8,stroke:'#69777a',dash:true,width:.18},
  TA_SPACE:{color:8,stroke:'#b1bdb3',width:.13}, TA_SLAB:{color:8,stroke:'#47594f',fill:'#b9c5ba',width:.25},
  TA_STAIR:{color:30,stroke:'#89603f',fill:'#f0e2d2',width:.18}, TA_VOID:{color:1,stroke:'#89603f',dash:true,width:.22},
  TA_SECTION:{color:1,stroke:'#9e523b',dash:true,width:.25}, TA_DIMENSION:{color:2,stroke:'#405d56',width:.15},
  TA_LEVEL:{color:3,stroke:'#61796e',dash:true,width:.15}, TA_TEXT:{color:7,stroke:'#243d36',width:.15},
};

function deriveView(ctx, rawOptions={}) {
  const p=ctx.project,view=optionsForView(ctx,rawOptions),building=ctx.buildings.get(view.buildingId),level=ctx.levels.get(view.levelId);
  const id=viewId(view),primitives=[],diagnostics=[],openingMarks=buildingOpeningMarks(p);
  const add=(type,points,layer,objectId,role,extra={})=>{
    const entity={id:id+':e'+String(primitives.length+1).padStart(5,'0'),type,points:points.map(pt=>pt.slice(0,2).map(v=>v*MM)),layer,objectId,role,buildingId:view.buildingId??'',levelId:view.levelId??'',...extra};
    if(entity.points.some(pt=>pt.some(v=>!Number.isFinite(v))))throw new TypeError('图纸几何无效。');
    primitives.push(entity);return entity;
  };
  const poly=(points,layer,objectId,role,extra={})=>add('polyline',points,layer,objectId,role,{closed:true,...extra});
  const rect=(x,y,w,h,layer,objectId,role,extra={})=>poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],layer,objectId,role,extra);
  const line=(a,b,layer,objectId,role,extra={})=>add('line',[a,b],layer,objectId,role,extra);
  const text=(x,y,value,objectId,role='label',extra={})=>add('text',[[x,y]],'TA_TEXT',objectId,role,{text:cleanText(value),paperHeight:2.2,...extra});
  const dim=(x1,y1,x2,y2,offset,objectId,role)=>{
    const horizontal=Math.abs(y2-y1)<EPS;
    const a=horizontal?[x1,y1+offset]:[x1+offset,y1],b=horizontal?[x2,y2+offset]:[x2+offset,y2];
    const measure=Math.hypot(x2-x1,y2-y1)*MM,tick=Math.max(.04,Math.abs(offset)*.09);
    const meta={measurementMm:measure,dimensionAxis:horizontal?'x':'y',dimensionRole:role};
    line([x1,y1],a,'TA_DIMENSION',objectId,'dimension-extension',meta);line([x2,y2],b,'TA_DIMENSION',objectId,'dimension-extension',meta);
    line(a,b,'TA_DIMENSION',objectId,'dimension-line',meta);
    for(const [x,y]of[a,b])line([x-tick,y-tick],[x+tick,y+tick],'TA_DIMENSION',objectId,'dimension-tick',meta);
    text((a[0]+b[0])/2,(a[1]+b[1])/2,number(measure),objectId,'dimension-text',{...meta,paperHeight:2.4,rotation:horizontal?0:90,paperOffsetY:-1.2});
  };
  let title='',subtitle='',status='generated';
  if(view.kind==='site') {
    title='总平面';subtitle='场地原点 (0, 0) · 用户退界 · 项目北向 '+number(p.site.northDegrees)+'°';
    rect(0,0,p.site.width,p.site.depth,'TA_SITE',p.site.id,'site-boundary');
    const s=p.site.setbacks;
    rect(s.west,s.south,p.site.width-s.west-s.east,p.site.depth-s.south-s.north,'TA_OVERHEAD',p.site.id,'user-setback');
    for(const b of p.buildings) {
      rect(b.x,b.y,b.width,b.depth,'TA_BUILDING',b.id,'building-footprint',{buildingId:b.id});
      text(b.x+b.width/2,b.y+b.depth/2,b.name+' · '+b.id,b.id,'building-label',{buildingId:b.id,maxWidthMm:b.width*MM*.9});
      if(!p.levels.some(l=>l.buildingId===b.id))text(b.x+b.width/2,b.y+b.depth/2,'尚无楼层',b.id,'missing-levels',{buildingId:b.id,paperOffsetY:3.2});
    }
    const length=Math.min(p.site.width,p.site.depth)*.1,angle=p.site.northDegrees*Math.PI/180,origin=[p.site.width*.9,p.site.depth*.83];
    const end=[origin[0]+Math.sin(angle)*length,origin[1]+Math.cos(angle)*length];
    line(origin,end,'TA_TEXT',p.site.id,'north-arrow');text(...end,'N',p.site.id,'north-label',{paperOffsetY:-1.6});
    dim(0,0,p.site.width,0,-Math.max(1,p.site.depth*.06),p.site.id,'overall-width');
    dim(0,0,0,p.site.depth,-Math.max(1,p.site.width*.06),p.site.id,'overall-depth');
  } else if(view.kind==='plan') {
    title=building.name+' · '+level.name+' 平面';subtitle='楼面 '+number(level.elevation*MM)+' mm · 切高 +'+number(view.cutHeight*MM)+' mm · 建筑局部坐标';
    rect(0,0,building.width,building.depth,'TA_OVERHEAD',building.id,'building-envelope');
    for(const s of p.spaces.filter(s=>s.levelId===level.id)) {
      rect(s.x,s.y,s.width,s.depth,'TA_SPACE',s.id,'space-boundary');
      text(s.x+s.width/2,s.y+s.depth/2,s.name,s.id,'space-label',{maxWidthMm:s.width*MM*.9});
      text(s.x+s.width/2,s.y+s.depth/2,s.id+' · '+number(Math.round(s.width*s.depth*100)/100)+' m²',s.id,'space-area',{paperOffsetY:3,maxWidthMm:s.width*MM*.9});
    }
    for(const w of p.walls.filter(w=>w.levelId===level.id)) {
      if(w.height<=view.cutHeight+EPS) {
        const r=fullWallBox(w);rect(r.x,r.y,r.width,r.depth,'TA_OVERHEAD',w.id,'wall-below-cut');
      } else for(const cell of wallMaterialCells(w,p.openings.filter(o=>o.wallId===w.id)).filter(c=>view.cutHeight>=c.z0-EPS&&view.cutHeight<c.z1-EPS)) {
        const r=boxForWall(w,cell);rect(r.x,r.y,r.width,r.depth,'TA_WALL_CUT',w.id,'wall-cut');
      }
    }
    for(const o of p.openings) {
      const w=ctx.walls.get(o.wallId);if(w.levelId!==level.id)continue;
      const state=o.sill>view.cutHeight+EPS?'overhead':o.sill+o.height<=view.cutHeight+EPS?'below':'cut';
      const r=openingBox(w,o),layer=state==='cut'?'TA_OPENING':'TA_OVERHEAD';
      rect(r.x,r.y,r.width,r.depth,layer,o.id,'opening-'+state,{hostId:w.id,openingKind:o.kind});
      const [x,y]=wallPoint(w,o.offset+o.width/2);
      text(x,y,openingMarks[o.id]+' '+number(o.width*MM)+'×'+number(o.height*MM),o.id,'opening-label',{paperHeight:2.2,paperOffsetY:-2,hostId:w.id});
    }
    for(const stair of ctx.stairs.stairs.filter(s=>s.fromLevelId===level.id||s.toLevelId===level.id)) {
      for(const f of stair.flights) {
        for(const step of f.boxes)rect(step.x,step.y,step.width,step.depth,'TA_STAIR',f.id,'stair-tread',{stairId:stair.id,stepIndex:step.stepIndex,levelId:stair.fromLevelId});
        line(f.start,f.end,'TA_STAIR',f.id,'stair-direction',{stairId:stair.id,levelId:stair.fromLevelId});text(f.end[0],f.end[1],'UP',f.id,'stair-direction-label',{paperOffsetY:-2,levelId:stair.fromLevelId});
      }
      for(const landing of stair.landings)rect(landing.x,landing.y,landing.width,landing.depth,'TA_STAIR',landing.id,'stair-landing',{stairId:stair.id,levelId:stair.fromLevelId});
      if(stair.toLevelId===level.id) { const h=stair.opening;rect(h.x,h.y,h.width,h.depth,'TA_VOID',h.id,'slab-opening',{stairId:stair.id,levelId:stair.fromLevelId}); }
    }
    for(const section of defaultSections(ctx,building)) {
      const name=section.axis==='x'?'A—A':'B—B';
      const a=section.axis==='x'?[section.position,0]:[0,section.position],b=section.axis==='x'?[section.position,building.depth]:[building.width,section.position];
      line(a,b,'TA_SECTION',building.id,'section-marker',{sectionAxis:section.axis,sectionPositionMm:section.position*MM});
      text(...b,name,building.id,'section-marker-label',{paperOffsetY:-2.5});
    }
    dim(0,0,building.width,0,-Math.max(.7,building.depth*.06),building.id,'overall-width');
    dim(0,0,0,building.depth,-Math.max(.7,building.width*.05),building.id,'overall-depth');
  } else {
    const levels=p.levels.filter(l=>l.buildingId===building.id);
    const top=levels.length?Math.max(...levels.map(l=>l.elevation+l.height)):0,z0=Math.min(0,...levels.map(l=>l.elevation));
    const elevation=view.kind==='elevation',horizontal=elevation?['south','north'].includes(view.side):view.axis==='y';
    const span=horizontal?building.width:building.depth,reverse=elevation&&['north','east'].includes(view.side);
    const u=(x,y)=>reverse?span-(horizontal?x:y):(horizontal?x:y);
    const plane=elevation?boundaryPlane(building,view.side):{axis:view.axis,position:view.position};
    title=building.name+' · '+(elevation?SIDE_NAMES[view.side]+'立面':(view.axis==='x'?'A—A':'B—B')+' 剖面');
    subtitle=elevation?'外边界正投影 · 后方及内退构件省略 · 标高相对项目零点':('剖切 '+view.axis+' = '+number(view.position*MM)+' mm · 建筑局部坐标 · 后方投影省略');
    if(!levels.length) {
      status='no-levels';diagnostics.push({code:'no-levels',buildingId:building.id,message:'该建筑尚无楼层，保留空图和失败项目检查。'});
      text(span/2,0,'尚无可出图楼层；请完成该建筑后重新出图。',building.id,'missing-levels',{paperHeight:3});
      rect(0,-.4,span,.8,'TA_OVERHEAD',building.id,'empty-building-reference');
    }
    const projectRect=(box,z,height,layer,objectId,role,extra={})=>{
      if(!touchesPlane(box,plane.axis,plane.position))return;
      const a=u(box.x,box.y),b=u(box.x+box.width,box.y+box.depth);
      rect(Math.min(a,b),z,Math.abs(b-a),height,layer,objectId,role,extra);
    };
    for(const w of p.walls) {
      const l=ctx.levels.get(w.levelId);if(l.buildingId!==building.id||(elevation&&w.kind!=='external'))continue;
      for(const cell of wallMaterialCells(w,p.openings.filter(o=>o.wallId===w.id)))projectRect(boxForWall(w,cell),l.elevation+cell.z0,cell.z1-cell.z0,elevation?'TA_WALL_VIEW':'TA_WALL_CUT',w.id,elevation?'wall-elevation':'wall-section',{levelId:l.id});
    }
    for(const slab of buildingSlabDefinitions(p).filter(s=>s.buildingId===building.id))for(const c of buildingSlabCells(ctx,slab))projectRect(c,slab.elevation,slab.thickness,'TA_SLAB',slab.id,elevation?'slab-elevation':'slab-section',{levelId:slab.levelId});
    for(const o of p.openings) {
      const w=ctx.walls.get(o.wallId),l=ctx.levels.get(w.levelId);if(l.buildingId!==building.id)continue;
      if(elevation) {
        if(w.kind!=='external'||!facingOpening(w,building,view.side))continue;
        const a=wallPoint(w,o.offset),b=wallPoint(w,o.offset+o.width),left=Math.min(u(...a),u(...b));
        rect(left,l.elevation+o.sill,o.width,o.height,'TA_OPENING',o.id,'opening-elevation',{levelId:l.id,hostId:w.id,openingKind:o.kind});
        text(left+o.width/2,l.elevation+o.sill+o.height/2,openingMarks[o.id]+' '+number(o.width*MM)+'×'+number(o.height*MM),o.id,'opening-label',{paperHeight:2.2,levelId:l.id,hostId:w.id,maxWidthMm:o.width*MM*.94});
      } else projectRect(openingBox(w,o,Math.min(.05,w.thickness/4)),l.elevation+o.sill,o.height,'TA_OPENING',o.id,'opening-section',{levelId:l.id,hostId:w.id,openingKind:o.kind});
    }
    if(!elevation)for(const stair of ctx.stairs.stairs.filter(s=>s.buildingId===building.id)) {
      for(const f of stair.flights)for(const part of f.boxes)projectRect(part,part.z,part.height,'TA_STAIR',f.id,'stair-section',{levelId:stair.fromLevelId,stairId:stair.id,stepIndex:part.stepIndex});
      for(const part of stair.landings)projectRect(part,part.z,part.height,'TA_STAIR',part.id,'landing-section',{levelId:stair.fromLevelId,stairId:stair.id});
    }
    for(const l of levels) {
      line([0,l.elevation],[span,l.elevation],'TA_LEVEL',l.id,'level-line',{levelId:l.id});
      text(span,l.elevation,l.name+' '+number(l.elevation*MM)+' mm',l.id,'level-label',{levelId:l.id,anchor:'start',paperOffsetX:1.5,paperOffsetY:-.8});
    }
    dim(0,z0,span,z0,-Math.max(.7,(top-z0)*.08),building.id,'overall-width');
    if(levels.length)dim(0,z0,0,top,-Math.max(.7,span*.05),building.id,'overall-height');
  }
  const points=primitives.flatMap(e=>e.points);
  const bounds={minX:Math.min(0,...points.map(pt=>pt[0])),minY:Math.min(0,...points.map(pt=>pt[1])),maxX:Math.max(MM,...points.map(pt=>pt[0])),maxY:Math.max(MM,...points.map(pt=>pt[1]))};
  return {id,view,title,subtitle,status,diagnostics,units:'mm',bounds,primitives,projectId:p.id,revision:p.revision};
}

/** Structured view geometry, useful for measured previews and independent readers. */
export function createBuildingDrawingView(project, options={}) { return deriveView(context(project),options); }

function layout(view, options={}) {
  if(options.paper&&options.paper!=='A3')throw new RangeError('当前图册支持 A3 横向纸张。');
  const preferred=options.preferredScale??100;
  if(!Number.isFinite(preferred)||preferred<1||preferred>1000000)throw new RangeError('首选比例分母须为 1–1000000。');
  // Reserve a physical margin around geometry for notes, labels and line weights.
  const viewport={x:23,y:39,width:335,height:204};
  const extentX=view.bounds.maxX-view.bounds.minX,extentY=view.bounds.maxY-view.bounds.minY;
  const required=Math.max(extentX/viewport.width,extentY/viewport.height,preferred);
  const scale=SCALES.find(v=>v>=required-EPS)??Math.ceil(required/100000)*100000;
  const originX=viewport.x+(viewport.width-extentX/scale)/2-view.bounds.minX/scale;
  const originY=viewport.y+(viewport.height-extentY/scale)/2+view.bounds.maxY/scale;
  return {paper:{...BUILDING_DRAWING_PAPER},scale,preferredScale:preferred,scaleAdjusted:Math.abs(scale-preferred)>EPS,viewport,originX,originY};
}
function primitiveStyle(entity) {
  const layer=LAYERS[entity.layer];
  const noFill=entity.role.startsWith('opening-')&&entity.role!=='opening-elevation'&&entity.role!=='opening-section';
  const materialCell=['wall-cut','wall-elevation','wall-section','slab-elevation','slab-section'].includes(entity.role);
  // Filled material cells must not invent visible facade panel joints.
  return {stroke:materialCell?'none':layer.stroke,fill:entity.closed&&!noFill?(layer.fill??'none'):'none',width:layer.width,dash:layer.dash};
}

const CONTOUR_ROLES=new Set(['wall-cut','wall-elevation','wall-section','slab-elevation','slab-section']);
/** Exterior/void boundary only; rectangle subdivisions do not become CAD joints. */
function materialContours(rectangles) {
  const result=[];
  for(const axis of [0,1]) {
    const cross=1-axis,coordinates=[...new Set(rectangles.flatMap(r=>[r[axis],r[axis+2]]))].sort((a,b)=>a-b);
    for(let i=0;i<coordinates.length;i++) {
      const coordinate=coordinates[i],left=i?(coordinates[i-1]+coordinate)/2:coordinate-1,right=i+1<coordinates.length?(coordinate+coordinates[i+1])/2:coordinate+1;
      const candidates=rectangles.filter(r=>(r[axis]<left&&left<r[axis+2])||(r[axis]<right&&right<r[axis+2]));
      const cuts=[...new Set(candidates.flatMap(r=>[r[cross],r[cross+2]]))].sort((a,b)=>a-b);
      let start=null,end=null;
      const flush=()=>{if(start===null)return;result.push(axis===0?[[coordinate,start],[coordinate,end]]:[[start,coordinate],[end,coordinate]]);start=null;};
      for(let j=0;j<cuts.length-1;j++) {
        const a=cuts[j],b=cuts[j+1],mid=(a+b)/2;
        const inside=point=>candidates.some(r=>r[axis]<point&&point<r[axis+2]&&r[cross]<mid&&mid<r[cross+2]);
        if(inside(left)!==inside(right)){if(start===null)start=a;end=b;}else flush();
      }
      flush();
    }
  }
  return result;
}
function cadPrimitives(view) {
  const groups=new Map(),ordinary=[];
  for(const entity of view.primitives) {
    if(!CONTOUR_ROLES.has(entity.role)){ordinary.push(entity);continue;}
    const key=entity.role+'\0'+entity.objectId;
    if(!groups.has(key))groups.set(key,{source:entity,rectangles:[]});
    const xs=entity.points.map(p=>p[0]),ys=entity.points.map(p=>p[1]);
    groups.get(key).rectangles.push([Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)].map(v=>Number(v.toFixed(8))));
  }
  for(const {source,rectangles}of groups.values())materialContours(rectangles).forEach((points,i)=>ordinary.push({...source,type:'line',closed:false,points,id:source.id+':c'+(i+1)}));
  return ordinary;
}
function svgFor(view, settings, sheetNumber, total, projectName) {
  const {scale,originX,originY}=settings;
  const X=x=>originX+x/scale,Y=y=>originY-y/scale;
  let body='';
  for(const e of view.primitives) {
    const attrs=' data-entity-id="'+xml(e.id)+'" data-object-id="'+xml(e.objectId)+'" data-role="'+xml(e.role)+'" data-layer="'+e.layer+'"'+(e.levelId?' data-level-id="'+xml(e.levelId)+'"':'')+(e.hostId?' data-host-id="'+xml(e.hostId)+'"':'');
    if(e.type==='text') {
      const maxSize=e.maxWidthMm?Math.max(.85,(e.maxWidthMm/scale)/Math.max(cleanText(e.text).length*.65,1)):e.paperHeight;
      const size=Math.min(e.paperHeight,maxSize),x=X(e.points[0][0])+(e.paperOffsetX??0),y=Y(e.points[0][1])+(e.paperOffsetY??0);
      const available=e.anchor==='start'?Math.max(12,402-x):Math.max(12,Math.min(x-14,402-x)*2);
      const visible=e.role==='dimension-text'?e.text:caption(e.text,Math.max(8,Math.floor(Math.min(available,e.maxWidthMm?e.maxWidthMm/scale:available)/(size*.65))));
      body+='<text x="'+number(x)+'" y="'+number(y)+'" font-size="'+number(size)+'" text-anchor="'+(e.anchor==='start'?'start':'middle')+'"'+(e.rotation?' transform="rotate('+number(-e.rotation)+' '+number(x)+' '+number(y)+')"':'')+attrs+'>'+xml(visible)+'</text>';
    } else {
      const s=primitiveStyle(e),points=e.points.map(pt=>number(X(pt[0]))+','+number(Y(pt[1]))).join(' ');
      body+='<'+(e.closed?'polygon':'polyline')+' points="'+points+'" fill="'+s.fill+'" stroke="'+s.stroke+'" stroke-width="'+number(s.width)+'"'+(s.dash?' stroke-dasharray="1.5 1"':'')+attrs+'/>';
    }
  }
  const scaleLength=20*scale,scaleLabel=number(scaleLength/1000)+' m';
  const note=settings.scaleAdjusted?'首选 1:'+number(settings.preferredScale)+'；按图幅调整为 1:'+number(scale):'按首选比例出图';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297" role="img" aria-label="'+xml(view.title)+'" data-drawing-id="'+xml(view.id)+'" data-units="mm" data-scale="'+number(scale)+'" data-origin-x-mm="'+number(originX)+'" data-origin-y-mm="'+number(originY)+'" data-kind="'+view.view.kind+'"'+(view.view.levelId?' data-level-id="'+xml(view.view.levelId)+'"':'')+'>'+
    '<title>'+xml(projectName+' · '+view.title)+'</title><style>text{font-family:Arial,"Noto Sans SC",sans-serif;fill:#203b33}polygon,polyline{stroke-linejoin:round}</style>'+
    '<rect x="0" y="0" width="420" height="297" fill="white"/><rect x="10" y="10" width="400" height="277" fill="none" stroke="#344f43" stroke-width=".25"/>'+
    '<text x="16" y="20" font-size="5">'+xml(caption(projectName,62))+'</text><text x="16" y="28" font-size="4">'+xml(caption(view.title,80))+'</text><text x="16" y="34" font-size="2.5">'+xml(caption(view.subtitle,120))+'</text>'+
    '<g id="model-geometry">'+body+'</g>'+
    '<line x1="16" y1="255" x2="404" y2="255" stroke="#344f43" stroke-width=".2"/>'+
    '<text x="16" y="261" font-size="2.5">尺寸 mm；面积 m² · '+xml(note)+' · 实际大小 100% 打印</text>'+
    '<text x="16" y="267" font-size="2.2">'+xml(caption(view.view.kind==='plan'?'切高以上洞口及低墙虚线表达；楼梯为已派生的踏步/平台；门扇开启方向尚未设计。':view.view.kind==='elevation'?'外包矩形边界正投影；近侧边界遮挡后方对象；内退外墙和背景物体省略。':view.view.kind==='section'?'仅绘制实际与声明平面相交的构件；不推断基础、剖切后方投影或构造节点。':'场地和退界为当前项目输入，尚未核实法定规划边界及测绘坐标。',160))+'</text>'+
    '<text x="16" y="274" font-size="2.2">建筑协调草案 · 尺寸非 CAD 关联标注 · 未经专业签审 · TensorArchitect</text>'+
    '<text x="16" y="282" font-size="2.5">'+xml(view.id)+' · 版本 '+view.revision+' · 第 '+sheetNumber+' / '+total+' 页</text>'+
    '<text x="326" y="261" font-size="3.2" data-role="sheet-scale">1:'+number(scale)+' · A3</text>'+
    '<path d="M350 272v-2h20v2M360 270v2" fill="none" stroke="#243d36" stroke-width=".3"/><text x="350" y="277" font-size="2.2">0</text><text x="370" y="277" text-anchor="end" font-size="2.2">'+scaleLabel+'</text></svg>\n';
}

function dxfFor(view, settings) {
  const rows=[],pair=(code,value)=>rows.push(String(code),String(value));
  let handle=0x30;
  const h=()=>((handle++).toString(16).toUpperCase());
  const table=(name,id,count)=>{pair(0,'TABLE');pair(2,name);pair(5,id);pair(330,'0');pair(100,'AcDbSymbolTable');pair(70,count);};
  pair(0,'SECTION');pair(2,'HEADER');pair(9,'$ACADVER');pair(1,'AC1021');pair(9,'$INSUNITS');pair(70,4);pair(9,'$MEASUREMENT');pair(70,1);pair(9,'$LUNITS');pair(70,2);pair(9,'$LUPREC');pair(70,3);pair(9,'$LTSCALE');pair(40,number(settings.scale/100));pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'TABLES');
  table('LTYPE','1',2);
  for(const [name,pattern] of [['CONTINUOUS',[]],['DASHED',[150,-75]]]) {
    pair(0,'LTYPE');pair(5,h());pair(330,'1');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbLinetypeTableRecord');pair(2,name);pair(70,0);pair(3,name);pair(72,65);pair(73,pattern.length);pair(40,pattern.reduce((a,b)=>a+Math.abs(b),0));
    for(const p of pattern){pair(49,p);pair(74,0);}
  }
  pair(0,'ENDTAB');table('LAYER','2',Object.keys(LAYERS).length+1);
  for(const [name,l]of [['0',{color:7}],...Object.entries(LAYERS)]) {
    pair(0,'LAYER');pair(5,h());pair(330,'2');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbLayerTableRecord');pair(2,name);pair(70,0);pair(62,l.color);pair(6,l.dash?'DASHED':'CONTINUOUS');
  }
  pair(0,'ENDTAB');table('STYLE','3',1);pair(0,'STYLE');pair(5,h());pair(330,'3');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbTextStyleTableRecord');pair(2,'STANDARD');pair(70,0);pair(40,0);pair(41,1);pair(50,0);pair(71,0);pair(42,2.5);pair(3,'txt');pair(4,'');pair(0,'ENDTAB');
  table('APPID','4',1);pair(0,'APPID');pair(5,h());pair(330,'4');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbRegAppTableRecord');pair(2,'TA_BUILDING');pair(70,0);pair(0,'ENDTAB');
  table('BLOCK_RECORD','5',2);
  for(const [id,name]of[['10','*Model_Space'],['11','*Paper_Space']]){pair(0,'BLOCK_RECORD');pair(5,id);pair(330,'5');pair(100,'AcDbSymbolTableRecord');pair(100,'AcDbBlockTableRecord');pair(2,name);pair(70,0);}
  pair(0,'ENDTAB');pair(0,'ENDSEC');pair(0,'SECTION');pair(2,'BLOCKS');
  for(const [id,name]of[['10','*Model_Space'],['11','*Paper_Space']]) {
    pair(0,'BLOCK');pair(5,h());pair(330,id);pair(100,'AcDbEntity');pair(8,'0');pair(100,'AcDbBlockBegin');pair(2,name);pair(70,0);pair(10,0);pair(20,0);pair(30,0);pair(3,name);pair(1,'');
    pair(0,'ENDBLK');pair(5,h());pair(330,id);pair(100,'AcDbEntity');pair(8,'0');pair(100,'AcDbBlockEnd');
  }
  pair(0,'ENDSEC');pair(0,'SECTION');pair(2,'ENTITIES');
  const annotations=[view.title,view.subtitle,'模型空间 1:1 mm · 建议出图 1:'+number(settings.scale)+' · 非关联标注 · 协调草案，未经专业签审'].map((text,i)=>({id:view.id+':header'+i,type:'text',points:[[view.bounds.minX,view.bounds.maxY+(12-i*4)*settings.scale]],layer:'TA_TEXT',objectId:view.projectId,role:['drawing-title','drawing-subtitle','drawing-note'][i],buildingId:view.view.buildingId??'',levelId:view.view.levelId??'',paperHeight:2.5,anchor:'start',text}));
  for(const e of [...cadPrimitives(view),...annotations]) {
    const kind=e.type==='text'?'TEXT':e.type==='line'?'LINE':'LWPOLYLINE';pair(0,kind);pair(5,h());pair(330,'10');pair(100,'AcDbEntity');pair(8,e.layer);
    if(kind==='LWPOLYLINE') {
      pair(100,'AcDbPolyline');pair(90,e.points.length);pair(70,e.closed?1:0);
      for(const [x,y]of e.points){pair(10,number(x));pair(20,number(y));}
    } else if(kind==='LINE') {
      pair(100,'AcDbLine');pair(10,number(e.points[0][0]));pair(20,number(e.points[0][1]));pair(30,0);pair(11,number(e.points[1][0]));pair(21,number(e.points[1][1]));pair(31,0);
    } else {
      const x=e.points[0][0]+(e.paperOffsetX??0)*settings.scale,y=e.points[0][1]-(e.paperOffsetY??0)*settings.scale;
      pair(100,'AcDbText');pair(10,number(x));pair(20,number(y));pair(30,0);pair(40,number(e.paperHeight*settings.scale));pair(1,e.text);pair(50,e.rotation??0);pair(7,'STANDARD');pair(72,e.anchor==='start'?0:1);pair(11,number(x));pair(21,number(y));pair(31,0);pair(100,'AcDbText');pair(73,0);
    }
    pair(1001,'TA_BUILDING');
    for(const [key,value]of Object.entries({entityId:e.id,objectId:e.objectId,role:e.role,viewId:view.id,projectId:view.projectId,buildingId:e.buildingId,levelId:e.levelId,hostId:e.hostId??''})) {
      const s=key+'='+value;if(s.length>255)throw new RangeError('CAD 对象关联标识超长。');pair(1000,s);
    }
  }
  pair(0,'ENDSEC');pair(0,'EOF');return rows.join('\n')+'\n';
}

/** Real editable CAD entities, model-space millimetres, with source object XDATA. */
export function exportBuildingDXF(project, options={}) {
  const view=deriveView(context(project),options);return dxfFor(view,layout(view,options));
}
export function exportBuildingDrawingSVG(project, options={}) {
  const ctx=context(project),view=deriveView(ctx,options);return svgFor(view,layout(view,options),1,1,ctx.project.name);
}

/** One A3 page per view; larger views select a declared fitting standard scale. */
export function createBuildingDrawingSet(project, options={}) {
  const ctx=context(project),p=ctx.project,cutHeight=options.cutHeight??1.2;
  const views=[{kind:'site'},...p.levels.map(l=>({kind:'plan',levelId:l.id,cutHeight})),...p.buildings.flatMap(b=>[...SIDES.map(side=>({kind:'elevation',buildingId:b.id,side})),...defaultSections(ctx,b)])].map(v=>deriveView(ctx,v));
  const sheets=views.map((view,i)=>{
    const settings=layout(view,options);
    return {...view,...settings,sheetNumber:i+1,filename:view.id+'.svg',dxfFilename:view.id+'.dxf',svg:svgFor(view,settings,i+1,views.length,p.name),dxf:dxfFor(view,settings)};
  });
  const index={schemaVersion:BUILDING_DRAWING_VERSION,kind:'tensorarchitect-building-drawings',projectId:p.id,revision:p.revision,units:'mm',paper:{...BUILDING_DRAWING_PAPER},stage:'coordination-draft',engineeringApproved:false,cutHeightMm:cutHeight*MM,openingMarks:buildingOpeningMarks(p),limitations:[...BUILDING_DRAWING_LIMITATIONS],sheets:sheets.map(({id,view,title,subtitle,status,diagnostics,filename,dxfFilename,scale,preferredScale,scaleAdjusted,sheetNumber,originX,originY,viewport,bounds})=>({id,view,title,subtitle,status,diagnostics,filename,dxfFilename,scale,preferredScale,scaleAdjusted,sheetNumber,originX,originY,viewport,bounds}))};
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+xml(p.name)+' · 协调图册</title><style>@page{size:A3 landscape;margin:0}*{box-sizing:border-box}body{margin:0;background:#e5e9e4;font-family:Arial,sans-serif}.toolbar{max-width:1100px;margin:18px auto;padding:20px;background:white;line-height:1.6}.toolbar button{padding:9px 16px;cursor:pointer}.sheet{width:420mm;height:297mm;margin:14px auto;background:white;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}.sheet svg{display:block;width:420mm;height:297mm}table{border-collapse:collapse}td,th{border:1px solid #ccd4cd;padding:6px 10px;text-align:left}@media print{body{background:white}.toolbar{display:none}.sheet{margin:0}}</style></head><body><header class="toolbar"><h1>'+xml(p.name)+' · 建筑协调图册</h1><p>共 '+sheets.length+' 页，A3 横向。每页保持标注比例。打印请选择“实际大小 / 100%”，关闭适应页面及页眉页脚；可保存为 PDF。CAD 下载文件采用毫米单位。</p><button onclick="window.print()">打印 / 保存 PDF</button><p>版本 '+p.revision+' · 未经专业签审。空建筑保留未完成图页，不能视作完成出图。</p><table><thead><tr><th>页</th><th>图纸</th><th>比例</th><th>状态</th></tr></thead><tbody>'+sheets.map(s=>'<tr><td>'+s.sheetNumber+'</td><td>'+xml(s.title)+'</td><td>1:'+number(s.scale)+(s.scaleAdjusted?'（由 1:'+number(s.preferredScale)+' 调整）':'')+'</td><td>'+(s.status==='generated'?'已生成协调图':'尚无楼层')+'</td></tr>').join('')+'</tbody></table><ul>'+BUILDING_DRAWING_LIMITATIONS.map(s=>'<li>'+xml(s)+'</li>').join('')+'</ul></header><main>'+sheets.map(s=>'<section class="sheet" data-sheet-id="'+xml(s.id)+'">'+s.svg+'</section>').join('')+'</main></body></html>\n';
  return {schemaVersion:BUILDING_DRAWING_VERSION,units:'mm',projectId:p.id,revision:p.revision,sheets,html,index};
}
