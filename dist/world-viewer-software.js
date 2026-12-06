/** Canvas 2D projection of the same verified Blender triangles used by WebGL.
 * Every source triangle is considered. Only off-screen, height-clipped, fully
 * transparent, or explicitly counted subpixel faces are omitted. Painter's
 * depth ordering approximates intersecting surfaces and transparent occlusion.
 */
export const SOFTWARE_SUBPIXEL_AREA = .35; // square CSS pixels, not a mesh LOD
const BUDGET_MS = 8;
const now = () => globalThis.performance?.now() ?? Date.now();
const yieldBrowser = () => new Promise(resolve => setTimeout(resolve, 0));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const light1 = [-.5, -.6, 1], light2 = [.5, .8, .7];
const length1 = Math.hypot(...light1), length2 = Math.hypot(...light2);
for(let i=0;i<3;i++){light1[i]/=length1;light2[i]/=length2;}

function colorCode(r,g,b,a,nx,ny,nz,side){
  const light=.38+.48*Math.max(0,side*(nx*light1[0]+ny*light1[1]+nz*light1[2]))
    +.14*Math.max(0,side*(nx*light2[0]+ny*light2[1]+nz*light2[2]));
  const channel=v=>Math.round(clamp(Math.pow(Math.max(v*light,0),1/2.2),0,1)*255);
  return ((channel(r)<<24)|(channel(g)<<16)|(channel(b)<<8)|Math.round(clamp(a,0,1)*255))>>>0;
}
export function shadeSoftwareColor(rgb,normal,frontFacing=true,alpha=1){
  const length=Math.hypot(...normal)||1;
  const code=colorCode(...rgb,alpha,normal[0]/length,normal[1]/length,normal[2]/length,frontFacing?1:-1);
  return [code>>>24,(code>>>16)&255,(code>>>8)&255,(code&255)/255];
}
function style(code){return `rgba(${code>>>24},${(code>>>16)&255},${(code>>>8)&255},${(code&255)/255})`;}

/** Retain complete geometry, normal and material information, without sampling. */
export async function prepareSoftwareMesh(header,vertices,{current=()=>true,yieldTask=yieldBrowser}={}){
  if(!current())return null;
  const count=header.triangles,positions=new Float32Array(count*9);
  const front=new Uint32Array(count),back=new Uint32Array(count),palette=new Map();
  const center=header.bounds.min.map((v,i)=>(v+header.bounds.max[i])/2);
  const span=Math.max(...header.bounds.max.map((v,i)=>v-header.bounds.min[i]));
  let slice=now();
  for(let triangle=0;triangle<count;triangle++){
    const source=triangle*30,target=triangle*9;
    for(let v=0;v<3;v++)for(let a=0;a<3;a++)positions[target+v*3+a]=(vertices[source+v*10+a]-center[a])/span;
    // Published world meshes carry flat normals and RGBA on each triangle.
    // Averaging retains that exact value and is stable for equivalent records.
    let nx=0,ny=0,nz=0,r=0,g=0,b=0,alpha=0;
    for(let v=0;v<3;v++){
      const o=source+v*10;nx+=vertices[o+3];ny+=vertices[o+4];nz+=vertices[o+5];
      r+=vertices[o+6];g+=vertices[o+7];b+=vertices[o+8];alpha+=vertices[o+9];
    }
    const length=Math.hypot(nx,ny,nz)||1;nx/=length;ny/=length;nz/=length;
    front[triangle]=colorCode(r/3,g/3,b/3,alpha/3,nx,ny,nz,1);
    back[triangle]=colorCode(r/3,g/3,b/3,alpha/3,nx,ny,nz,-1);
    for(const code of [front[triangle],back[triangle]])if(!palette.has(code))palette.set(code,style(code));
    if((triangle&2047)===2047&&now()-slice>BUDGET_MS){
      await yieldTask();if(!current())return null;slice=now();
    }
  }
  return current()?{header,count,positions,front,back,palette,center,span}:null;
}

