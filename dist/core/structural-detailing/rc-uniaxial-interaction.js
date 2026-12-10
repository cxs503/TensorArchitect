/** Bounded sectional resistance, not a code check. All stresses MPa, lengths mm. */
import {checkJSON,plain,finite,text,id,rows,unique,hashJSON} from '../production-data.js';
const range=(v,l,a,b)=>finite(v,l,a,b);
function section(s){
 plain(s,['widthMm','depthMm','layers','concrete','steel','source'],'section');
 const b=range(s.widthMm,'widthMm',50,10000),h=range(s.depthMm,'depthMm',50,10000);
 text(s.source,'section source',4000);
 const c=plain(s.concrete,['strengthMPa','peakStrain','ultimateStrain','source'],'concrete');
 const fc=range(c.strengthMPa,'fc',1,200),ep=range(c.peakStrain,'peak strain',.0001,.02),eu=range(c.ultimateStrain,'ultimate strain',ep,.03);text(c.source,'concrete source',4000);
 const st=plain(s.steel,['yieldMPa','modulusMPa','ultimateStrain','source'],'steel');
 const fy=range(st.yieldMPa,'fy',10,2000),E=range(st.modulusMPa,'Es',10000,400000),es=range(st.ultimateStrain,'steel ultimate strain',Math.max(eu,fy/E),.2);text(st.source,'steel source',4000);
 const bars=rows(s.layers,'equivalent layers',64).map((l,i)=>{
  plain(l,['id','centerMm','thicknessMm','areaMm2','source'],'layer');
  const d=range(l.thicknessMm,'layer thickness',1,h),y=range(l.centerMm,'center',0,h),a=range(l.areaMm2,'area',1,b*d);text(l.source,'layer source',4000);
  if(y-d/2<=0||y+d/2>=h)throw new RangeError('Layer must be strictly inside section');
  return {id:id(l.id),lo:y-d/2,hi:y+d/2,w:a/d,a};
 }).sort((a,b)=>a.lo-b.lo);
 unique(bars.map(l=>l.id),'layer IDs');
 if(!bars.length||bars.some((l,i)=>i&&l.lo<bars[i-1].hi)||bars.reduce((v,l)=>v+l.a,0)>.04*b*h)throw new RangeError('Empty, overlapping or >4% equivalent reinforcement outside supported scope');
 return {b,h,fc,ep,eu,fy,E,es,bars};
}
const concrete=(e,s)=>e<=0?0:e>=s.ep?s.fc:s.fc*(2*(e/s.ep)-(e/s.ep)**2);
const steel=(e,s)=>Math.max(-s.fy,Math.min(s.fy,s.E*e));
// Exact two-point Gauss on each interval: concrete stress quadratic, moment cubic.
function integrate(s,e0,e1){
 const {b,h,bars}=s,g=(e1-e0)/h,breaks=[0,h,...bars.flatMap(l=>[l.lo,l.hi])];
 if(g!==0)for(const k of [0,s.ep,-s.fy/s.E,s.fy/s.E]){const y=(k-e0)/g;if(y>0&&y<h)breaks.push(y);}
 breaks.sort((a,b)=>a-b);let N=0,M=0;
 for(let i=1;i<breaks.length;i++){
  const m=(breaks[i]+breaks[i-1])/2,d=(breaks[i]-breaks[i-1])/2;if(d===0)continue;
  const w=bars.find(l=>m>l.lo&&m<l.hi)?.w??0;
  for(const sign of [-1,1]){const y=m+sign*d/Math.sqrt(3),e=e0+g*y,F=d*((b-w)*concrete(e,s)+w*steel(e,s));N+=F;M+=F*(h/2-y);}
 }
 return {axialKN:N/1000,momentKNm:M/1e6,strainAtTop:e0,strainAtBottom:e1};
}
// Fixed top/outermost tensile layer limits define one monotonic boundary path.
function state(s,t,reverse){
 const outer=reverse?s.h-s.bars[0].lo:s.bars.at(-1).hi;
 const top=t<=1?-s.es+t*(s.eu+s.es):s.eu;
 const far=t<=1?-s.es:-s.es+(t-1)*(s.eu+s.es);
 const bottom=top+(far-top)*s.h/outer;
 return reverse?integrate(s,bottom,top):integrate(s,top,bottom);
}
export function evaluateRcSectionStrain(input){
 checkJSON(input);plain(input,['section','strainAtTop','strainAtBottom'],'strain field');const s=section(input.section);
 const a=range(input.strainAtTop,'top strain',-1,s.eu),b=range(input.strainAtBottom,'bottom strain',-1,s.eu);
 if(s.bars.some(l=>[l.lo,l.hi].some(y=>Math.abs(a+(b-a)*y/s.h)>s.es+1e-12)))throw new RangeError('Steel strain limit exceeded');
 return integrate(s,a,b);
}
function boundaryAt(s,N,reverse,scale){
  let lo=0,hi=2,p;for(let i=0;i<85;i++){const mid=(lo+hi)/2;p=state(s,mid,reverse);if(p.axialKN<N)lo=mid;else hi=mid;}
  p=state(s,(lo+hi)/2,reverse);const residual=Math.abs(p.axialKN-N)/scale;
  if(residual>1e-8)throw new RangeError('Axial equilibrium failed');return {...p,relativeAxialResidual:residual};
 }

