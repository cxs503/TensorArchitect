/** Building viewer. Metric geometry comes from the saved project; view state is not model data. */
import {buildingMesh} from './core/building-io.js';
import {deriveStairGeometry,subtractRectangles} from './core/building-stairs.js';
const RAD = Math.PI / 180;
const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
const finite = n => Number.isFinite(n) ? n : 0;
const label = n => Number(n.toFixed(2)).toString();
export const SPACE_COLOURS = Object.freeze({office:'#dbe7e3',meeting:'#e5dfd1',lobby:'#d5e6eb',service:'#dfdfe5',circulation:'#f1ead8',stair:'#e6d5ca',lift:'#dbcfdc',residential:'#e5dfd2',storage:'#d9dddc',other:'#e2e5e0'});
const inside = (p,poly) => {let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)hit=!hit;}return hit;};
const distance = (p,a,b) => {const dx=b.x-a.x,dy=b.y-a.y,t=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);};
function rectangle(x,y,w,d,z=0){return [[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]];}
function box(x,y,z,w,d,h,meta){const p=rectangle(x,y,w,d,z),t=rectangle(x,y,w,d,z+h);return [{points:t,...meta,tone:1},{points:[p[0],p[1],t[1],t[0]],...meta,tone:.86},{points:[p[1],p[2],t[2],t[1]],...meta,tone:.93},{points:[p[2],p[3],t[3],t[2]],...meta,tone:.82},{points:[p[3],p[0],t[0],t[3]],...meta,tone:.9}];}
function tint(hex,tone){const m=/^#([\da-f]{6})$/i.exec(hex||'');if(!m)return hex||'#d8d6ce';const n=parseInt(m[1],16);return '#'+[n>>16,n>>8&255,n&255].map(v=>Math.round(v*tone).toString(16).padStart(2,'0')).join('');}

/** Actual shared model faces, with an explicit horizontal viewing cut only when requested. */
export function buildingViewFaces(project,{levelId,cutaway=false}={}){
  const p=project,selected=p.levels.find(l=>l.id===levelId)||p.levels[0],surfaces=[],mesh=buildingMesh(p),cut=cutaway?selected.elevation+1.2:Infinity;
  const clip=points=>{if(!Number.isFinite(cut))return points;const out=[];for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],ai=a[2]<=cut+1e-9,bi=b[2]<=cut+1e-9;if(ai)out.push(a);if(ai!==bi){const t=(cut-a[2])/(b[2]-a[2]);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),cut]);}}return out;};
  surfaces.push({points:rectangle(0,0,p.site.width,p.site.depth,-.05),fill:'#e3e9df',kind:'site',id:p.site.id,tone:1});
  for(const f of mesh.faces){const points=clip(f.indices.map(i=>mesh.vertices[i]));if(points.length<3)continue;let kind,id,fill;if(f.kind==='wall'){kind='walls';id=f.objectId;fill=p.appearance.wall;}else if(f.kind==='door'||f.kind==='window'){kind='openings';id=f.objectId;fill=f.kind==='window'?p.appearance.glazing:p.appearance.accent;}else if(f.kind==='stair-flight'||f.kind==='stair-landing'){kind='spaces';id=f.spaceId;fill='#bc936d';}else{kind='levels';id=f.objectId.slice(5);fill=p.appearance.roof;}const horizontal=points.every(v=>Math.abs(v[2]-points[0][2])<1e-8),xPlane=points.every(v=>Math.abs(v[0]-points[0][0])<1e-8);surfaces.push({points,fill,kind,id,meshKind:f.kind,stairId:f.stairId,tone:horizontal?1:xPlane?.88:.94,alpha:f.kind==='window'?.75:1});}
  for(const space of p.spaces){const level=p.levels.find(l=>l.id===space.levelId),b=p.buildings.find(b=>b.id===level.buildingId);if(level.elevation>cut)continue;const holes=mesh.stairs.openings.filter(o=>o.upperLevelId===level.id);for(const cell of subtractRectangles(space,holes))surfaces.push({points:rectangle(b.x+cell.x,b.y+cell.y,cell.width,cell.depth,level.elevation+.012),fill:SPACE_COLOURS[space.kind]||SPACE_COLOURS.other,kind:'spaces',id:space.id,tone:1});}
  return surfaces;
}

