/** Exact intersection classification of horizontal flat-ended circular OUTER envelope and axis-aligned box in a room-local frame (m). Not material collision. Signed section criterion is not Euclidean distance or SAT gap. */
export function horizontalCylinderZoneRelation(start,end,diameter,min,max) {
 const eps=1e-8;
 const vec=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
 if(![start,end,min,max].every(vec)||!Number.isFinite(diameter)||diameter<=0||min.some((x,i)=>max[i]-x<=eps))throw new RangeError('invalid cylinder or box');
 const dx=end[0]-start[0],dy=end[1]-start[1],length=Math.hypot(dx,dy);
 if(length<=eps||Math.abs(end[2]-start[2])>eps)throw new RangeError('horizontal finite cylinder required');
 const u=[dx/length,dy/length],v=[-u[1],u[0]];
 let poly=[[min[0],min[1]],[max[0],min[1]],[max[0],max[1]],[min[0],max[1]]].map(p=>{
  const x=p[0]-start[0],y=p[1]-start[1];return [x*u[0]+y*u[1],x*v[0]+y*v[1]];
 });
 const axialGapM=Math.max(-Math.max(...poly.map(p=>p[0])),Math.min(...poly.map(p=>p[0]))-length);
 const relation=g=>g>eps?'separated':g< -eps?'overlap':'boundary-review';
 if(axialGapM>0)return {relation:relation(axialGapM),axialGapM,radialGapM:null,signedSectionGapM:axialGapM,maxSignedProjectionGapM:null};
 function clip(points,bound,side){
  const out=[];
  for(let i=0;i<points.length;i++){
   const a=points[i],b=points[(i+1)%points.length],ia=side*(a[0]-bound)>=0,ib=side*(b[0]-bound)>=0;
   if(ia)out.push(a);
   if(ia!==ib){const t=(bound-a[0])/(b[0]-a[0]);out.push([bound,a[1]+t*(b[1]-a[1])]);}
  }
  return out;
 }
 poly=clip(clip(poly,0,1),length,-1);
 if(!poly.length)return {relation:'boundary-review',axialGapM,radialGapM:null,signedSectionGapM:null,maxSignedProjectionGapM:null};
 const ylo=Math.min(...poly.map(p=>p[1])),yhi=Math.max(...poly.map(p=>p[1]));
 const radialGapM=Math.hypot(Math.max(ylo,-yhi,0),Math.max(min[2]-start[2],start[2]-max[2],0))-diameter/2;
 const signedSectionGapM=Math.max(axialGapM,radialGapM);
 return {relation:relation(signedSectionGapM),axialGapM,radialGapM,signedSectionGapM,maxSignedProjectionGapM:null};
}
