// Open rectangular U-link, circular bar, two 90-degree bends and two inward 135-degree hooks.
// All geometry in local section x/y, mm; exact centreline, not an approved closed hoop.
const pi=Math.PI, q=Math.SQRT1_2;
const fail=m=>{throw new RangeError(m);};
const num=(x,n,lo,hi)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)fail(n);return x;};
const source=(x,n)=>{if(typeof x!=='string'||!x.trim())fail(n);return x;};
const point=(c,r,t)=>[c[0]+r*Math.cos(t),c[1]+r*Math.sin(t)];
export function createRcULinkGeometry(input){
 if(!input||typeof input!=='object')fail('input');
 const d=num(input.diameterMm,'diameter',1,100),w=num(input.outerWidthMm,'outer width',1,100000),h=num(input.outerHeightMm,'outer height',1,100000);
 const ri=num(input.innerRadiusMm,'inner radius',d/2,10000),r=ri+d/2;
 const l=num(input.tailLengthMm,'straight tail',d,100000),rho=num(input.densityKgM3,'density',1,30000),tol=num(input.chordToleranceMm,'chord tolerance',0.0001,100);
 const geometrySource=source(input.geometrySource,'geometry source'),densitySource=source(input.densitySource,'density source');
 const a=(w-d)/2,b=(h-d)/2,y=b-r;
 const tipX=-a+r+r*q+l*q,tipY=y+r*q-l*q;
 // Conservative separated-hook range: each hook stays on its own side, above lower bends.
 if(!(a>r&&b>r&&tipX<=-d/2&&tipY>=-b+r+d))fail('insufficient hook clearance or straight leg length');
 const segments=[];
 const line=(start,end)=>segments.push({kind:'line',start,end,lengthMm:Math.hypot(end[0]-start[0],end[1]-start[1])});
 const arc=(center,startAngleRad,sweepRad)=>segments.push({kind:'arc',center,radiusMm:r,startAngleRad,sweepRad,start:point(center,r,startAngleRad),end:point(center,r,startAngleRad+sweepRad),lengthMm:r*sweepRad});
 line([tipX,tipY],point([-a+r,y],r,pi/4));
 arc([-a+r,y],pi/4,3*pi/4);
 line([-a,y],[-a,-b+r]);arc([-a+r,-b+r],pi,pi/2);
 line([-a+r,-b],[a-r,-b]);arc([a-r,-b+r],3*pi/2,pi/2);
 line([a,-b+r],[a,y]);arc([a-r,y],0,3*pi/4);
 line(point([a-r,y],r,3*pi/4),[-tipX,tipY]);
 const polylineMm=[segments[0].start];
 let maxChordErrorMm=0;
 for(const s of segments){
  if(s.kind==='line'){polylineMm.push(s.end);continue;}
  // sagitta = 2r sin²(delta/4); cap delta to pi/2 even with a loose tolerance.
  const delta=Math.min(pi/2,4*Math.asin(Math.sqrt(Math.min(1,tol/(2*r)))));
  const n=Math.ceil(s.sweepRad/delta);
  if(n>4096)fail('arc sampling bound');
  const error=2*r*Math.sin(s.sweepRad/(4*n))**2;
  maxChordErrorMm=Math.max(maxChordErrorMm,error);
  for(let j=1;j<=n;j++)polylineMm.push(j===n?s.end:point(s.center,r,s.startAngleRad+s.sweepRad*j/n));
 }
 const cutLengthMm=segments.reduce((s,p)=>s+p.lengthMm,0),areaMm2=pi*d*d/4,volumeM3=areaMm2*cutLengthMm/1e9;
 return {geometrySource,densitySource,diameterMm:d,outerWidthMm:w,outerHeightMm:h,innerRadiusMm:ri,centerlineRadiusMm:r,tailLengthMm:l,densityKgM3:rho,chordToleranceMm:tol,segments,polylineMm,maxChordErrorMm,cutLengthMm,areaMm2,volumeM3,massKg:rho*volumeM3,minimumOppositeHookClearanceMm:-2*tipX-d,scope:'open planar U-link; nominal circular swept section; no fabrication allowance or regulatory check',closedHoop:false,regulatoryComplianceChecked:false,engineeringApproved:false};
}