export function projectBuildingFaces(surfaces,site,{width,height,yaw=-35*RAD,pitch=33*RAD,zoom=1,pan={x:0,y:0},pixelScale=1}={}){
  const cx=site.width/2,cy=site.depth/2,cos=Math.cos(yaw),sin=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const camera=point=>{const x=point[0]-cx,y=point[1]-cy,d=x*sin+y*cos;return {x:x*cos-y*sin,y:-point[2]*cp+d*sp,depth:d*cp+point[2]*sp};};
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  const projected=surfaces.map(face=>{const points=face.points.map(camera);for(const v of points){minX=Math.min(minX,v.x);maxX=Math.max(maxX,v.x);minY=Math.min(minY,v.y);maxY=Math.max(maxY,v.y);}return {...face,points};});
  const scale=Math.min((width-60*pixelScale)/(maxX-minX||1),(height-70*pixelScale)/(maxY-minY||1))*zoom,ox=width/2-(minX+maxX)/2*scale+pan.x*pixelScale,oy=height/2-(minY+maxY)/2*scale+pan.y*pixelScale;
  const screen=v=>({x:ox+v.x*scale,y:oy+v.y*scale,depth:v.depth});
  return {faces:projected.map(face=>({...face,points:face.points.map(screen)})),projectPoint:point=>screen(camera(point)),scale};
}

const rgb=hex=>{const n=parseInt(hex.slice(1),16);return [n>>16,n>>8&255,n&255];};
/** Orthographic triangle rasterization. Every pixel compares interpolated depth,
 * rather than sorting whole faces by their centres. Owners use the same visibility
 * result for object picking. Glass is composited only in front of opaque geometry. */