/** Sutherland-Hodgman clipping; interpolate all components at actual crossings. */
export function clipPolygonToPlane(polygon,distance){
  if(!polygon.length)return [];
  const output=[];let previous=polygon.at(-1),previousD=distance(previous);
  for(const point of polygon){
    const d=distance(point),inside=d>=0,previousInside=previousD>=0;
    if(inside!==previousInside){
      const t=clamp(previousD/(previousD-d),0,1);
      output.push(previous.map((v,i)=>v+(point[i]-v)*t));
    }
    if(inside)output.push(point);
    previous=point;previousD=d;
  }
  return output;
}
const FRUSTUM_PLANES=[p=>p[0]+p[3],p=>p[3]-p[0],p=>p[1]+p[3],p=>p[3]-p[1],p=>p[2]+p[3],p=>p[3]-p[2],p=>p[3]-1e-7];
/** Vertices are [clip x,y,z,w, normalized model height]. */
export function clipHomogeneousPolygon(polygon,clipHeight=Infinity){
  let output=Number.isFinite(clipHeight)?clipPolygonToPlane(polygon,p=>clipHeight-p[4]):polygon;
  for(const plane of FRUSTUM_PLANES){output=clipPolygonToPlane(output,plane);if(output.length<3)return [];}
  return output;
}
function outcode(x,y,z,w){return (x< -w?1:0)|(x>w?2:0)|(y< -w?4:0)|(y>w?8:0)|(z< -w?16:0)|(z>w?32:0)|(w<1e-7?64:0);}
export function createProjectionScratch(count){
  return {coordinates:new Float32Array(count*6),depths:new Float32Array(count),colors:new Uint32Array(count),order:new Uint32Array(count),extra:[]};
}

/** Exact per-face clipping/projection followed by back-to-front depth sorting.
 * This is also callable without a DOM for mathematical and real-mesh checks.
 */
