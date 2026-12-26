// Explicit straight circular bars in a rectangular prismatic host. All geometry in mm.
import {meshTrig} from './rc-mesh-trig.js';
export function createRcLongitudinalBarSolids(p) {
 const fail=m=>{throw new RangeError(m);};
 const num=(v,n,min,max)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(n);return v;};
 const str=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(n);return v;};
 const vec=(v,n)=>{if(!Array.isArray(v)||v.length!==3)fail(n);return v.map(x=>num(x,n,-1e8,1e8));};
 const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 if(!p||typeof p!=='object')fail('input');
 const {sin,cos}=meshTrig(p.angularSampling);
 const hostId=str(p.hostId,'host id'),basis=str(p.geometrySource,'geometry source'),densitySource=str(p.densitySource,'density source'),clearanceSource=str(p.clearanceSource,'clearance source');
 const origin=vec(p.originMm,'origin'),end=vec(p.endMm,'end'),rawX=vec(p.sectionX,'section x');
 const delta=end.map((x,i)=>x-origin[i]),L=num(Math.hypot(...delta),'host length',1,1e6),z=delta.map(x=>x/L),nx=Math.hypot(...rawX);
 if(Math.abs(nx-1)>1e-10||Math.abs(dot(rawX,z))>1e-10)fail('section x must be unit and normal to host axis');
 const yy=cross(z,rawX),y=yy.map(v=>v/Math.hypot(...yy)),x=cross(y,z);
 const w=num(p.widthMm,'width',1,1e5),h=num(p.heightMm,'height',1,1e5),cover=num(p.sideCoverMm,'side cover',0,1e5),c0=num(p.startCoverMm,'start cover',0,L),c1=num(p.endCoverMm,'end cover',0,L),gap=num(p.minimumGapMm,'minimum gap',0,1e5),rho=num(p.densityKgM3,'density',1,30000),sides=num(p.sides,'mesh sides',8,256);
 if(!Number.isInteger(sides)||c0+c1>=L||!Array.isArray(p.bars)||!p.bars.length||p.bars.length>128)fail('bar count, sides or end covers');
 const len=L-c0-c1,ids=new Set();
 const bars=p.bars.map(b=>{const id=str(b?.id,'bar id');if(ids.has(id))fail('duplicate bar id');ids.add(id);const u=num(b.xMm,'bar x',-w/2,w/2),v=num(b.yMm,'bar y',-h/2,h/2),d=num(b.diameterMm,'bar diameter',1,100),r=d/2;const actualCover=Math.min(w/2-Math.abs(u),h/2-Math.abs(v))-r;if(actualCover<cover)fail('side cover');return {id,xMm:u,yMm:v,diameterMm:d,r,actualCoverMm:actualCover};});
 let minGap=null;
 for(let i=0;i<bars.length;i++)for(let j=0;j<i;j++){const a=bars[i],b=bars[j],g=Math.hypot(a.xMm-b.xMm,a.yMm-b.yMm)-a.r-b.r;if(g<gap)fail('bar clearance');minGap=minGap===null?g:Math.min(g,minGap);}
 const world=(u,v,t)=>origin.map((o,i)=>o+u*x[i]+v*y[i]+t*z[i]);
 const solids=bars.map(b=>{const {r,xMm:u,yMm:v}=b,vertices=[],triangles=[];for(const t of [c0,L-c1])for(let j=0;j<sides;j++){const a=2*Math.PI*j/sides;vertices.push(world(u+r*cos(a),v+r*sin(a),t));}for(let j=0;j<sides;j++){const k=(j+1)%sides;triangles.push([j,k,sides+k],[j,sides+k,sides+j]);}for(let j=1;j<sides-1;j++)triangles.push([0,j+1,j],[sides,sides+j,sides+j+1]);const area=Math.PI*r*r,volumeM3=area*len/1e9;return {...b,startMm:world(u,v,c0),endMm:world(u,v,L-c1),lengthMm:len,volumeM3,massKg:rho*volumeM3,mesh:{verticesMm:vertices,triangles},radialSagittaMm:2*r*sin(Math.PI/(2*sides))**2,meshVolumeM3:sides*r*r*sin(2*Math.PI/sides)*len/2e9};});
 return {hostId,geometrySource:basis,densitySource,clearanceSource,units:'mm',originMm:origin,endMm:end,axes:{x,y,z},lengthMm:L,widthMm:w,heightMm:h,startCoverMm:c0,endCoverMm:c1,minimumActualGapMm:minGap,solids,totalMassKg:solids.reduce((s,b)=>s+b.massKg,0),totalLengthMm:len*solids.length,scope:'explicit parallel straight bars only; nominal analytic quantities, inscribed mesh',regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
