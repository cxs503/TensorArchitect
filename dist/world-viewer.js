/** Display evaluated Blender triangles through WebGL or a Canvas 2D projection. */
import {SoftwareWorldRenderer} from './world-viewer-software.js';
const MAX_BYTES=180*1024*1024;
export function parseWorldMesh(buffer,expectedCaseId){
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<16||buffer.byteLength>MAX_BYTES)throw new Error('模型数据大小无效');
  const bytes=new Uint8Array(buffer),decoder=new TextDecoder();
  if(decoder.decode(bytes.slice(0,8))!=='TAWMESH1')throw new Error('模型文件格式不正确');
  const headerLength=new DataView(buffer).getUint32(8,true);
  if(headerLength<4||headerLength>64000||headerLength%4||12+headerLength>buffer.byteLength)throw new Error('模型头部无效');
  const header=JSON.parse(decoder.decode(bytes.slice(12,12+headerLength)));
  if(header.format!=='tensorarchitect-world-mesh'||header.schemaVersion!==1||header.caseId!==expectedCaseId||header.strideFloats!==10||header.simplified!==false)throw new Error('模型来源或版本不匹配');
  if(!Number.isSafeInteger(header.vertices)||header.vertices<=0||header.vertices%3||!Number.isSafeInteger(header.opaqueVertices)||header.opaqueVertices<0||header.opaqueVertices>header.vertices||header.opaqueVertices%3)throw new Error('模型顶点记录无效');
  if(!Number.isSafeInteger(header.triangles)||header.triangles!==header.vertices/3)throw new Error('模型三角面记录无效');
  if(buffer.byteLength!==12+headerLength+header.vertices*40)throw new Error('模型文件不完整');
  if(!header.bounds||!['min','max'].every(k=>Array.isArray(header.bounds[k])&&header.bounds[k].length===3&&header.bounds[k].every(Number.isFinite))||header.bounds.max.some((v,i)=>v<=header.bounds.min[i]))throw new Error('模型范围无效');
  const spans=header.bounds.max.map((v,i)=>v-header.bounds.min[i]);
  if(!spans.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))&&v>0&&Math.fround(1/v)>0)||!['min','max'].every(k=>header.bounds[k].every(v=>Number.isFinite(Math.fround(v)))))throw new Error('模型范围无效');
  const vertices=new Float32Array(buffer,12+headerLength);
  for(let i=0;i<vertices.length;i++)if(!Number.isFinite(vertices[i]))throw new Error('模型含无效坐标');
  const tolerance=Math.max(1,...spans)*1e-4;
  for(let i=0;i<vertices.length;i+=10)for(let axis=0;axis<3;axis++)if(vertices[i+axis]<header.bounds.min[axis]-tolerance||vertices[i+axis]>header.bounds.max[axis]+tolerance)throw new Error('模型坐标超出记录范围');
  return {header,vertices};
}
const normalize=a=>{const l=Math.hypot(...a);return a.map(v=>v/l);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function multiply(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o;}
export function cameraMatrix(eye,aspect){
  const z=normalize(eye),x=normalize(cross([0,0,1],z)),y=cross(z,x);
  const v=[x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1];
  const f=1/Math.tan(Math.PI/8),near=.01,far=100;
  const p=[f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0];
  return multiply(p,v);
}
export class WorldViewer{
  constructor(canvas,onStatus=()=>{}){
    this.canvas=canvas;this.onStatus=onStatus;this.gl=null;
    try{this.gl=canvas.getContext('webgl',{alpha:true,antialias:true,preserveDrawingBuffer:false});}catch{/* Canvas 2D remains available when WebGL is disabled. */}
    if(this.gl){
    const gl=this.gl;
    const vertex=`attribute vec3 aPosition;attribute vec3 aNormal;attribute vec4 aColor;uniform mat4 uView;uniform vec3 uCenter;uniform float uScale;varying vec3 vNormal;varying vec4 vColor;varying float vZ;void main(){gl_Position=uView*vec4((aPosition-uCenter)*uScale,1.0);vNormal=aNormal;vColor=aColor;vZ=aPosition.z;}`;
    const fragment=`precision mediump float;varying vec3 vNormal;varying vec4 vColor;varying float vZ;uniform float uClip;void main(){if(vZ>uClip)discard;vec3 n=normalize(vNormal)*(gl_FrontFacing?1.0:-1.0);float l=.38+.48*max(dot(n,normalize(vec3(-.5,-.6,1.))),0.)+.14*max(dot(n,normalize(vec3(.5,.8,.7))),0.);gl_FragColor=vec4(pow(max(vColor.rgb*l,vec3(0.)),vec3(1./2.2)),vColor.a);}`;
    const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('模型着色器无法编译');return s;};
    this.program=gl.createProgram();gl.attachShader(this.program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(this.program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(this.program);
    if(!gl.getProgramParameter(this.program,gl.LINK_STATUS))throw new Error('模型显示程序无法连接');
    this.uniforms=Object.fromEntries(['uView','uCenter','uScale','uClip'].map(n=>[n,gl.getUniformLocation(this.program,n)]));
    this.attributes=Object.fromEntries(['aPosition','aNormal','aColor'].map(n=>[n,gl.getAttribLocation(this.program,n)]));
    canvas.dataset.renderer='webgl';
    }else this.software=new SoftwareWorldRenderer(canvas,onStatus);
    this.yaw=-2.2;this.pitch=.52;this.radius=2.15;this.clip=100;this.generation=0;this.drag=null;this.data=null;canvas.dataset.clip='100';
    canvas.addEventListener('pointerdown',e=>{this.drag={x:e.clientX,y:e.clientY,id:e.pointerId};canvas.setPointerCapture(e.pointerId);});
    canvas.addEventListener('pointermove',e=>{if(!this.drag||e.pointerId!==this.drag.id)return;this.yaw-=(e.clientX-this.drag.x)*.008;this.pitch=Math.max(-.3,Math.min(1.45,this.pitch+(e.clientY-this.drag.y)*.006));this.drag.x=e.clientX;this.drag.y=e.clientY;this.draw();});
    for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,()=>{this.drag=null;});
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.zoom(Math.exp(e.deltaY*.001));},{passive:false});
    canvas.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(e.key)){e.preventDefault();if(e.key==='ArrowLeft')this.yaw-=.12;if(e.key==='ArrowRight')this.yaw+=.12;if(e.key==='ArrowUp')this.pitch=Math.min(1.45,this.pitch+.1);if(e.key==='ArrowDown')this.pitch=Math.max(-.3,this.pitch-.1);if(e.key==='+'||e.key==='=')this.zoom(.85);if(e.key==='-')this.zoom(1.18);this.draw();}});
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.onStatus('图形上下文已释放，请重新打开此页面，或查看渲染图');});
    this.resizeObserver=new ResizeObserver(()=>this.draw());this.resizeObserver.observe(canvas);
  }
  async load(url,caseId,expectedHash){
    const generation=++this.generation;this.abort?.abort();const controller=new AbortController();this.abort=controller;
    const active=()=>generation===this.generation&&!controller.signal.aborted;
    this.data=null;this.caseId=null;delete this.canvas.dataset.caseId;delete this.canvas.dataset.triangles;
    if(this.software)this.software.clear();else this.gl.clear(this.gl.COLOR_BUFFER_BIT|this.gl.DEPTH_BUFFER_BIT);
    this.canvas.dataset.renderState='loading';this.onStatus('正在加载真实模型几何…');
    const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw new Error('模型文件暂时无法加载');
    const compressed=await response.arrayBuffer();
    if(!active())return;
    if(compressed.byteLength>64*1024*1024)throw new Error('模型下载超过显示预算');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',compressed)),b=>b.toString(16).padStart(2,'0')).join('');
    if(!active())return;
    if(hash!==expectedHash)throw new Error('模型文件校验不一致，请刷新后重试');
    if(typeof DecompressionStream==='undefined')throw new Error('浏览器不支持模型解压，可查看渲染图或下载 Blender 模型');
    const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
    const reader=stream.getReader(),chunks=[];let length=0;
    for(;;){const {done,value}=await reader.read();if(!active()){await reader.cancel();return;}if(done)break;length+=value.byteLength;if(length>MAX_BYTES){await reader.cancel();throw new Error('模型超出浏览器显示预算');}chunks.push(value);}
    const raw=new Uint8Array(length);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
    const parsed=parseWorldMesh(raw.buffer,caseId);if(!active())return;
    if(this.software){
      this.onStatus('已校验真实网格，正在准备兼容三维显示…');
      if(!await this.software.setMesh(parsed.header,parsed.vertices)||!active())return;
    }else{
      const gl=this.gl;if(this.buffer)gl.deleteBuffer(this.buffer);this.buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,parsed.vertices,gl.STATIC_DRAW);
    }
    this.data=parsed.header;this.caseId=caseId;this.canvas.dataset.caseId=caseId;this.canvas.dataset.triangles=String(parsed.header.triangles);this.canvas.dataset.meshSha256=hash;this.reset();
    if(!this.software)this.onStatus('实体模型已加载 · '+parsed.header.triangles.toLocaleString()+' 个三角面');
  }
  reset(){this.yaw=-2.2;this.pitch=.52;this.radius=2.15;this.clip=100;this.draw();}
  zoom(factor){this.radius=Math.max(.35,Math.min(9,this.radius*factor));this.draw();}
  setClip(value){const number=Number(value);if(Number.isFinite(number)){this.clip=Math.max(0,Math.min(100,number));this.draw();}}
  draw(){
    this.canvas.dataset.clip=String(this.clip);this.canvas.dataset.yaw=String(this.yaw);this.canvas.dataset.pitch=String(this.pitch);this.canvas.dataset.radius=String(this.radius);
    if(!this.data||this.canvas.clientWidth===0||this.canvas.clientHeight===0||this.gl?.isContextLost())return;
    const gl=this.gl,dpr=Math.min(devicePixelRatio||1,this.software?1.25:2),width=Math.max(1,Math.round(this.canvas.clientWidth*dpr)),height=Math.max(1,Math.round(this.canvas.clientHeight*dpr));
    const box=this.data.bounds,center=box.min.map((v,i)=>(v+box.max[i])/2),span=Math.max(...box.max.map((v,i)=>v-box.min[i]));
    const r=this.radius*(width<height?height/width:1),eye=[Math.cos(this.yaw)*Math.cos(this.pitch)*r,Math.sin(this.yaw)*Math.cos(this.pitch)*r,Math.sin(this.pitch)*r];
    const matrix=cameraMatrix(eye,width/height),clipWorld=this.clip===100?box.max[2]+1:box.min[2]+(box.max[2]-box.min[2])*this.clip/100;
    if(this.software){this.software.draw({matrix,width,height,pixelRatio:dpr,clip:this.clip,clipHeight:this.clip===100?Infinity:(clipWorld-center[2])/span});return;}
    if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
    gl.viewport(0,0,width,height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    for(const [name,size,offset] of [['aPosition',3,0],['aNormal',3,12],['aColor',4,24]]){gl.enableVertexAttribArray(this.attributes[name]);gl.vertexAttribPointer(this.attributes[name],size,gl.FLOAT,false,40,offset);}
    gl.uniformMatrix4fv(this.uniforms.uView,false,matrix);gl.uniform3fv(this.uniforms.uCenter,center);gl.uniform1f(this.uniforms.uScale,1/span);
    gl.uniform1f(this.uniforms.uClip,clipWorld);
    gl.disable(gl.BLEND);gl.depthMask(true);gl.drawArrays(gl.TRIANGLES,0,this.data.opaqueVertices);
    if(this.data.vertices>this.data.opaqueVertices){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);gl.drawArrays(gl.TRIANGLES,this.data.opaqueVertices,this.data.vertices-this.data.opaqueVertices);gl.depthMask(true);}
    this.canvas.dataset.renderState='ready';this.canvas.dataset.renderedClip=String(this.clip);this.canvas.dataset.frame=String(Number(this.canvas.dataset.frame||0)+1);
  }
}