export async function projectSoftwareMesh(mesh,view,{scratch=createProjectionScratch(mesh.count),current=()=>true,yieldTask=yieldBrowser,minArea=SOFTWARE_SUBPIXEL_AREA}={}){
  if(!current())return null;
  const started=now(),p=mesh.positions,m=view.matrix,w=view.width,h=view.height;
  const threshold=minArea*(view.pixelRatio||1)**2,clip=view.clipHeight;
  const coords=scratch.coordinates,depths=scratch.depths,colors=scratch.colors,extra=scratch.extra;extra.length=0;
  const stats={totalTriangles:mesh.count,processedTriangles:0,displayedTriangles:0,heightDiscarded:0,heightClippedTriangles:0,outsideTriangles:0,subpixelTriangles:0,transparentTriangles:0,subpixelAreaCSS:minArea};
  let count=0,slice=now();
  for(let triangle=0;triangle<mesh.count;triangle++){
    if((triangle&2047)===0&&now()-slice>BUDGET_MS){await yieldTask();if(!current())return null;slice=now();}
    stats.processedTriangles++;
    const o=triangle*9,x0=p[o],y0=p[o+1],z0=p[o+2],x1=p[o+3],y1=p[o+4],z1=p[o+5],x2=p[o+6],y2=p[o+7],z2=p[o+8];
    if(z0>clip&&z1>clip&&z2>clip){stats.heightDiscarded++;continue;}
    if((mesh.front[triangle]&255)===0){stats.transparentTriangles++;continue;}
    const X0=m[0]*x0+m[4]*y0+m[8]*z0+m[12],Y0=m[1]*x0+m[5]*y0+m[9]*z0+m[13],Z0=m[2]*x0+m[6]*y0+m[10]*z0+m[14],W0=m[3]*x0+m[7]*y0+m[11]*z0+m[15];
    const X1=m[0]*x1+m[4]*y1+m[8]*z1+m[12],Y1=m[1]*x1+m[5]*y1+m[9]*z1+m[13],Z1=m[2]*x1+m[6]*y1+m[10]*z1+m[14],W1=m[3]*x1+m[7]*y1+m[11]*z1+m[15];
    const X2=m[0]*x2+m[4]*y2+m[8]*z2+m[12],Y2=m[1]*x2+m[5]*y2+m[9]*z2+m[13],Z2=m[2]*x2+m[6]*y2+m[10]*z2+m[14],W2=m[3]*x2+m[7]*y2+m[11]*z2+m[15];
    const a=outcode(X0,Y0,Z0,W0),b=outcode(X1,Y1,Z1,W1),c=outcode(X2,Y2,Z2,W2);
    if(a&b&c){stats.outsideTriangles++;continue;}
    const cut=z0>clip||z1>clip||z2>clip;
    let area,depth,polygon=null,sx0,sy0,sx1,sy1,sx2,sy2;
    if(cut||(a|b|c)){
      if(cut)stats.heightClippedTriangles++;
      const clipped=clipHomogeneousPolygon([[X0,Y0,Z0,W0,z0],[X1,Y1,Z1,W1,z1],[X2,Y2,Z2,W2,z2]],clip);
      if(clipped.length<3){stats.outsideTriangles++;continue;}
      polygon=new Float32Array(clipped.length*2);depth=0;area=0;
      for(let i=0;i<clipped.length;i++){const v=clipped[i];polygon[2*i]=(v[0]/v[3]*.5+.5)*w;polygon[2*i+1]=(.5-v[1]/v[3]*.5)*h;depth+=v[3];}
      depth/=clipped.length;
      for(let i=0,j=polygon.length-2;i<polygon.length;j=i,i+=2)area+=polygon[j]*polygon[i+1]-polygon[i]*polygon[j+1];
      area*=.5;
    }else{
      sx0=(X0/W0*.5+.5)*w;sy0=(.5-Y0/W0*.5)*h;
      sx1=(X1/W1*.5+.5)*w;sy1=(.5-Y1/W1*.5)*h;
      sx2=(X2/W2*.5+.5)*w;sy2=(.5-Y2/W2*.5)*h;
      area=((sx1-sx0)*(sy2-sy0)-(sy1-sy0)*(sx2-sx0))*.5;depth=(W0+W1+W2)/3;
    }
    if(!Number.isFinite(area)||!Number.isFinite(depth)){stats.outsideTriangles++;continue;}
    if(Math.abs(area)<threshold||area===0){stats.subpixelTriangles++;continue;}
    const at=count*6;
    if(polygon){extra[count]=polygon;}else{
      coords[at]=sx0;coords[at+1]=sy0;coords[at+2]=sx1;coords[at+3]=sy1;coords[at+4]=sx2;coords[at+5]=sy2;
    }
    depths[count]=depth;colors[count]=area<0?mesh.front[triangle]:mesh.back[triangle];scratch.order[count]=count;count++;
  }
  if(!current())return null;
  const order=scratch.order.subarray(0,count);
  order.sort((a,b)=>depths[b]-depths[a]||a-b);
  if(!current())return null;
  stats.displayedTriangles=count;stats.projectionMs=now()-started;
  return {scratch,order,count,stats};
}

