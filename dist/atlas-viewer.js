/** Original massing studies share the building workbench's actual depth renderer. */
import {massingMesh} from './core/architecture-massing.js';
import {projectBuildingFaces,rasterizeBuildingFaces} from './building-viewer.js';

const RAD=Math.PI/180;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));

export function massingViewFaces(study){
  const mesh=massingMesh(study);
  if(!mesh.vertices.length)throw new RangeError('研究模型没有可绘制几何');
  const minimum=[Infinity,Infinity,Infinity],maximum=[-Infinity,-Infinity,-Infinity];
  for(const vertex of mesh.vertices)for(let axis=0;axis<3;axis++){minimum[axis]=Math.min(minimum[axis],vertex[axis]);maximum[axis]=Math.max(maximum[axis],vertex[axis]);}
  const pad=Math.max(maximum[0]-minimum[0],maximum[1]-minimum[1])*.13;
  const x0=minimum[0]-pad,x1=maximum[0]+pad,y0=minimum[1]-pad,y1=maximum[1]+pad,z=minimum[2]-.06;
  const surfaces=[{points:[[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]],fill:'#e5ebdc',kind:'site',id:'study-ground',tone:1}];
  for(const face of mesh.faces){
    const points=face.indices.map(index=>mesh.vertices[index]);
    if(points.length<3)continue;
    const [a,b,c]=points,u=b.map((v,i)=>v-a[i]),v=c.map((n,i)=>n-a[i]),normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const size=Math.hypot(...normal)||1,horizontal=Math.abs(normal[2]/size)>.9;
    const shade=horizontal?1:.83+.11*Math.abs(normal[1]/size);
    surfaces.push({points,fill:face.color||study.appearance.wall,kind:face.kind,id:face.objectId,tone:shade});
  }
  return {surfaces,mesh,bounds:{minimum,maximum},site:{width:x1-x0,depth:y1-y0}};
}

export function projectMassingPlan(surfaces,{width,height,zoom=1,pan={x:0,y:0},pixelScale=1}={}){
  const points=surfaces.flatMap(face=>face.points),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const scale=Math.max(.01,Math.min((width-60*pixelScale)/(maxX-minX||1),(height-60*pixelScale)/(maxY-minY||1)))*zoom;
  const projectPoint=point=>({x:width/2+(point[0]-(minX+maxX)/2)*scale+pan.x*pixelScale,y:height/2-(point[1]-(minY+maxY)/2)*scale+pan.y*pixelScale,depth:point[2]});
  return {faces:surfaces.map(face=>({...face,points:face.points.map(projectPoint)})),projectPoint,scale};
}

function frame(canvas,geometry,{mode='3d',yaw=-34*RAD,pitch=30*RAD,zoom=1,pan={x:0,y:0},pixelScale=1,background='#edf1e8',outlines=true}={}){
  const cssWidth=canvas.clientWidth||canvas.width||400,cssHeight=canvas.clientHeight||canvas.height||260;
  const width=Math.max(1,Math.round(cssWidth*pixelScale)),height=Math.max(1,Math.round(cssHeight*pixelScale));
  const projection=mode==='plan'?projectMassingPlan(geometry.surfaces,{width,height,zoom,pan,pixelScale}):projectBuildingFaces(geometry.surfaces,geometry.site,{width,height,yaw,pitch,zoom,pan,pixelScale});
  const raster=rasterizeBuildingFaces(projection.faces,width,height,{background,outlines,pixelScale});
  canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d',{alpha:false});
  if(!context)throw new Error('浏览器暂不支持模型画布');
  context.putImageData(new ImageData(raster.data,width,height),0,0);
  return {projection,raster};
}

export function drawMassingPreview(canvas,study,{background='#edf1e8'}={}){
  return frame(canvas,massingViewFaces(study),{pixelScale:Math.min(globalThis.devicePixelRatio||1,1.25),background});
}

export class AtlasViewer{
  constructor(canvas,{onError=()=>{}}={}){
    this.canvas=canvas;this.onError=onError;this.geometry=null;this.mode='3d';this.yaw=-34*RAD;this.pitch=30*RAD;this.zoom=1;this.pan={x:0,y:0};this.drag=null;this.frameId=0;this.handlers=[];
    canvas.setAttribute('tabindex','0');
    const on=(name,handler,options)=>{canvas.addEventListener(name,handler,options);this.handlers.push([name,handler,options]);};
    on('pointerdown',event=>{if(event.button!==0)return;this.drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};canvas.setPointerCapture(event.pointerId);canvas.focus({preventScroll:true});});
    on('pointermove',event=>{if(!this.drag||this.drag.id!==event.pointerId)return;const dx=event.clientX-this.drag.x,dy=event.clientY-this.drag.y;this.drag.x=event.clientX;this.drag.y=event.clientY;this.drag.moved ||=Math.abs(dx)+Math.abs(dy)>1;if(this.mode==='3d'&&!event.shiftKey){this.yaw+=dx*.008;this.pitch=clamp(this.pitch+dy*.006,10*RAD,80*RAD);}else{this.pan.x+=dx;this.pan.y+=dy;}this.draw();});
    const release=event=>{if(this.drag?.id!==event.pointerId)return;this.drag=null;if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);this.draw();};
    on('pointerup',release);on('pointercancel',release);
    on('wheel',event=>{event.preventDefault();this.scale(Math.exp(-event.deltaY*.0012));},{passive:false});
    on('keydown',event=>{let used=true;switch(event.key){case'0':this.reset();break;case'+':case'=':this.scale(1.15);break;case'-':this.scale(1/1.15);break;case'ArrowLeft':if(this.mode==='3d')this.yaw-=.12;else this.pan.x-=20;break;case'ArrowRight':if(this.mode==='3d')this.yaw+=.12;else this.pan.x+=20;break;case'ArrowUp':if(this.mode==='3d')this.pitch=clamp(this.pitch+.08,10*RAD,80*RAD);else this.pan.y-=20;break;case'ArrowDown':if(this.mode==='3d')this.pitch=clamp(this.pitch-.08,10*RAD,80*RAD);else this.pan.y+=20;break;default:used=false;}if(used){event.preventDefault();this.draw();}});
    this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(canvas);
  }
  setStudy(study){this.geometry=massingViewFaces(study);this.draw();}
  setMode(mode){if(!['3d','plan'].includes(mode))throw new RangeError('未知研究视图');this.mode=mode;this.reset();}
  scale(multiplier){this.zoom=clamp(this.zoom*multiplier,.35,4);this.draw();}
  reset(){this.zoom=1;this.yaw=-34*RAD;this.pitch=30*RAD;this.pan={x:0,y:0};this.draw();}
  draw(){cancelAnimationFrame(this.frameId);this.frameId=requestAnimationFrame(()=>{if(!this.geometry||!this.canvas.clientWidth||!this.canvas.clientHeight)return;try{frame(this.canvas,this.geometry,{mode:this.mode,yaw:this.yaw,pitch:this.pitch,zoom:this.zoom,pan:this.pan,pixelScale:this.drag?.moved ? .7 : Math.min(globalThis.devicePixelRatio||1,1.25),background:'#eff3e8',outlines:!this.drag?.moved});this.onError(null);}catch(error){this.onError(error);}});}
  destroy(){this.observer.disconnect();for(const args of this.handlers)this.canvas.removeEventListener(...args);cancelAnimationFrame(this.frameId);}
}
