/** Orthographic inspection of the actual reconstruction mesh. No network assets.
 * Polygon painter sorting is an inspection preview, not CAD hidden-line output.
 */
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function projectPhotoPoint(point,{yaw=-1.4,elevation=.5,center=[0,0,0],scale=1,width=1,height=1,pan=[0,0]}={}){
  const [x,y,z]=point.map((v,i)=>v-center[i]),cx=Math.cos(yaw),sx=Math.sin(yaw),ce=Math.cos(elevation),se=Math.sin(elevation);
  const horizontal=x*cx-y*sx,depth=x*sx+y*cx;
  return [width/2+pan[0]+horizontal*scale,height/2+pan[1]+(depth*se-z*ce)*scale,depth*ce+z*se];
}
export function photoMeshBounds(objects){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];let count=0;
  for(const object of objects)for(const point of object.vertices??[]){if(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite))throw new TypeError('模型包含无效坐标');for(let i=0;i<3;i++){min[i]=Math.min(min[i],point[i]);max[i]=Math.max(max[i],point[i]);}count++;}
  if(!count)throw new RangeError('模型没有可预览的顶点');
  return {min,max,center:min.map((v,i)=>(v+max[i])/2),span:Math.max(...min.map((v,i)=>max[i]-v),1)};
}
export function visiblePhotoObjects(objects,{hideWall=false}={}){return objects.filter(o=>!hideWall||!['central-wall','centralWall','wall'].includes(o.kind)&&!/^central[-_]wall/.test(o.id));}
function rgb(color){if(Array.isArray(color))return color.slice(0,3).map(n=>clamp(n<=1?n*255:n,0,255));const s=typeof color==='string'?color.replace('#',''):'';if(/^[0-9a-f]{6}$/i.test(s))return [0,2,4].map(i=>parseInt(s.slice(i,i+2),16));return [170,181,171];}
function faceColor(object,points){const a=points[0],b=points[1],c=points[2],u=b.map((v,i)=>v-a[i]),v=c.map((n,i)=>n-a[i]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n)||1;const light=.65+.28*Math.abs((-.35*n[0]-.45*n[1]+.82*n[2])/length);return 'rgb('+rgb(object.color).map(n=>Math.round(n*light)).join(',')+')';}