export class SoftwareWorldRenderer{
  constructor(canvas,onStatus=()=>{}){
    this.canvas=canvas;this.context=canvas.getContext('2d',{alpha:true});
    if(!this.context)throw new Error('浏览器未提供三维或二维画布，可下载 Blender 模型');
    this.onStatus=onStatus;this.epoch=0;this.mesh=null;this.pending=null;this.running=false;this.frame=0;
    this.buffer=canvas.ownerDocument.createElement('canvas');this.bufferContext=this.buffer.getContext('2d',{alpha:true});
    canvas.dataset.renderer='canvas2d';canvas.dataset.displayLimit='depth-sorted transparency; subpixel area below 0.35 CSS pixels squared omitted and counted';
  }
  clear(){
    this.epoch++;this.mesh=null;this.pending=null;this.scratch=null;
    this.context.clearRect(0,0,this.canvas.width,this.canvas.height);
    this.canvas.dataset.renderState='empty';
    for(const key of ['renderMs','renderedClip','displayedTriangles','subpixelTriangles','processedTriangles','heightDiscarded','heightClippedTriangles','outsideTriangles','transparentTriangles'])delete this.canvas.dataset[key];
  }
  async setMesh(header,vertices){
    const epoch=++this.epoch;this.pending=null;this.mesh=null;this.canvas.dataset.renderState='preparing';
    const started=now(),mesh=await prepareSoftwareMesh(header,vertices,{current:()=>epoch===this.epoch});
    if(!mesh||epoch!==this.epoch)return false;
    this.mesh=mesh;this.scratch=createProjectionScratch(mesh.count);this.canvas.dataset.prepareMs=(now()-started).toFixed(1);
    return true;
  }
  draw(view){
    if(!this.mesh)return;
    this.pending=view;this.canvas.dataset.renderState='rendering';
    if(!this.running){this.running=true;void this.run();}
  }
  async run(){
    try{
      while(this.pending&&this.mesh){
        const view=this.pending;this.pending=null;
        const epoch=this.epoch,mesh=this.mesh,started=now(),current=()=>epoch===this.epoch&&mesh===this.mesh;
        const frame=await projectSoftwareMesh(mesh,view,{scratch:this.scratch,current});
        if(!frame||!current())continue;
        if(this.buffer.width!==view.width||this.buffer.height!==view.height){this.buffer.width=view.width;this.buffer.height=view.height;}
        const ctx=this.bufferContext;ctx.clearRect(0,0,view.width,view.height);
        const {coordinates,colors,extra}=frame.scratch;let lastColor=-1,slice=now(),cancelled=false;
        for(let i=0;i<frame.order.length;i++){
          if((i&511)===0&&now()-slice>BUDGET_MS){await yieldBrowser();if(!current()){cancelled=true;break;}slice=now();}
          const index=frame.order[i],code=colors[index];
          if(code!==lastColor){ctx.fillStyle=mesh.palette.get(code);lastColor=code;}
          const polygon=extra[index],o=index*6;ctx.beginPath();
          if(polygon){ctx.moveTo(polygon[0],polygon[1]);for(let j=2;j<polygon.length;j+=2)ctx.lineTo(polygon[j],polygon[j+1]);}
          else{ctx.moveTo(coordinates[o],coordinates[o+1]);ctx.lineTo(coordinates[o+2],coordinates[o+3]);ctx.lineTo(coordinates[o+4],coordinates[o+5]);}
          ctx.closePath();ctx.fill();
        }
        if(cancelled||!current())continue;
        // A case change cancels all preceding work. During rotation, coalesce
        // newer pointer positions into one pending frame while showing progress.
        if(this.pending&&(this.pending.width!==view.width||this.pending.height!==view.height))continue;
        if(this.canvas.width!==view.width||this.canvas.height!==view.height){this.canvas.width=view.width;this.canvas.height=view.height;}
        this.context.clearRect(0,0,view.width,view.height);this.context.drawImage(this.buffer,0,0);
        const data=this.canvas.dataset;data.renderMs=(now()-started).toFixed(1);data.frame=String(++this.frame);data.renderedClip=String(view.clip);
        for(const key of ['processedTriangles','displayedTriangles','subpixelTriangles','heightDiscarded','heightClippedTriangles','outsideTriangles','transparentTriangles'])data[key]=String(frame.stats[key]);
        data.renderState=this.pending?'rendering':'ready';
        this.onStatus('兼容三维显示 · 完整加载 '+mesh.count.toLocaleString()+' 面 · 本视角绘制 '+frame.count.toLocaleString()+' 面；略过 '+frame.stats.subpixelTriangles.toLocaleString()+' 个不足 0.35 像素²的面。透明与相交遮挡采用深度排序近似。');
        if(this.pending)await yieldBrowser();
      }
    }catch(error){this.pending=null;this.canvas.dataset.renderState='error';this.onStatus('兼容模型显示失败：'+error.message);}
    finally{this.running=false;if(this.pending&&this.mesh){this.running=true;void this.run();}}
  }
}
