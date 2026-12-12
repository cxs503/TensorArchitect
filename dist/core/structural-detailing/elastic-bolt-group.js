/** Rigid planar plate and independent isotropic linear elastic fasteners. N, mm, N/mm, Nmm. Not a code resistance model. */
export function solveElasticBoltGroup(p){
 const fail=m=>{throw Error(m)},num=(v,n,lo,hi)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)fail(n);return v},str=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4096)fail(n);return v},vec=(v,n)=>{if(!Array.isArray(v)||v.length!==2)fail(n);return v.map(x=>num(x,n,-1e8,1e8))},cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
 if(!p||p.format!=='tensorarchitect-elastic-bolt-group'||p.schemaVersion!==1)fail('format');
 const source=str(p.source,'source');
 if(!Array.isArray(p.bolts)||p.bolts.length<2||p.bolts.length>256)fail('bolt count');
 const ids=new Set(),bolts=p.bolts.map(b=>{const id=str(b?.id,'bolt id');if(ids.has(id))fail('duplicate id');ids.add(id);return {id,positionMm:vec(b.positionMm,'position mm'),stiffnessNPerMm:num(b.stiffnessNPerMm,'stiffness N/mm',1e-6,1e12),capacityN:num(b.capacityN,'capacity N',1e-6,1e12),source:str(b.source,'bolt source')}});
 const l=p.load,load={id:str(l?.id,'load id'),source:str(l.source,'load source'),pointMm:vec(l.pointMm,'load point mm'),forceN:vec(l.forceN,'force N'),coupleNmm:num(l.coupleNmm,'couple Nmm',-1e16,1e16)};
 const origin=bolts.reduce((a,b)=>b.stiffnessNPerMm>a.stiffnessNPerMm?b:a).positionMm,local=bolts.map(b=>b.positionMm.map((x,i)=>x-origin[i]));
 for(let i=0;i<local.length;i++)for(let j=0;j<i;j++)if(Math.hypot(local[i][0]-local[j][0],local[i][1]-local[j][1])<1e-6)fail('coincident bolt centers');
 const K=bolts.reduce((s,b)=>s+b.stiffnessNPerMm,0);
 // Compute each relative vector as a weighted sum of pair differences, not
 // position minus a rounded centroid. This preserves the tiny stiff-bolt
 // lever arm when stiffness ratios approach the explicitly allowed limits.
 const relative=p=>[0,1].map(d=>{
  let sum=0,correction=0;
  for(const b of bolts){const term=(b.stiffnessNPerMm/K)*(p[d]-b.positionMm[d]),next=sum+term;correction+=Math.abs(sum)>=Math.abs(term)?(sum-next)+term:(term-next)+sum;sum=next;}
  return sum+correction;
 });
 const c=relative(origin).map(x=>-x),r=bolts.map(b=>relative(b.positionMm));
 const J=bolts.reduce((s,b,i)=>s+b.stiffnessNPerMm*(r[i][0]**2+r[i][1]**2),0);
 if(!Number.isFinite(J)||!(J>0))fail('torsional stiffness');
 const M=load.coupleNmm+cross(relative(load.pointMm),load.forceN),theta=M/J,u=load.forceN.map(f=>f/K);
 const demands=bolts.map((b,i)=>{const displacementMm=[u[0]-theta*r[i][1],u[1]+theta*r[i][0]],forceN=displacementMm.map(x=>x*b.stiffnessNPerMm),magnitudeN=Math.hypot(...forceN);return {...b,relativeToCentroidMm:r[i],displacementMm,forceN,magnitudeN,utilization:magnitudeN/b.capacityN}});
 const total=demands.reduce((s,b)=>s.map((x,i)=>x+b.forceN[i]),[0,0]),moment=demands.reduce((s,b,i)=>s+cross(r[i],b.forceN),0),forceResidualN=total.map((x,i)=>x-load.forceN[i]),momentResidualNmm=moment-M;
 const fs=Math.max(1e-30,Math.hypot(...load.forceN),demands.reduce((s,b)=>s+b.magnitudeN,0)),ms=Math.max(1e-30,Math.abs(M),demands.reduce((s,b,i)=>s+Math.hypot(...r[i])*b.magnitudeN,0));
 const normalizedForceResidual=Math.hypot(...forceResidualN)/fs,normalizedMomentResidual=Math.abs(momentResidualNmm)/ms;
 if(![J,theta,...u,...demands.flatMap(b=>[...b.forceN,b.utilization]),normalizedForceResidual,normalizedMomentResidual].every(Number.isFinite)||normalizedForceResidual>1e-9||normalizedMomentResidual>1e-9)fail('failed equilibrium');
 const controllingBolt=demands.reduce((a,b)=>b.utilization>a.utilization?b:a);
 return {format:'tensorarchitect-elastic-bolt-group-result',schemaVersion:1,source,load,centroidMm:c.map((x,i)=>x+origin[i]),translationAtCentroidMm:u,rotationRad:theta,translationalStiffnessNPerMm:K,torsionalStiffnessNmm:J,appliedMomentAtCentroidNmm:M,demands,controllingBoltId:controllingBolt.id,maxUtilization:controllingBolt.utilization,forceResidualN,momentResidualNmm,normalizedForceResidual,normalizedMomentResidual,status:controllingBolt.utilization<=1?'within-supplied-capacity':'requires-correction',regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