export class PhotoStairViewer{
  constructor(canvas,onStatus=()=>{}){
    this.canvas=canvas;this.ctx=canvas.getContext('2d');if(!this.ctx)throw new Error('此浏览器不支持模型画布，请使用文件导出。');
    this.onStatus=onStatus;this.objects=[];this.hideWall=false;this.yaw=-1.4;this.elevation=.5;this.zoom=1;this.pan=[0,0];this.frame=0;this.drag=null;
    this.abort=new AbortController();const signal=this.abort.signal;
    canvas.addEventListener('pointerdown',e=>{this.drag={x:e.clientX,y:e.clientY,pan:e.shiftKey||e.button===1};canvas.setPointerCapture(e.pointerId);},{signal});
    canvas.addEventListener('pointermove',e=>{if(!this.drag)return;const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;if(this.drag.pan){this.pan[0]+=dx;this.pan[1]+=dy;}else{this.yaw+=dx*.008;this.elevation=clamp(this.elevation+dy*.006,-.35,1.5);}this.drag.x=e.clientX;this.drag.y=e.clientY;this.schedule();},{signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,()=>{this.drag=null;},{signal});
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.zoom=clamp(this.zoom*Math.exp(-e.deltaY*.001),.35,5);this.schedule();},{passive:false,signal});
    canvas.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','0'].includes(e.key)){e.preventDefault();if(e.key==='ArrowLeft')this.yaw-=.1;if(e.key==='ArrowRight')this.yaw+=.1;if(e.key==='ArrowUp')this.elevation=clamp(this.elevation+.1,-.35,1.5);if(e.key==='ArrowDown')this.elevation=clamp(this.elevation-.1,-.35,1.5);if(e.key==='+'||e.key==='=')this.zoom=clamp(this.zoom*1.15,.35,5);if(e.key==='-')this.zoom=clamp(this.zoom/1.15,.35,5);if(e.key==='0')this.reset();this.schedule();}},{signal});
    this.resize=new ResizeObserver(()=>this.schedule());this.resize.observe(canvas);
  }
  setModel(model){this.objects=model.objects;this.bounds=photoMeshBounds(this.objects);this.schedule();}
  setHideWall(value){this.hideWall=Boolean(value);this.schedule();}
  reset(){this.yaw=-1.4;this.elevation=.5;this.zoom=1;this.pan=[0,0];this.schedule();}
  schedule(){if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});}
  draw(){
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight;if(!width||!height||!this.objects.length)return;
    const ratio=Math.min(window.devicePixelRatio||1,2);this.canvas.width=Math.round(width*ratio);this.canvas.height=Math.round(height*ratio);const ctx=this.ctx;ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
    const bg=ctx.createLinearGradient(0,0,0,height);bg.addColorStop(0,'#edf2ee');bg.addColorStop(1,'#e0e8e1');ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);
    const objects=visiblePhotoObjects(this.objects,{hideWall:this.hideWall}),faces=[],base={yaw:this.yaw,elevation:this.elevation,center:this.bounds.center,scale:1,width:0,height:0,pan:[0,0]},projectedBounds={min:[Infinity,Infinity],max:[-Infinity,-Infinity]};
    for(const object of objects)for(const vertex of object.vertices){const p=projectPhotoPoint(vertex,base);for(let i=0;i<2;i++){projectedBounds.min[i]=Math.min(projectedBounds.min[i],p[i]);projectedBounds.max[i]=Math.max(projectedBounds.max[i],p[i]);}}
    const scale=Math.min((width-72)/Math.max(1,projectedBounds.max[0]-projectedBounds.min[0]),(height-88)/Math.max(1,projectedBounds.max[1]-projectedBounds.min[1]))*this.zoom,pan=this.pan.map((v,i)=>v-(projectedBounds.min[i]+projectedBounds.max[i])/2*scale),view={...base,scale,width,height,pan};
    for(const object of objects){const projected=object.vertices.map(p=>projectPhotoPoint(p,view));for(const indices of object.faces){if(indices.length<3)continue;const points=indices.map(i=>object.vertices[i]),screen=indices.map(i=>projected[i]);if(screen.some(p=>!p))continue;faces.push({points:screen,depth:screen.reduce((s,p)=>s+p[2],0)/screen.length,color:faceColor(object,points),kind:object.kind});}}
    faces.sort((a,b)=>a.depth-b.depth);ctx.lineJoin='round';ctx.lineWidth=.35;
    for(const f of faces){ctx.beginPath();ctx.moveTo(f.points[0][0],f.points[0][1]);for(const p of f.points.slice(1))ctx.lineTo(p[0],p[1]);ctx.closePath();ctx.fillStyle=f.color;ctx.fill();ctx.strokeStyle='rgba(34,58,45,.18)';ctx.stroke();}
    const axisView={...view,center:[0,0,0],scale:1,width:0,height:0,pan:[width-58,height-53]},origin=projectPhotoPoint([0,0,0],axisView);ctx.font='11px ui-sans-serif, sans-serif';ctx.lineWidth=1.7;
    for(const [point,label,color] of [[[28,0,0],'X','#a06454'],[[0,28,0],'Y','#51806b'],[[0,0,28],'Z','#5d7c97']]){const end=projectPhotoPoint(point,axisView);ctx.beginPath();ctx.moveTo(origin[0],origin[1]);ctx.lineTo(end[0],end[1]);ctx.strokeStyle=color;ctx.stroke();ctx.fillStyle=color;ctx.fillText(label,end[0]+3,end[1]-3);}
    this.canvas.dataset.renderState='rendered';this.canvas.dataset.objects=String(objects.length);this.canvas.dataset.faces=String(faces.length);this.onStatus({objects:objects.length,faces:faces.length});
  }
  destroy(){this.abort.abort();this.resize.disconnect();cancelAnimationFrame(this.frame);}
}
