/** Exact piecewise-polynomial integration of an explicit biaxial plane strain field. */
import {checkJSON,plain,finite,text,id,rows,unique} from '../production-data.js';
import {prepareRcBiaxialCircularBars,createRcBiaxialCircularStrainGuard} from './rc-biaxial-circular-bars.js';
const fail=m=>{throw new RangeError(m)};
const rect=(x0,x1,y0,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
function clip(poly,e,limit,sign){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],u=sign*(e(a)-limit),v=sign*(e(b)-limit);
  if(u>=0)out.push(a);
  if((u<0&&v>0)||(u>0&&v<0)){const t=u/(u-v);out.push(a.map((x,j)=>x+t*(b[j]-x)));}
 }
 return out;
}
// Cubic-exact four-point triangle rule; force times coordinate is at most cubic.
const rule=[[-27/48,1/3,1/3,1/3],[25/48,.6,.2,.2],[25/48,.2,.6,.2],[25/48,.2,.2,.6]];
function integral(poly,e,bands){
 const result=[0,0,0];
 const values=poly.map(e),lo=Math.min(...values),hi=Math.max(...values);
 for(const [a,b,stress] of bands){
  if(hi===lo?!(lo>=a&&lo<b):hi<=a||lo>=b)continue;
  let p=poly;if(Number.isFinite(a))p=clip(p,e,a,1);if(Number.isFinite(b))p=clip(p,e,b,-1);
  for(let i=1;i+1<p.length;i++){
   const [u,v,w]=[p[0],p[i],p[i+1]],area=Math.abs((v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]))/2;
   for(const [weight,r,s,t] of rule){const x=r*u[0]+s*v[0]+t*w[0],y=r*u[1]+s*v[1]+t*w[1],f=area*weight*stress(e([x,y]));result[0]+=f;result[1]+=f*y;result[2]+=f*x;}
  }
 }
 return result;
}
// 16-point Gauss-Legendre on each material band in theta=asin(projected radius).
// The transverse slice has exact width 2*r*cos(theta); its centroid lies on
// the gradient axis. This integrates circular steel AND displaced concrete,
// without approximating either by an equal-area rectangle.
const diskRule=[
 [.09501250983763744,.18945061045506850],[.28160355077925891,.18260341504492359],
 [.45801677765722739,.16915651939500254],[.61787624440264375,.14959598881657673],
 [.75540440835500303,.12462897125553387],[.86563120238783174,.09515851168249278],
 [.94457502307323258,.06225352393864789],[.98940093499164993,.02715245941175409]
];
function diskIntegral(bar,h,e0,gx,gy,bands){
 const x=bar.xMm,y=h/2-bar.depthMm,r=bar.diameterMm/2,ec=e0+gx*x+gy*y,g=Math.hypot(gx,gy),amp=r*g;
 let force=0,relativeMoment=0;
 if(!amp){
  const band=bands.find(([a,b])=>ec>=a&&ec<b);
  force=band?Math.PI*r*r*band[2](ec):0;
 }else for(const [a,b,stress] of bands){
  const lo=Math.max(-1,(a-ec)/amp),hi=Math.min(1,(b-ec)/amp);
  if(!(hi>lo))continue;
  const left=Math.asin(lo),right=Math.asin(hi),mid=(left+right)/2,half=(right-left)/2;
  for(const [node,w] of diskRule)for(const sign of [-1,1]){
   const theta=mid+sign*half*node,t=Math.sin(theta);
   const f=2*r*r*Math.cos(theta)**2*half*w*stress(ec+amp*t);
   force+=f;relativeMoment+=f*r*t;
  }
 }
 return [force,force*y+(g?relativeMoment*gy/g:0),force*x+(g?relativeMoment*gx/g:0)];
}
function sectionParameters(raw){
 const s=plain(raw,['widthMm','depthMm','patches','concrete','steel','source'],'section'),b=finite(s.widthMm,'width',50,10000),h=finite(s.depthMm,'depth',50,10000);text(s.source,'section source',4000);
 const c=plain(s.concrete,['strengthMPa','peakStrain','ultimateStrain','source'],'concrete'),fc=finite(c.strengthMPa,'fc',1,200),ep=finite(c.peakStrain,'peak',.0001,.02),eu=finite(c.ultimateStrain,'ultimate',ep,.03);text(c.source,'concrete source',4000);
 const st=plain(s.steel,['yieldMPa','modulusMPa','ultimateStrain','source'],'steel'),fy=finite(st.yieldMPa,'fy',10,2000),E=finite(st.modulusMPa,'Es',10000,400000),es=finite(st.ultimateStrain,'steel ultimate',Math.max(eu,fy/E),.2);text(st.source,'steel source',4000);
 return {s,b,h,fc,ep,eu,fy,E,es};
}
function circularGeometry(s,b,h,input){
 const {bars}=prepareRcBiaxialCircularBars(b,h,input,s.source);
 // Patches remain part of input identity, not the physical integration region.
 for(const p of rows(s.patches,'equivalent steel rectangles',64)){
  plain(p,['id','xMm','yMm','widthMm','depthMm','source'],'patch');text(p.source,'patch source',4000);
 }
 const guard=createRcBiaxialCircularStrainGuard(s,input);
 const steelArea=bars.reduce((sum,bar)=>sum+Math.PI*(bar.diameterMm/2)**2,0);
 return {bars,guard,steelArea};
}
// A demand inversion owns a private snapshot of one fully validated circular
// section. No external prepared result can be supplied; every strain still
// passes the physical circular and concrete limits before identical integration.
export function prepareRcBiaxialCircularEvaluator(section,circularBars){
 const snapshot=structuredClone(checkJSON({section,circularBars}));
 const parameters=sectionParameters(snapshot.section),{s,b,h}=parameters;
 const geometry=circularGeometry(s,b,h,snapshot.circularBars);
 if(geometry.steelArea>.04*b*h)fail('Unsupported reinforcement area');
 const prepared={parameters,geometry};
 return strain=>{
  const f=structuredClone(checkJSON(strain)),physicalCircularStrain=geometry.guard(f);
  return evaluateInternal({strain:f},prepared,physicalCircularStrain);
 };
}
export function evaluateRcBiaxialStrain(input){return evaluateInternal(input,null,null);}
function evaluateInternal(input,prepared,guardResult){
 if(!prepared){
  checkJSON(input);plain(input,['format','schemaVersion','section','strain','circularBars'],'biaxial field');
  if(input.format!=='tensorarchitect-rc-biaxial-strain'||input.schemaVersion!==1)fail('Unsupported format');
 }
 const {s,b,h,fc,ep,eu,fy,E,es}=prepared?prepared.parameters:sectionParameters(input.section);
 const f=plain(input.strain,['center','gradientXPerMm','gradientYPerMm','source'],'strain'),e0=finite(f.center,'center strain',-1,1),gx=finite(f.gradientXPerMm,'gradient X',-1,1),gy=finite(f.gradientYPerMm,'gradient Y',-1,1);text(f.source,'strain source',4000);
 const e=([x,y])=>e0+gx*x+gy*y,outer=rect(-b/2,b/2,-h/2,h/2);
 if(Math.max(...outer.map(e))>eu+1e-12)fail('Concrete compression strain limit exceeded');
 const circular=!!prepared||Object.hasOwn(input,'circularBars');
 let bars=null,physicalCircularStrain=null,patches=null,steelArea;
 if(circular){
  const geometry=prepared?prepared.geometry:circularGeometry(s,b,h,input.circularBars);
  physicalCircularStrain=prepared?guardResult:geometry.guard(f);
  bars=geometry.bars;steelArea=geometry.steelArea;
  if(steelArea>.04*b*h)fail('Unsupported reinforcement area');
 }else{
 patches=rows(s.patches,'equivalent steel rectangles',64).map(p=>{
  plain(p,['id','xMm','yMm','widthMm','depthMm','source'],'patch');
  const x=finite(p.xMm,'x',-b/2,b/2),y=finite(p.yMm,'y',-h/2,h/2),w=finite(p.widthMm,'patch width',1,b),d=finite(p.depthMm,'patch depth',1,h),a={id:id(p.id),x0:x-w/2,x1:x+w/2,y0:y-d/2,y1:y+d/2,area:w*d};text(p.source,'patch source',4000);
  if(a.x0<=-b/2||a.x1>=b/2||a.y0<=-h/2||a.y1>=h/2)fail('Steel rectangle must lie strictly inside section');
  if(rect(a.x0,a.x1,a.y0,a.y1).some(q=>Math.abs(e(q))>es+1e-12))fail('Steel strain limit exceeded');return a;
 });
 unique(patches.map(p=>p.id),'patch IDs');steelArea=patches.reduce((a,p)=>a+p.area,0);
 if(!patches.length||steelArea>.04*b*h)fail('Unsupported reinforcement area');
 for(let i=0;i<patches.length;i++)for(let j=0;j<i;j++){const a=patches[i],z=patches[j];if(a.x0<z.x1&&z.x0<a.x1&&a.y0<z.y1&&z.y0<a.y1)fail('Overlapping steel patches');}
 }
 const concrete=[[0,ep,v=>fc*(2*v/ep-(v/ep)**2)],[ep,Infinity,()=>fc]],yieldStrain=fy/E,steel=[[-Infinity,-yieldStrain,()=>-fy],[-yieldStrain,yieldStrain,v=>E*v],[yieldStrain,Infinity,()=>fy]];
 const r=integral(outer,e,concrete);
 if(circular){for(const bar of bars){const c=diskIntegral(bar,h,e0,gx,gy,concrete),s=diskIntegral(bar,h,e0,gx,gy,steel);for(let i=0;i<3;i++)r[i]+=s[i]-c[i];}}
 else for(const a of patches){const p=rect(a.x0,a.x1,a.y0,a.y1),c=integral(p,e,concrete),s=integral(p,e,steel);for(let i=0;i<3;i++)r[i]+=s[i]-c[i];}
 if(!r.every(Number.isFinite))fail('Nonfinite section result');
 return {axialKN:r[0]/1000,momentXKNm:r[1]/1e6,momentYKNm:r[2]/1e6,steelAreaMm2:steelArea,concreteAreaMm2:b*h-steelArea,strain:{...f},signConvention:'Compression positive; Mx=integral(sigma*y), My=integral(sigma*x), geometric centroid; not a global right-hand-axis moment mapping.',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,...(circular?{physicalCircularStrain,stressIntegration:'material-band circular slice Gauss-Legendre 16'}:{}),limitations:[circular?'Explicit rectangular section with nonoverlapping circular steel; band-split numerical integration of steel and displaced concrete; no cover or detailing approval.':'Explicit rectangular section and nonoverlapping equivalent rectangular steel patches; no circular-bar geometry.','Evaluates a supplied admissible strain field only; no biaxial capacity surface, force-demand inversion, second-order, shear, torsion or code approval.']};
}
