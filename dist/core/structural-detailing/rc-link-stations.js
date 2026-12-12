// Explicit longitudinal transverse-link stations, integer micrometres.
const MAX=100000000, LIMIT=20000;
const fail=m=>{throw new RangeError(m);};
const integer=(v,n,min=0,max=MAX)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail(n);return v;};
const source=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(n);return v;};
export function layoutRcLinkStations(p){
 if(!p||typeof p!=='object')fail('input');
 const hostId=source(p.hostId,'host id'),basis=source(p.basis,'geometry source');
 const length=integer(p.lengthUm,'host length',1),d=integer(p.diameterUm,'diameter',1,200000),clear=integer(p.minimumClearGapUm,'clear gap'),cover=integer(p.endCoverUm,'end cover');
 source(p.spacingSource,'spacing source');
 const first=integer(p.firstCenterUm,'first center',0,length),last=integer(p.lastCenterUm,'last center',0,length);
 if(first>=last||2*first<2*cover+d||2*(length-last)<2*cover+d)fail('center range or end cover');
 if(!Array.isArray(p.zones)||p.zones.length===0||p.zones.length>LIMIT)fail('zones');
 const seen=new Set();let prev=first,total=0;
 const zones=p.zones.map(z=>{
  const id=source(z?.id,'zone id');if(seen.has(id))fail('duplicate zone');seen.add(id);
  const start=integer(z.startUm,'zone start',0,length),end=integer(z.endUm,'zone end',0,length),max=integer(z.maxPitchUm,'maximum pitch',1);
  source(z.source,'zone source');if(start!==prev||end<=start||end>last)fail('noncontiguous or reversed zone');prev=end;
  const span=end-start,n=Math.ceil(span/max),minPitch=Math.floor(span/n),maxPitch=Math.ceil(span/n);total+=n;
  return {id,startUm:start,endUm:end,source:z.source,maxAllowedPitchUm:max,intervalCount:n,minPitchUm:minPitch,maxPitchUm:maxPitch,minClearGapUm:minPitch-d,pass:minPitch>=d+clear};
 });
 if(prev!==last)fail('incomplete coverage');
 const pass=zones.every(z=>z.pass);
 if(pass&&total+1>LIMIT)fail('station count exceeds supported limit');
 const stations=pass?[first]:[];
 if(pass)for(const z of zones)for(let j=1;j<=z.intervalCount;j++)stations.push(z.startUm+Math.floor(j*(z.endUm-z.startUm)/z.intervalCount));
 return {hostId,basis,spacingSource:p.spacingSource,units:'um',lengthUm:length,diameterUm:d,minimumClearGapUm:clear,endCoverUm:cover,firstCenterUm:first,lastCenterUm:last,zones,stationsUm:stations,count:pass?stations.length:null,pass,scope:'explicit longitudinal station layout only',regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