export function rasterizeBuildingFaces(faces,width,height,{background='#f6f7f4',outlines=true,selection=null,pixelScale=1}={}){
  width=Math.max(1,Math.ceil(width));height=Math.max(1,Math.ceil(height));
  const count=width*height,data=new Uint8ClampedArray(count*4),depth=new Float64Array(count),owners=new Int32Array(count),clear=rgb(background);
  depth.fill(-Infinity);owners.fill(-1);for(let i=0;i<count;i++){const j=i*4;data[j]=clear[0];data[j+1]=clear[1];data[j+2]=clear[2];data[j+3]=255;}
  const colours=faces.map(f=>rgb(tint(f.fill,f.tone||1))),transparent=faces.some(f=>f.alpha!==undefined&&f.alpha<1),glassDepth=transparent?new Float64Array(count):null,glassOwners=transparent?new Int32Array(count):null;
  if(transparent){glassDepth.fill(-Infinity);glassOwners.fill(-1);}
  function triangle(a,b,c,buffer,ownerBuffer,index,colour){
    const den=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);if(Math.abs(den)<1e-10)return;
    const minX=Math.max(0,Math.floor(Math.min(a.x,b.x,c.x))),maxX=Math.min(width-1,Math.ceil(Math.max(a.x,b.x,c.x))),minY=Math.max(0,Math.floor(Math.min(a.y,b.y,c.y))),maxY=Math.min(height-1,Math.ceil(Math.max(a.y,b.y,c.y)));
    const ia=(b.y-c.y)/den,ja=(c.x-b.x)/den,ib=(c.y-a.y)/den,jb=(a.x-c.x)/den;
    for(let y=minY;y<=maxY;y++){let wa=ia*(minX+.5-c.x)+ja*(y+.5-c.y),wb=ib*(minX+.5-c.x)+jb*(y+.5-c.y),indexPixel=y*width+minX;
      for(let x=minX;x<=maxX;x++,indexPixel++,wa+=ia,wb+=ib){const wc=1-wa-wb;if(wa<-.0000001||wb<-.0000001||wc<-.0000001)continue;const z=wa*a.depth+wb*b.depth+wc*c.depth;if(z<=buffer[indexPixel]+1e-8)continue;buffer[indexPixel]=z;ownerBuffer[indexPixel]=index;if(colour){const j=indexPixel*4;data[j]=colour[0];data[j+1]=colour[1];data[j+2]=colour[2];}}
    }
  }
  for(let index=0;index<faces.length;index++){const face=faces[index],glass=face.alpha!==undefined&&face.alpha<1,points=face.points;for(let i=1;i<points.length-1;i++)triangle(points[0],points[i],points[i+1],glass?glassDepth:depth,glass?glassOwners:owners,index,glass?null:colours[index]);}
  if(transparent)for(let i=0;i<count;i++){const owner=glassOwners[i];if(owner<0||glassDepth[i]<=depth[i]+1e-8)continue;const alpha=faces[owner].alpha,j=i*4,colour=colours[owner];data[j]=colour[0]*alpha+data[j]*(1-alpha);data[j+1]=colour[1]*alpha+data[j+1]*(1-alpha);data[j+2]=colour[2]*alpha+data[j+2]*(1-alpha);depth[i]=glassDepth[i];owners[i]=owner;}
  if(outlines)for(let index=0;index<faces.length;index++){
    const face=faces[index],selected=selection?.kind===face.kind&&selection?.id===face.id,colour=rgb(selected?'#087964':'#7a8a7b'),radius=(selected?1.1:.45)*pixelScale,points=face.points;
    for(let edge=0;edge<points.length;edge++){
      const a=points[edge],b=points[(edge+1)%points.length],dx=b.x-a.x,dy=b.y-a.y,length2=dx*dx+dy*dy;if(length2<1e-12)continue;
      const alongX=Math.abs(dx)>=Math.abs(dy),start=Math.max(0,Math.floor(Math.min(alongX?a.x:a.y,alongX?b.x:b.y)-radius)),end=Math.min((alongX?width:height)-1,Math.ceil(Math.max(alongX?a.x:a.y,alongX?b.x:b.y)+radius));
      for(let major=start;major<=end;major++){
        const alongT=clamp((major+.5-(alongX?a.x:a.y))/(alongX?dx:dy),0,1),centre=(alongX?a.y:a.x)+alongT*(alongX?dy:dx),lo=Math.max(0,Math.floor(centre-radius-1)),hi=Math.min((alongX?height:width)-1,Math.ceil(centre+radius+1));
        for(let minor=lo;minor<=hi;minor++){
          const x=alongX?major:minor,y=alongX?minor:major,t=clamp(((x+.5-a.x)*dx+(y+.5-a.y)*dy)/length2,0,1),dist=Math.hypot(x+.5-a.x-t*dx,y+.5-a.y-t*dy);if(dist>radius+.35)continue;
          const at=y*width+x,z=a.depth+t*(b.depth-a.depth);if(owners[at]!==index&&z<depth[at]-1e-5)continue;
          const alpha=clamp(radius+.35-dist,0,1),j=at*4;data[j]=data[j]*(1-alpha)+colour[0]*alpha;data[j+1]=data[j+1]*(1-alpha)+colour[1]*alpha;data[j+2]=data[j+2]*(1-alpha)+colour[2]*alpha;
        }
      }
    }
  }
  return {width,height,data,depth,owners};
}