function momentBounds(s,axialKN,low,high){
 const scale=Math.max(1,Math.abs(low),Math.abs(high));
 const a=boundaryAt(s,axialKN,false,scale),b=boundaryAt(s,axialKN,true,scale);
 return {minMomentKNm:Math.min(a.momentKNm,b.momentKNm),maxMomentKNm:Math.max(a.momentKNm,b.momentKNm),topCompressionPath:a,bottomCompressionPath:b};
}

/** Section-only domain cuts at explicitly selected reference forces, without a design load case. */
export function rcMomentResistanceAtForces(input,forces){
 checkJSON(input);checkJSON(forces);
 const s=section(input),low=state(s,0,false).axialKN,high=state(s,2,false).axialKN;
 const values=rows(forces,'reference axial forces',100);
 if(!values.length)throw new RangeError('At least one reference axial force is required');
 return values.map(value=>{
  const axialKN=range(value,'reference axial force kN',-1e9,1e9);
  return {axialKN,axialDomainKN:[low,high],bounds:axialKN<low||axialKN>high?null:momentBounds(s,axialKN,low,high)};
 });
}
export async function checkRcUniaxialInteraction(input){
 checkJSON(input);plain(input,['format','schemaVersion','memberId','objectId','sourceResultSHA256','basis','section','cases'],'section check');
 if(input.format!=='tensorarchitect-rc-uniaxial-interaction'||input.schemaVersion!==1)throw new RangeError('Unsupported format');
 const memberId=id(input.memberId),objectId=id(input.objectId),sourceResultSHA256=text(input.sourceResultSHA256,'source result SHA-256',64),basis=text(input.basis,'design basis',4000);
 if(!/^[a-f0-9]{64}$/.test(sourceResultSHA256))throw new RangeError('Invalid source result SHA-256');
 const s=section(input.section),low=state(s,0,false).axialKN,high=state(s,2,false).axialKN;
 const cases=rows(input.cases,'signed simultaneous cases',1000);if(!cases.length)throw new RangeError('No load cases');
 unique(cases.map(c=>id(c.id)),'case IDs');
 const results=cases.map(c=>{
  plain(c,['id','station','axialKN','momentKNm','source'],'case');const station=text(c.station,'member station',160),source=text(c.source,'force source',4000),N=range(c.axialKN,'axialKN',-1e9,1e9),M=range(c.momentKNm,'momentKNm',-1e9,1e9);
  const common={id:c.id,station,source,axialKN:N,momentKNm:M};
  if(N<low||N>high)return {...common,passed:false,reason:'axial-outside-supported-section-domain',bounds:null,utilization:null};
  const bounds=momentBounds(s,N,low,high),min=bounds.minMomentKNm,max=bounds.maxMomentKNm;
  const passed=M>=min&&M<=max,span=max-min,utilization=span>1e-12?Math.abs(M-(max+min)/2)/(span/2):null;
  return {...common,passed,reason:passed?'within-explicit-sectional-domain':'moment-outside-supported-section-domain',bounds,utilization};
 });
 const ranked=results.filter(c=>c.utilization!==null).sort((a,b)=>b.utilization-a.utilization),failed=results.filter(c=>!c.passed);
 return {format:'tensorarchitect-rc-uniaxial-interaction-result',schemaVersion:1,memberId,objectId,sourceResultSHA256,basis,inputSHA256:await hashJSON(input),status:failed.length?'requires-correction':'calculated',axialDomainKN:[low,high],cases:results,failedCaseIds:failed.map(c=>c.id),controllingCaseId:failed.find(c=>c.bounds===null)?.id??ranked.find(c=>!c.passed)?.id??failed[0]?.id??ranked[0]?.id??null,signConvention:'Compression N positive; top compression gives positive M about geometric mid-depth. Simultaneous signed N/M only.',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit uniaxial plane sections, parabolic-plateau concrete without tension and elastic-perfectly-plastic steel, equivalent rectangular reinforcement bands, supplied strain/strength limits. Not a code-specific resistance model.','No second-order, shear, torsion, biaxial bending, confinement, fatigue, anchorage, physical circular bar arrangement or regulatory acceptance. Source result SHA is supplied, not independently authenticated.']};
}
