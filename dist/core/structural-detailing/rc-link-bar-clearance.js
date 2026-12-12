// Local mm coordinates. Conditional nominal tube clearance, not a complete solid or code check.
export function checkRcLinkBarClearance(p) {
 const fail=m=>{throw new RangeError(m);};
 const num=(v,n,lo,hi)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)fail(n);return v;};
 const src=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(n);return v;};
 const array=(v,n,max)=>{if(!Array.isArray(v)||!v.length||v.length>max)fail(n);return v;};
 if(!p||typeof p!=='object')fail('input');
 const hostId=src(p.hostId,'host id'),geometrySource=src(p.geometrySource,'geometry source'),clearanceSource=src(p.clearanceSource,'clearance source');
 const L=num(p.lengthMm,'host length',1,1e6),required=num(p.minimumGapMm,'required gap',0,1e5),link=p.link;
 if(!link||typeof link!=='object')fail('link');
 const radius=num(link.diameterMm,'link diameter',1,100)/2,error=num(link.maxChordErrorMm,'Hausdorff bound',0,100),boundSource=src(link.boundSource,'bound source');
 const points=array(link.polylineMm,'polyline',8193).map(q=>{if(!Array.isArray(q)||q.length!==2)fail('point');return q.map(v=>num(v,'point coordinate',-1e5,1e5));});
 if(points.length<2)fail('short polyline');
 const segments=points.slice(1).map((b,i)=>{const a=points[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<1e-6)fail('degenerate segment');return {a,ux:dx/len,uy:dy/len,len};});
 let previous=-1;
 const stations=array(p.stationsMm,'stations',20000).map(v=>{num(v,'station',radius,L-radius);if(v<=previous)fail('unordered or duplicate station');previous=v;return v;});
 const ids=new Set();
 const bars=array(p.bars,'bars',128).map(b=>{const id=src(b?.id,'bar id');if(ids.has(id))fail('duplicate bar');ids.add(id);const x=num(b.xMm,'bar x',-1e5,1e5),y=num(b.yMm,'bar y',-1e5,1e5),r=num(b.diameterMm,'bar diameter',1,100)/2,start=num(b.startZMm,'start z',0,L),end=num(b.endZMm,'end z',0,L);if(end<=start)fail('reversed bar');return {id,x,y,r,start,end};});
 if(stations.length*bars.length>100000||segments.length*bars.length>2000000)fail('work limit');
 // A true planar centerline within the declared symmetric Hausdorff bound has a distance
 // within +/- error of the polyline distance. A numerical guard keeps near-boundary cases undecided.
 const guard=1e-7,results=[];let pass=true;
 for(const b of bars){let best=Infinity,index=-1,closest=null;
  for(let i=0;i<segments.length;i++){const s=segments[i],t=Math.max(0,Math.min(s.len,(b.x-s.a[0])*s.ux+(b.y-s.a[1])*s.uy)),q=[s.a[0]+t*s.ux,s.a[1]+t*s.uy],d=Math.hypot(b.x-q[0],b.y-q[1]);if(d<best){best=d;index=i;closest=q;}}
  const nominal=best-b.r-radius,lower=nominal-error-guard,upper=nominal+error+guard;
  for(const z of stations){const inside=z-radius>=b.start+guard&&z+radius<=b.end-guard;const status=!inside?'unsupported-end':lower>=required?'clear':upper<required?'below-required':'indeterminate';if(status!=='clear')pass=false;
   results.push({barId:b.id,stationMm:z,status,segmentIndex:index,closestPolylinePointMm:closest.slice(),nominalGapMm:inside?nominal:null,lowerGapMm:inside?lower:null,upperGapMm:inside?upper:null});}
 }
 return {hostId,geometrySource,clearanceSource,boundSource,units:'mm',minimumGapMm:required,maxChordErrorMm:error,numericalGuardMm:guard,pass,results,scope:'conditional nominal circular centerline-envelope gap only; explicit common axes and supplied symmetric Hausdorff bound; no link-link, end-cap or host cover check',regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
