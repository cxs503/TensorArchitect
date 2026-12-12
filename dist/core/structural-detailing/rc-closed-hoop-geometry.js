/** Nominal closed rounded rectangular ring, circular steel section, local mm.
 * Geometric closure only: no joint, hook, weld, force transfer or code approval.
 */
export function createRcClosedHoopGeometry(p){
 const fail=m=>{throw new RangeError(m);};
 const num=(v,lo,hi,n)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)fail(n);return v;};
 const source=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(n);return v;};
 const keys=['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','densityKgM3','surfaceChordToleranceMm','radialSides','stationMm','geometrySource','densitySource'];
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!keys.includes(k)))fail('explicit hoop inputs only');
 const d=num(p.diameterMm,1,100,'diameter'),a=d/2,w=num(p.outerWidthMm,1,100000,'outer width')-d,h=num(p.outerHeightMm,1,100000,'outer height')-d;
 const ri=num(p.innerRadiusMm,a,10000,'inner radius'),r=ri+a,rho=num(p.densityKgM3,1,30000,'density'),tol=num(p.surfaceChordToleranceMm,.0001,100,'surface chord tolerance');
 const sides=num(p.radialSides,8,128,'radial sides'),station=num(p.stationMm,-1e6,1e6,'station');
 if(!Number.isInteger(sides))fail('integer radial sides');
 const geometrySource=source(p.geometrySource,'geometry source'),densitySource=source(p.densitySource,'density source');
 if(w-2*r<=1e-5||h-2*r<=1e-5)fail('positive straight legs required');
 const n=Math.ceil((Math.PI/2)/Math.min(Math.PI/4,4*Math.asin(Math.sqrt(Math.min(1,tol/(2*(r+a)))))));
 const count=4*(n+1);if(count>4096||count*sides>120000)fail('mesh budget');
 const corners=[[w/2-r,-h/2+r, -Math.PI/2],[w/2-r,h/2-r,0],[-w/2+r,h/2-r,Math.PI/2],[-w/2+r,-h/2+r,Math.PI]];
 const rings=[];
 for(const [x,y,t0] of corners)for(let j=0;j<=n;j++){
  const t=t0+j*Math.PI/(2*n),c=Math.cos(t),s=Math.sin(t);
  rings.push({centerMm:[x+r*c,y+r*s],inward:[-c,-s]});
 }
 const verticesMm=[],triangles=[];
 for(const ring of rings)for(let j=0;j<sides;j++){
  const q=2*Math.PI*j/sides,b=a*Math.cos(q);
  verticesMm.push([ring.centerMm[0]+b*ring.inward[0],ring.centerMm[1]+b*ring.inward[1],station+a*Math.sin(q)]);
 }
 for(let i=0;i<count;i++)for(let j=0;j<sides;j++){
  const k=(j+1)%sides,next=(i+1)%count,A=i*sides+j,B=i*sides+k,C=next*sides+j,D=next*sides+k;
  triangles.push([A,B,C],[B,D,C]);
 }
 const centerlineLengthMm=2*(w+h-4*r)+2*Math.PI*r,enclosedCenterlineAreaMm2=w*h-(4-Math.PI)*r*r,steelAreaMm2=Math.PI*a*a,nominalVolumeMm3=steelAreaMm2*centerlineLengthMm;
 return {format:'tensorarchitect-rc-closed-hoop-geometry',schemaVersion:1,geometrySource,densitySource,diameterMm:d,outerWidthMm:p.outerWidthMm,outerHeightMm:p.outerHeightMm,innerRadiusMm:ri,centerlineRadiusMm:r,densityKgM3:rho,stationMm:station,centerlineLengthMm,enclosedCenterlineAreaMm2,steelAreaMm2,nominalVolumeMm3,nominalMassKg:nominalVolumeMm3*rho/1e9,ringCount:count,radialSides:sides,centerlineMm:rings.map(v=>v.centerMm),verticesMm,triangles,maxAxialSurfaceSagittaMm:2*(r+a)*Math.sin(Math.PI/(8*n))**2,radialSagittaMm:2*a*Math.sin(Math.PI/(2*sides))**2,geometricallyClosed:true,forceTransferVerified:false,anchorageVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false,scope:'ideal continuous rounded rectangular ring only; nominal geometry and quantity, no joint or fabrication allowance, host placement, torsion resistance or structural approval'};
}
