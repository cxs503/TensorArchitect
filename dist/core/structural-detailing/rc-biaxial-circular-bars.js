/** Physical circle geometry before equivalent-patch biaxial calculations; not code detailing. */
import {plain,id,finite,rows,unique} from '../production-data.js';
export function prepareRcBiaxialCircularBars(widthMm,depthMm,input,basis){
 const b=finite(widthMm,'width',50,10000),h=finite(depthMm,'depth',50,10000);
 const bars=rows(input,'explicit bars',64).map(v=>{
  plain(v,['id','xMm','depthMm','diameterMm'],'bar');
  const d=finite(v.diameterMm,'diameter',1,100),x=finite(v.xMm,'bar x',-b/2,b/2),z=finite(v.depthMm,'bar depth',0,h);
  const boundaryClearanceMm=Math.min(b/2-Math.abs(x),z,h-z)-d/2;
  if(!(boundaryClearanceMm>0))throw new RangeError('Circular bar must lie strictly inside section: '+id(v.id));
  return {id:id(v.id),xMm:x,depthMm:z,diameterMm:d,boundaryClearanceMm};
 });
 unique(bars.map(v=>v.id),'bar ids');
 if(!bars.length)throw new RangeError('No circular bars');
 let minimumPairClearanceMm=null;
 for(let i=0;i<bars.length;i++)for(let j=0;j<i;j++){
  const a=bars[i],z=bars[j],gap=Math.hypot(a.xMm-z.xMm,a.depthMm-z.depthMm)-(a.diameterMm+z.diameterMm)/2;
  if(!(gap>0))throw new RangeError('Circular bars must not overlap or touch: '+a.id+' / '+z.id);
  minimumPairClearanceMm=minimumPairClearanceMm===null?gap:Math.min(minimumPairClearanceMm,gap);
 }
 const patches=bars.map(v=>{const side=v.diameterMm*Math.sqrt(Math.PI)/2;return {id:v.id,xMm:v.xMm,yMm:h/2-v.depthMm,widthMm:side,depthMm:side,source:basis};});
 return {bars,patches,minimumBoundaryClearanceMm:Math.min(...bars.map(v=>v.boundaryClearanceMm)),minimumPairClearanceMm,scope:'Strict physical circle containment and separation only; no specified cover, minimum code spacing, anchorage or circular stress integration.'};
}

/** Check actual circular extremes without changing equivalent-patch stress integration.
 * Explicit circles must correspond one-to-one to the evaluated section patches. */
export function createRcBiaxialCircularStrainGuard(section,input){
 const {bars,patches}=prepareRcBiaxialCircularBars(section.widthMm,section.depthMm,input,section.source);
 const actual=rows(section.patches,'equivalent steel rectangles',64);
 if(actual.length!==patches.length||patches.some(p=>{
  const q=actual.find(v=>v.id===p.id);
  return !q||['xMm','yMm','widthMm','depthMm'].some(k=>q[k]!==p[k]);
 }))throw new RangeError('Circular bar / equivalent patch mapping mismatch');
 const limit=finite(section.steel.ultimateStrain,'steel ultimate strain',0,.2),h=section.depthMm;
 return strain=>{
  const e0=finite(strain.center,'center strain',-1,1),gx=finite(strain.gradientXPerMm,'gradient X',-1,1),gy=finite(strain.gradientYPerMm,'gradient Y',-1,1);
  const gradient=Math.hypot(gx,gy);let maximumAbsoluteStrain=-Infinity,controllingBarId=null;
  for(const bar of bars){
   const center=e0+gx*bar.xMm+gy*(h/2-bar.depthMm);
   const extreme=Math.abs(center)+bar.diameterMm/2*gradient;
   if(extreme>maximumAbsoluteStrain){maximumAbsoluteStrain=extreme;controllingBarId=bar.id;}
  }
  if(maximumAbsoluteStrain>limit+1e-12)throw new RangeError('Physical circular steel strain limit exceeded: '+controllingBarId);
  return {maximumAbsoluteStrain,steelUltimateStrain:limit,controllingBarId};
 };
}
