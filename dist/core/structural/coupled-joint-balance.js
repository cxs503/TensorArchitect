/** Reconstruct the joint-level equilibrium of an already executed coupled case.
 * No inferred ties, nodal loads, material or support. This is a force replay,
 * not an independent FE stiffness solution or design approval. SI units.
 */
export function reviewCoupledJointBalance(request,result){
 const fail=m=>{throw new RangeError(m)};
 const m=request.model, f=m.frame, tol=1e-8;
 if(result.modelSHA256!==request.expectedModelSHA256||result.sourceModelSHA256!==request.expectedSourceModelSHA256||
    result.sourceRevision!==request.expectedSourceRevision||result.caseId!==f.loadCases[0].id)fail('Stale coupled joint case');
 const idx=(items,label)=>{const v=new Map(items.map(x=>[x.id,x]));if(v.size!==items.length)fail('Duplicate '+label);return v};
 const vec=(a,n)=>{if(!Array.isArray(a)||a.length!==n||!a.every(Number.isFinite))fail('Invalid joint vector');return a};
 const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
 const norm=a=>Math.hypot(...a),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
 const unit=a=>{const n=norm(a);if(!n)fail('Degenerate joint member axis');return a.map(v=>v/n)};
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const nodes=idx(f.nodes,'input nodes'), rn=idx(result.frameNodes,'result nodes'), rm=idx(result.frameMembers,'result members'),rs=idx(result.surfaces,'result surfaces');
 if(nodes.size!==rn.size||rm.size!==f.members.length||rs.size!==m.plates.length+m.walls.length)fail('Joint coverage mismatch');
 const rows=new Map(),surfaceRows=[];
 for(const n of nodes.values()){
  const q=rn.get(n.id);if(!q||!eq(vec(n.position,3),vec(q.position,3)))fail('Joint position mismatch');
  rows.set(n.id,{nodeId:n.id,positionM:n.position.slice(),contributions:[],rawNodalAction:Array(6).fill(0),reaction:vec(q.reaction,6).slice()});
 }
 const add=(id,c)=>{const row=rows.get(id);if(!row)fail('Missing explicit joint '+id);row.contributions.push(c)};
 const seenLoads=new Set();
 if(f.loadCases.length!==1||f.loadCases[0].gravity||f.loadCases[0].memberLoads?.length)fail('Explicit nodal case only');
 for(const l of f.loadCases[0].nodalLoads){
  if(!rows.has(l.nodeId)||seenLoads.has(l.nodeId))fail('Invalid joint load identity');
  seenLoads.add(l.nodeId);rows.get(l.nodeId).rawNodalAction=[...vec(l.forces,3),...vec(l.moments,3)];
 }
 for(const e of f.members){
  const q=rm.get(e.id),a=nodes.get(e.from),b=nodes.get(e.to);
  if(!q||!a||!b||q.objectId!==e.objectId||q.from!==e.from||q.to!==e.to)fail('Member joint identity mismatch');
  const x=unit(b.position.map((v,i)=>v-a.position[i])),h=vec(e.localY,3),y=unit(h.map((v,i)=>v-dot(h,x)*x[i])),z=cross(x,y),axes=[x,y,z];
  if(!Array.isArray(q.localAxes)||q.localAxes.length!==3||axes.some((v,i)=>v.some((d,j)=>Math.abs(d-vec(q.localAxes[i],3)[j])>tol)))fail('Member joint axes mismatch');
  const v=vec(q.localEndForces,12);
  for(const [i,id] of [e.from,e.to].entries()){
   const global=[0,3].flatMap(offset=>[0,1,2].map(j=>axes.reduce((s,axis,k)=>s+axis[j]*v[6*i+offset+k],0)));
   add(id,{objectId:e.objectId,analysisId:e.id,kind:'frame',end:i?'to':'from',oppositeNodeId:i?e.from:e.to,action:global});
  }
 }
 for(const [type,parts] of [['plate',m.plates],['wall',m.walls]])for(const p of parts){
  const q=rs.get(p.id);if(!q||q.type!==type||q.objectId!==p.objectId)fail('Surface joint identity mismatch');
  const ss=idx(q.nodes,'surface result nodes'),links= new Map(q.connections.map(l=>[l.surfaceNodeId,l]));
  if(links.size!==q.connections.length||links.size!==p.connections.length)fail('Surface joint coverage mismatch');
  if(type==='wall'&&!['+X','+Y'].includes(p.model.axis))fail('Unsupported wall axis');
  // Audit every surface node, including nodes without frame links.
  const rawNodes=idx(p.model.nodes,'input surface nodes'),dim=type==='plate'?3:2;
  if(rawNodes.size!==ss.size)fail('Surface node coverage mismatch');
  for(const [id,raw] of rawNodes){
   const n=ss.get(id);if(!n||!Array.isArray(raw.fixed)||raw.fixed.length!==dim||raw.fixed.some(v=>typeof v!=='boolean')||typeof raw.supportSource!=='string'||!raw.supportSource.trim())fail('Surface node identity or support mismatch');
   let pos;
   if(type==='plate')pos=[raw.xM,raw.yM,p.elevationM];
   else{
    const match=/^W(\d+):(\d+)$/.exec(id);
    if(!match)fail('Invalid wall node identity');
    const i=Number(match[1]),j=Number(match[2]);
    if(i>p.model.subdivisionsU||j>p.model.subdivisionsV)fail('Invalid wall node indices');
    pos=p.model.originM.slice();pos[p.model.axis==='+X'?0:1]+=p.model.lengthM*i/p.model.subdivisionsU;pos[2]+=p.model.heightM*j/p.model.subdivisionsV;
    if(!eq(vec(raw.force,2),vec(n.localAppliedLoad,2)))fail('Wall nodal load mismatch');
   }
   if(vec(pos,3).some((v,i)=>Math.abs(v-vec(n.position,3)[i])>tol))fail('Surface node position mismatch');
   const residual=vec(n.localResidual,dim).slice(),applied=vec(n.localAppliedLoad,dim).slice(),linked=links.has(id);
   surfaceRows.push({objectId:p.objectId,analysisId:p.id,kind:type,surfaceNodeId:id,positionM:pos,frameNodeId:linked?links.get(id).frameNodeId:null,
    supportSource:raw.supportSource,localDofs:type==='plate'?['w','slopeX','slopeY']:['horizontal','vertical'],
    fixed:raw.fixed.slice(),localResidual:residual,localAppliedLoad:applied,
    unlinkedFreeResidual:linked?null:residual.map((v,i)=>raw.fixed[i]?null:v),
    independentSupportReaction:linked?null:residual.map((v,i)=>raw.fixed[i]?v:null)});
  }
  const used=new Set();
  for(const l of p.connections){
   const t=links.get(l.surfaceNodeId),n=ss.get(l.surfaceNodeId),fnode=nodes.get(l.frameNodeId);
   if(!t||!n||!fnode||t.frameNodeId!==l.frameNodeId||t.source!==l.source||used.has(l.surfaceNodeId)||
      vec(n.position,3).some((v,i)=>Math.abs(v-fnode.position[i])>tol))fail('Surface explicit joint mismatch');
   used.add(l.surfaceNodeId);
   const v=vec(n.localResidual,type==='plate'?3:2),action=Array(6).fill(0);
   if(type==='plate'){action[2]=-v[0];action[4]=v[1];action[3]=-v[2]}
   else{action[p.model.axis==='+X'?0:1]=v[0];action[2]=v[1]}
   add(l.frameNodeId,{objectId:p.objectId,analysisId:p.id,kind:type,surfaceNodeId:l.surfaceNodeId,connectionSource:l.source,action});
  }
 }
 const out=[...rows.values()];
 let forceScaleN=1e-30,momentScaleNm=1e-30;
 const span=Math.max(1,...[0,1,2].map(i=>Math.max(...out.map(n=>n.positionM[i]))-Math.min(...out.map(n=>n.positionM[i]))));
 for(const n of out){
  const terms=[...n.contributions.map(c=>c.action),n.rawNodalAction.map(v=>-v),n.reaction.map(v=>-v)];
  n.residual=Array.from({length:6},(_,i)=>terms.reduce((s,v)=>s+v[i],0));
  n.absoluteContributionScale=Array.from({length:6},(_,i)=>terms.reduce((s,v)=>s+Math.abs(v[i]),0));
  if(![...n.residual,...n.absoluteContributionScale].every(Number.isFinite))fail('Nonfinite joint equilibrium');
  forceScaleN=Math.max(forceScaleN,...n.absoluteContributionScale.slice(0,3));
  momentScaleNm=Math.max(momentScaleNm,...n.absoluteContributionScale.slice(3));
 }
 momentScaleNm=Math.max(momentScaleNm,forceScaleN*span);
 for(const n of out){
  n.relativeForceResidual= Math.max(...n.residual.slice(0,3).map(Math.abs))/forceScaleN;
  n.relativeMomentResidual= Math.max(...n.residual.slice(3).map(Math.abs))/momentScaleNm;
  n.hasCrossElevationFrameMembers=n.contributions.some(c=>c.kind==='frame'&&nodes.get(c.oppositeNodeId).position[2]!==n.positionM[2]);
 }
 let maxUnlinkedSurfaceForceResidual=0,maxUnlinkedSurfaceMomentResidual=0;
 for(const row of surfaceRows){
  if(row.unlinkedFreeResidual===null)continue;
  row.unlinkedFreeResidual.forEach((v,i)=>{
   if(v===null)return;
   if(row.kind==='plate'&&i>0)maxUnlinkedSurfaceMomentResidual=Math.max(maxUnlinkedSurfaceMomentResidual,Math.abs(v)/momentScaleNm);
   else maxUnlinkedSurfaceForceResidual=Math.max(maxUnlinkedSurfaceForceResidual,Math.abs(v)/forceScaleN);
  });
 }
 if(Math.max(maxUnlinkedSurfaceForceResidual,maxUnlinkedSurfaceMomentResidual)>tol)fail('Unlinked free surface node equilibrium failed');
 const maxForceResidual=Math.max(...out.map(n=>n.relativeForceResidual)),maxMomentResidual=Math.max(...out.map(n=>n.relativeMomentResidual));
 if(!Number.isFinite(maxForceResidual)||!Number.isFinite(maxMomentResidual)||Math.max(maxForceResidual,maxMomentResidual)>tol)fail('Coupled joint equilibrium failed');
 return {modelSHA256:result.modelSHA256,sourceModelSHA256:result.sourceModelSHA256,sourceRevision:result.sourceRevision,caseId:result.caseId,
  units:{force:'N',moment:'N m',position:'m'},forceScaleN,momentScaleNm,referenceLengthM:span,maxForceResidual,maxMomentResidual,
  rows:out,surfaceRows,storeyCuts:reviewStoreyCuts(m,out,surfaceRows,span,tol),maxUnlinkedSurfaceForceResidual,maxUnlinkedSurfaceMomentResidual,scope:'Existing explicitly linked frame joints only; surface residual includes surface load; footing reactions counted once via frame reactions. No inferred physical connections.',engineeringApproved:false,wholeBuildingVerified:false};
}

