// Explicit open planar circular-bar sweep, mm. Local topology is not global interference validation.
export function createRcPlanarLinkSweep(input) {
 const fail=m=>{throw new RangeError(m);};
 const number=(v,lo,hi,label)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)fail(label);return v;};
 const integer=(v,lo,hi,label)=>{number(v,lo,hi,label);if(!Number.isInteger(v))fail(label);return v;};
 const point=(p,label)=>{if(!Array.isArray(p)||p.length!==2)fail(label);return p.map(v=>number(v,-1e6,1e6,label));};
 const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 if(!input||typeof input!=='object')fail('input');
 if(typeof input.geometrySource!=='string'||!input.geometrySource.trim())fail('geometry source');
 const d=number(input.diameterMm,1,100,'diameter'),a=d/2;
 const station=number(input.stationMm,-1e6,1e6,'station');
 const tol=number(input.surfaceChordToleranceMm,0.0001,100,'surface chord tolerance');
 const sides=integer(input.radialSides,8,128,'radial sides');
 if(!Array.isArray(input.segments)||input.segments.length<1||input.segments.length>64)fail('segments');
 const rings=[],spans=[];let length=0,maxAxialSag=0,prev=null;
 const radialSag=2*a*Math.sin(Math.PI/(2*sides))**2;
 function append(p,t) {
  if(rings.length>=4096||(rings.length+1)*sides>120000)fail('mesh size');
  rings.push({p,t});
 }
 for(const seg of input.segments) {
  if(!seg||typeof seg!=='object')fail('segment');
  let start,end,t0,t1,L,n=1,at;
  if(seg.kind==='line'){
   start=point(seg.start,'line start');end=point(seg.end,'line end');L=distance(start,end);
   if(L<1e-5)fail('short line');
   t0=t1=[(end[0]-start[0])/L,(end[1]-start[1])/L];
   at=u=>({p:[start[0]+u*(end[0]-start[0]),start[1]+u*(end[1]-start[1])],t:t0});
  } else if(seg.kind==='arc') {
   const c=point(seg.center,'arc center'),r=number(seg.radiusMm,0.5,10000,'arc radius');
   if(r<=a+1e-5)fail('nonpositive inner sweep radius');
   const theta=number(seg.startAngleRad,-100*Math.PI,100*Math.PI,'start angle'),sweep=number(seg.sweepRad,-Math.PI,Math.PI,'sweep');
   if(Math.abs(sweep)<1e-6)fail('short arc');
   const sign=Math.sign(sweep);
   at=u=>{const t=theta+sweep*u;return {p:[c[0]+r*Math.cos(t),c[1]+r*Math.sin(t)],t:[-sign*Math.sin(t),sign*Math.cos(t)]};};
   ({p:start,t:t0}=at(0));({p:end,t:t1}=at(1));L=r*Math.abs(sweep);
   for(const [name,p] of [['start',start],['end',end]])if(seg[name]!==undefined&&distance(point(seg[name],name),p)>1e-7)fail('arc endpoint mismatch');
   const delta=Math.min(Math.PI/4,4*Math.asin(Math.sqrt(Math.min(1,tol/(2*(r+a))))));
   n=Math.ceil(Math.abs(sweep)/delta);
   if(n>4095)fail('arc sampling bound');
   maxAxialSag=Math.max(maxAxialSag,2*(r+a)*Math.sin(sweep/(4*n))**2);
  } else fail('unsupported segment');
  if(prev&&(distance(prev.p,start)>1e-7||distance(prev.t,t0)>1e-8))fail('disconnected or non-tangent join');
  if(!prev)append(start,t0);
  for(let j=1;j<=n;j++){const {p,t}=at(j/n);append(p,t);}
  prev={p:end,t:t1};length+=L;spans.push({kind:seg.kind,lengthMm:L,intervals:n});
 }
 // The capped open-sweep contract cannot represent a closed centerline.
 // Reuse the existing join-position tolerance; coincident ends would emit duplicate caps.
 if(distance(rings[0].p,rings.at(-1).p)<=1e-7)fail('open centerline required: coincident ends');
 const vertices=[],triangles=[];
 for(const {p,t} of rings)for(let j=0;j<sides;j++){
  const q=2*Math.PI*j/sides,n=a*Math.cos(q);
  vertices.push([p[0]-t[1]*n,p[1]+t[0]*n,station+a*Math.sin(q)]);
 }
 for(let i=0;i<rings.length-1;i++)for(let j=0;j<sides;j++){
  const k=(j+1)%sides,A=i*sides+j,B=i*sides+k,C=(i+1)*sides+j,D=(i+1)*sides+k;
  triangles.push([A,B,C],[B,D,C]);
 }
 const first=vertices.length,last=first+1;vertices.push([...rings[0].p,station],[...rings.at(-1).p,station]);
 const end=(rings.length-1)*sides;
 for(let j=0;j<sides;j++){const k=(j+1)%sides;triangles.push([first,k,j],[last,end+j,end+k]);}
 return {geometrySource:input.geometrySource,diameterMm:d,stationMm:station,verticesMm:vertices,triangles,ringCount:rings.length,radialSides:sides,spans,nominalLengthMm:length,nominalVolumeMm3:Math.PI*a*a*length,maxAxialSurfaceSagittaMm:maxAxialSag,radialSagittaMm:radialSag,meshScope:'local planar circular sweep with end caps; topology only, nonlocal self-intersection and host clearance not checked',nonlocalIntersectionChecked:false,readyForConstruction:false};
}