export class BuildingViewer {
  constructor(canvas,{onSelect=()=>{},onViewChange=()=>{}}={}){
    this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:false});if(!this.ctx)throw new Error('浏览器不支持绘图画布');
    this.onSelect=onSelect;this.onViewChange=onViewChange;this.project=null;this.levelId=null;this.selection=null;this.mode='plan';this.zoom=1;this.pan={x:0,y:0};this.yaw=-35*RAD;this.pitch=33*RAD;this.cutaway=false;this.labels=true;this.hits=[];this.drag=null;this.frame=0;this.width=100;this.height=100;
    canvas.style.touchAction='none';canvas.setAttribute('tabindex','0');
    this.handlers=[];const on=(type,fn,options)=>{canvas.addEventListener(type,fn,options);this.handlers.push([type,fn,options]);};
    on('pointerdown',e=>{if(e.button!==0)return;this.drag={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);});
    on('pointermove',e=>{if(!this.drag||this.drag.id!==e.pointerId)return;const d=this.drag,dx=e.clientX-d.lastX,dy=e.clientY-d.lastY;d.lastX=e.clientX;d.lastY=e.clientY;d.moved ||=Math.hypot(e.clientX-d.x,e.clientY-d.y)>4;if(this.mode==='3d'&&!e.shiftKey){this.yaw+=dx*.008;this.pitch=clamp(this.pitch+dy*.006,12*RAD,78*RAD);}else{this.pan.x+=dx;this.pan.y+=dy;}this.draw();});
    on('pointerup',e=>{if(!this.drag||this.drag.id!==e.pointerId)return;const moved=this.drag.moved;this.drag=null;if(!moved){const r=canvas.getBoundingClientRect(),p={x:e.clientX-r.left,y:e.clientY-r.top};const hit=this.mode==='3d'?this.pick3D(p):[...this.hits].reverse().find(h=>h.line?distance(p,h.line[0],h.line[1])<Math.max(7,h.width||0):inside(p,h.polygon));if(hit)this.onSelect(hit.kind,hit.id);}if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(moved)this.draw();});
    on('pointercancel',()=>{this.drag=null;this.draw();});
    on('wheel',e=>{e.preventDefault();this.zoom=clamp(this.zoom*Math.exp(-e.deltaY*.0012),.35,5);this.draw();},{passive:false});
    on('keydown',e=>{let used=true;if(e.key==='0')this.reset();else if(['+','='].includes(e.key)){this.zoom=clamp(this.zoom*1.15,.35,5);this.draw();}else if(e.key==='-'){this.zoom=clamp(this.zoom/1.15,.35,5);this.draw();}else if(e.key==='ArrowLeft'){this.mode==='3d'?this.yaw-=.1:this.pan.x-=20;this.draw();}else if(e.key==='ArrowRight'){this.mode==='3d'?this.yaw+=.1:this.pan.x+=20;this.draw();}else if(e.key==='ArrowUp'){this.mode==='3d'?this.pitch=clamp(this.pitch+.08,.2,1.36):this.pan.y-=20;this.draw();}else if(e.key==='ArrowDown'){this.mode==='3d'?this.pitch=clamp(this.pitch-.08,.2,1.36):this.pan.y+=20;this.draw();}else used=false;if(used)e.preventDefault();});
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(canvas);this.resize();
  }
  destroy(){this.observer.disconnect();for(const h of this.handlers)this.canvas.removeEventListener(...h);cancelAnimationFrame(this.frame);}
  resize(){const r=this.canvas.getBoundingClientRect();this.width=Math.max(200,r.width);this.height=Math.max(250,r.height);const dpr=Math.min(devicePixelRatio||1,2);this.canvas.width=Math.round(this.width*dpr);this.canvas.height=Math.round(this.height*dpr);this.ctx.setTransform(dpr,0,0,dpr,0,0);this.draw();}
  setProject(project,{levelId,selection}={}){this.project=project;this.levelId=levelId||this.levelId||project.levels[0]?.id;this.selection=selection||null;this.draw();}
  setMode(mode){this.mode=mode;this.reset();this.onViewChange(mode);}
  reset(){this.zoom=1;this.pan={x:0,y:0};this.yaw=-35*RAD;this.pitch=33*RAD;this.draw();}
  draw(){cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(()=>this.paint());}
  text(text,x,y,{size=11,colour='#455453',align='left',weight=400}={}){const c=this.ctx;c.font=`${weight} ${size}px ui-sans-serif,system-ui,sans-serif`;c.textAlign=align;c.fillStyle=colour;c.fillText(text,x,y);}
  line(a,b,{colour='#8d9995',width=1,dash=[]}={}){const c=this.ctx;c.strokeStyle=colour;c.lineWidth=width;c.setLineDash(dash);c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();c.setLineDash([]);}
  polygon(poly,{fill='#ddd',stroke='#73837c',width=1,alpha=1}={}){const c=this.ctx;c.save();c.globalAlpha=alpha;c.beginPath();poly.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.closePath();if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}c.restore();}
  paint(){const c=this.ctx;c.fillStyle='#f6f7f4';c.fillRect(0,0,this.width,this.height);this.hits=[];if(!this.project)return;try{if(this.mode==='3d')this.paint3D();else this.paintPlan(this.mode==='site');}catch(error){this.text('视图暂不可用：'+error.message,20,40,{colour:'#9e4239'});}}
  paintPlan(siteMode){const p=this.project,l=p.levels.find(x=>x.id===this.levelId)||p.levels[0],b=p.buildings.find(x=>x.id===l?.buildingId)||p.buildings[0];if(!b)return;
    const width=siteMode?p.site.width:b.width,depth=siteMode?p.site.depth:b.depth,scale=Math.max(1,Math.min((this.width-100)/width,(this.height-110)/depth))*this.zoom;
    const left=(this.width-width*scale)/2+this.pan.x,bottom=(this.height+depth*scale)/2+this.pan.y;
    const xy=(x,y)=>({x:left+x*scale,y:bottom-y*scale}),poly=(x,y,w,d)=>rectangle(x,y,w,d).map(v=>xy(v[0],v[1]));
    const gridStep=scale>35?1:scale>14?2:5;
    for(let x=0;x<=width+1e-8;x+=gridStep)this.line(xy(x,0),xy(x,depth),{colour:'#e3e8e1'});
    for(let y=0;y<=depth+1e-8;y+=gridStep)this.line(xy(0,y),xy(width,y),{colour:'#e3e8e1'});
    if(siteMode){this.polygon(poly(0,0,width,depth),{fill:null,stroke:'#344d44',width:2});const s=p.site.setbacks;const inner=poly(s.west,s.south,width-s.west-s.east,depth-s.south-s.north);for(let i=0;i<4;i++)this.line(inner[i],inner[(i+1)%4],{colour:'#b68551',dash:[6,5]});
      for(const building of p.buildings){const selected=this.selection?.kind==='buildings'&&this.selection.id===building.id;const polygon=poly(building.x,building.y,building.width,building.depth);this.polygon(polygon,{fill:'#d5dfd8',stroke:selected?'#136b5d':'#5b7064',width:selected?3:1.5});const a=xy(building.x+building.width/2,building.y+building.depth/2);this.text(building.name,a.x,a.y,{weight:650,align:'center',size:13});this.text(`${label(building.width)} × ${label(building.depth)} m`,a.x,a.y+18,{align:'center'});this.hits.push({kind:'buildings',id:building.id,polygon});}
    } else {
      this.polygon(poly(0,0,width,depth),{fill:'#fff',stroke:'#64776a',width:1.5});
      for(const space of p.spaces.filter(s=>s.levelId===l.id)){const selected=this.selection?.kind==='spaces'&&this.selection.id===space.id,polygon=poly(space.x,space.y,space.width,space.depth);this.polygon(polygon,{fill:SPACE_COLOURS[space.kind]||SPACE_COLOURS.other,stroke:selected?'#087964':'#adbdb1',width:selected?3:1});this.hits.push({kind:'spaces',id:space.id,polygon});if(this.labels&&space.width*scale>48&&space.depth*scale>35){const a=xy(space.x+space.width/2,space.y+space.depth/2);this.text(space.name.length>12?space.name.slice(0,12)+'…':space.name,a.x,a.y-3,{align:'center',weight:550,size:Math.min(12,space.width*scale/5)});if(space.depth*scale>48)this.text(`${label(space.width*space.depth)} m²`,a.x,a.y+14,{align:'center',size:10,colour:'#60746a'});}}
      for(const stair of deriveStairGeometry(p).stairs.filter(s=>s.fromLevelId===l.id||s.toLevelId===l.id)){
        for(const flight of stair.flights){for(const step of flight.boxes)this.polygon(poly(step.x,step.y,step.width,step.depth),{fill:'#e6d5ca',stroke:'#936946',width:.7});const a=xy(...flight.start),b=xy(...flight.end);this.line(a,b,{colour:'#704f35',width:1.3});this.text('UP',b.x,b.y-2,{size:9,align:'center'});}
        for(const landing of stair.landings)this.polygon(poly(landing.x,landing.y,landing.width,landing.depth),{fill:'#d9b58f',stroke:'#936946',width:1});
      }
      const walls=p.walls.filter(w=>w.levelId===l.id);
      for(const w of walls){const a=xy(w.x1,w.y1),d=xy(w.x2,w.y2),selected=this.selection?.kind==='walls'&&this.selection.id===w.id;this.line(a,d,{colour:selected?'#087964':'#69736a',width:Math.max(1.5,w.thickness*scale)});this.hits.push({kind:'walls',id:w.id,line:[a,d],width:w.thickness*scale/2});}
      for(const o of p.openings){const wall=walls.find(w=>w.id===o.wallId);if(!wall)continue;const len=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1),ux=(wall.x2-wall.x1)/len,uy=(wall.y2-wall.y1)/len,a=xy(wall.x1+ux*o.offset,wall.y1+uy*o.offset),d=xy(wall.x1+ux*(o.offset+o.width),wall.y1+uy*(o.offset+o.width));this.line(a,d,{colour:'#f6f7f4',width:Math.max(3,wall.thickness*scale+2)});this.line(a,d,{colour:o.kind==='window'?'#6298a3':'#b28a56',width:this.selection?.id===o.id?5:2});this.hits.push({kind:'openings',id:o.id,line:[a,d],width:6});}
    }
    const below=bottom+26,above=bottom-depth*scale-22;this.line({x:left,y:below},{x:left+width*scale,y:below},{colour:'#7b8a80'});this.line({x:left,y:below-5},{x:left,y:below+5});this.line({x:left+width*scale,y:below-5},{x:left+width*scale,y:below+5});this.text(`${label(width)} m`,left+width*scale/2,below+17,{align:'center',size:11});this.text(`${label(depth)} m`,left-11,bottom-depth*scale/2,{align:'right',size:11});this.text(siteMode?'场地总图':`${l.name}  /  标高 ${label(l.elevation)} m`,left,above,{size:12,weight:600});
    const n=p.site.northDegrees*RAD,centre={x:this.width-34,y:38},end={x:centre.x+Math.sin(n)*18,y:centre.y-Math.cos(n)*18};this.line(centre,end,{colour:'#2e5b48',width:2});this.text('N',end.x,end.y-5,{align:'center',size:10,weight:700});this.text(siteMode?'退界虚线按项目输入绘制':'填色为净空间 · 实线为墙 · 蓝/棕线为窗/门位',14,this.height-14,{size:10,colour:'#758177'});
  }
  pick3D(point){
    const frame=this.rasterFrame;if(!frame)return null;const x=Math.floor(point.x*frame.width/this.width),y=Math.floor(point.y*frame.height/this.height);if(x<0||y<0||x>=frame.width||y>=frame.height)return null;const owner=frame.owners[y*frame.width+x],face=frame.faces[owner];return face&&face.kind!=='site'?{kind:face.kind,id:face.id}:null;
  }
  paint3D(){
    const p=this.project,selected=p.levels.find(l=>l.id===this.levelId)||p.levels[0],pixelScale=this.drag?.moved?1:Math.min(globalThis.devicePixelRatio||1,1.5),width=Math.ceil(this.width*pixelScale),height=Math.ceil(this.height*pixelScale);
    const surfaces=buildingViewFaces(p,{levelId:this.levelId,cutaway:this.cutaway}),projected=projectBuildingFaces(surfaces,p.site,{width,height,yaw:this.yaw,pitch:this.pitch,zoom:this.zoom,pan:this.pan,pixelScale});
    const raster=rasterizeBuildingFaces(projected.faces,width,height,{selection:this.selection,pixelScale});
    if(!this.rasterCanvas){this.rasterCanvas=document.createElement('canvas');this.rasterContext=this.rasterCanvas.getContext('2d');}
    if(this.rasterCanvas.width!==width||this.rasterCanvas.height!==height){this.rasterCanvas.width=width;this.rasterCanvas.height=height;}
    this.rasterContext.putImageData(new ImageData(raster.data,width,height),0,0);this.ctx.drawImage(this.rasterCanvas,0,0,this.width,this.height);
    this.rasterFrame={width,height,owners:raster.owners,faces:projected.faces};
    this.text(this.cutaway?`${selected?.name||''}剖切 · 切高 1.20 m`:'完整建筑 · 与交换模型共用实际表面',16,26,{size:12,weight:600});this.text('拖动旋转 · Shift 拖动平移 · 滚轮缩放 · 0 复位',16,this.height-14,{size:10,colour:'#758177'});
  }
}