/** Upper free-body review immediately above each explicit frame elevation.
 * Whole objects only. No geometric ties, section interpolation, or inferred supports.
 * Loads at frame nodes on the cut belong to the lower assembly; loads carried by
 * upper surface objects stay with those objects, even at their boundary.
 */
function reviewStoreyCuts(m,rows,surfaceRows,span,tol){
 const cuts=[...new Set(rows.map(n=>n.positionM[2]))].sort((a,b)=>a-b).slice(0,-1);
 const frame=new Map(rows.map(n=>[n.nodeId,n]));
 const parts=[...m.frame.members.map(e=>({id:e.id,objectId:e.objectId,kind:'frame',nodes:[frame.get(e.from),frame.get(e.to)]})),
  ...[...m.plates.map(p=>({p,kind:'plate'})),...m.walls.map(p=>({p,kind:'wall'}))].map(({p,kind})=>({id:p.id,objectId:p.objectId,kind,p,nodes:surfaceRows.filter(n=>n.analysisId===p.id&&n.kind===kind)}))];
 const result=[];
 for(const elevationM of cuts){
  const upper=[],blocked=[];
  for(const p of parts){
   const zs=p.nodes.map(n=>n.positionM[2]),lo=Math.min(...zs),hi=Math.max(...zs);
   if(hi<=elevationM+tol)continue;
   if(lo<elevationM-tol)blocked.push({objectId:p.objectId,analysisId:p.id,reason:'unsplit-object-crosses-cut'});
   else if(p.kind==='plate'&&p.p.model.foundationModulusNPerM3!==0)blocked.push({objectId:p.objectId,analysisId:p.id,reason:'distributed-foundation-not-in-cut-audit'});
   else upper.push(p);
  }
  if(!upper.length&&!blocked.length)blocked.push({objectId:null,analysisId:null,reason:'no-upper-objects'});
  if(blocked.length){result.push({elevationM,status:'blocked',blocked,engineeringApproved:false});continue;}
  const terms=[],origin=[0,0,elevationM];
  const add=(kind,objectId,nodeId,pos,a)=>{
   const [x,y,z]=pos.map((v,i)=>v-origin[i]),[fx,fy,fz,mx,my,mz]=a;
   const wrench=[fx,fy,fz,mx+y*fz-z*fy,my+z*fx-x*fz,mz+x*fy-y*fx];
   if(!wrench.every(Number.isFinite))throw new RangeError('Nonfinite storey cut action');
   terms.push({kind,objectId,nodeId,wrench});
  };
  const local=(p,v)=>p.kind==='plate'?[0,0,-v[0],-v[2],v[1],0]:
   [p.p.model.axis==='+X'?v[0]:0,p.p.model.axis==='+Y'?v[0]:0,v[1],0,0,0];
  for(const n of rows)if(n.positionM[2]>elevationM+tol){
   add('frame-load',null,n.nodeId,n.positionM,n.rawNodalAction);
   add('frame-support',null,n.nodeId,n.positionM,n.reaction);
  }
  for(const p of upper){
   if(p.kind==='frame'){
    for(const n of p.nodes)if(Math.abs(n.positionM[2]-elevationM)<=tol){
     const c=n.contributions.find(c=>c.kind==='frame'&&c.analysisId===p.id);
     if(!c)throw new RangeError('Missing storey member action');
     add('cut-transfer',p.objectId,n.nodeId,n.positionM,c.action);
    }
    continue;
   }
   if(p.kind==='wall')for(const n of p.nodes)
    add('wall-load',p.objectId,n.surfaceNodeId,n.positionM,local(p,n.localAppliedLoad));
   else{
    // Independent exact polygon pressure integral and first moment; not FE assembled loads.
    const byId=new Map(p.p.model.nodes.map(n=>[n.id,n]));
    for(const e of p.p.model.elements){
     const v=e.nodeIds.map(id=>byId.get(id));
     for(const [i,j,k] of [[0,1,2],[0,2,3]]){
      const a=v[i],b=v[j],c=v[k],area=((b.xM-a.xM)*(c.yM-a.yM)-(c.xM-a.xM)*(b.yM-a.yM))/2;
      if(!(area>0))throw new RangeError('Invalid cut pressure triangle');
      add('plate-pressure',p.objectId,e.id,[(a.xM+b.xM+c.xM)/3,(a.yM+b.yM+c.yM)/3,p.p.elevationM],[0,0,-area*e.pressurePa,0,0,0]);
     }
    }
   }
   for(const n of p.nodes){
    if(n.frameNodeId!==null&&Math.abs(n.positionM[2]-elevationM)<=tol)
     add('cut-transfer',p.objectId,n.surfaceNodeId,n.positionM,local(p,n.localResidual));
    if(n.frameNodeId===null&&n.independentSupportReaction!==null)
     add('surface-support',p.objectId,n.surfaceNodeId,n.positionM,local(p,n.independentSupportReaction.map(v=>v===null?0:v)));
   }
  }
  const sum=ts=>Array.from({length:6},(_,i)=>ts.reduce((s,t)=>s+t.wrench[i],0));
  const transfer=sum(terms.filter(t=>t.kind==='cut-transfer')),other=sum(terms.filter(t=>t.kind!=='cut-transfer')),residual=sum(terms);
  const forceScale=Math.max(1e-30,...[0,1,2].map(i=>terms.reduce((s,t)=>s+Math.abs(t.wrench[i]),0)));
  const momentScale=Math.max(forceScale*span,...[3,4,5].map(i=>terms.reduce((s,t)=>s+Math.abs(t.wrench[i]),0)));
  const forceResidual=Math.max(...residual.slice(0,3).map(Math.abs))/forceScale,
   momentResidual=Math.max(...residual.slice(3).map(Math.abs))/momentScale;
  if(!Number.isFinite(forceResidual)||!Number.isFinite(momentResidual)||Math.max(forceResidual,momentResidual)>tol)
   throw new RangeError('Storey cut equilibrium failed at '+elevationM);
  result.push({elevationM,status:'balanced',originM:origin,upperObjects:upper.map(p=>({objectId:p.objectId,analysisId:p.id,kind:p.kind})),
   transfer,other,residual,forceResidual,momentResidual,terms,engineeringApproved:false});
 }
 return result;
}
