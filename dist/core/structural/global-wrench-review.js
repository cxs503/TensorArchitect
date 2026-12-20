/** Independent signed 3D static force/moment audit of a validated coupled result. Not a solver or physical approval. */
export function reviewGlobalWrench(model,result){
  const fail=m=>{throw new RangeError('Independent global wrench: '+m)};
  const index=rows=>{const m=new Map(rows.map(r=>[r.id,r]));if(m.size!==rows.length)fail('duplicate identity');return m};
  const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
  const f0=[0,0,0],m0=[0,0,0],f1=[0,0,0],m1=[0,0,0],sf=[0,0,0],sm=[0,0,0];
  function add(p,f,m,reaction=false){
    if(!vector(p,3)||!vector(f,3)||!vector(m,3))fail('nonfinite or malformed vector');
    const c=[p[1]*f[2]-p[2]*f[1],p[2]*f[0]-p[0]*f[2],p[0]*f[1]-p[1]*f[0]];
    for(let i=0;i<3;i++){
      (reaction?f1:f0)[i]+=f[i];(reaction?m1:m0)[i]+=c[i]+m[i];
      sf[i]+=Math.abs(f[i]);sm[i]+=Math.abs(c[i])+Math.abs(m[i]);
    }
  }
  const zero=[0,0,0],frame=index(model.frame.nodes),returned=index(result.frameNodes);
  const checkPosition=(a,b)=>{if(!vector(a,3)||!vector(b,3)||Math.hypot(...a.map((x,i)=>x-b[i]))>1e-8)fail('node position mismatch')};
  if(frame.size!==returned.size)fail('frame node coverage');
  for(const n of frame.values()){
    const v=returned.get(n.id);if(!v||!vector(v.reaction,6))fail('missing frame reaction');
    checkPosition(n.position,v.position);
    // Frame reactions already include the footing contribution at the frame node.
    add(n.position,v.reaction.slice(0,3),v.reaction.slice(3),true);
  }
  for(const l of model.frame.loadCases[0].nodalLoads){
    const n=frame.get(l.nodeId);if(!n)fail('unknown load node');add(n.position,l.forces,l.moments);
  }
  const surfaces=index(result.surfaces);
  if(surfaces.size!==model.plates.length+model.walls.length)fail('surface coverage');
  for(const [parts,plate] of [[model.plates,true],[model.walls,false]])for(const part of parts){
    const s=surfaces.get(part.id);
    if(!s||s.objectId!==part.objectId||s.type!==(plate?'plate':'wall'))fail('surface identity');
    const nodes=index(part.model.nodes),actual=index(s.nodes),ties=new Map(part.connections.map(c=>[c.surfaceNodeId,c.frameNodeId]));
    if(nodes.size!==actual.size||ties.size!==part.connections.length||JSON.stringify(part.connections)!==JSON.stringify(s.connections))fail('surface node or tie coverage');
    const axis=part.model.axis==='+X'?0:1;
    function position(n){
      if(plate)return [n.xM,n.yM,part.elevationM];
      if(!['+X','+Y'].includes(part.model.axis))fail('wall axis');
      const match=/^W(\d+):(\d+)$/.exec(n.id);if(!match)fail('wall grid identity');
      const p=part.model.originM.slice();p[axis]+=part.model.lengthM*Number(match[1])/part.model.subdivisionsU;p[2]+=part.model.heightM*Number(match[2])/part.model.subdivisionsV;return p;
    }
    for(const n of nodes.values()){
      const v=actual.get(n.id),p=position(n);
      if(!v||!vector(v.localResidual,plate?3:2))fail('missing surface residual');
      checkPosition(p,v.position);
      if(!plate){const f=[0,0,n.force[1]];f[axis]=n.force[0];add(p,f,zero)}
      if(ties.has(n.id)){
        const shared=frame.get(ties.get(n.id));if(!shared)fail('unknown shared node');checkPosition(p,shared.position);
        continue; // shared reactions are already included in frameNodes
      }
      const q=v.localResidual.map((x,i)=>n.fixed[i]?x:0);
      if(plate)add(p,[0,0,-q[0]],[-q[2],q[1],0],true);
      else{const f=[0,0,q[1]];f[axis]=q[0];add(p,f,zero,true)}
    }
    for(const id of ties.keys())if(!nodes.has(id))fail('unknown tied surface node');
    if(plate)for(const e of part.model.elements){
      const points=e.nodeIds.map(id=>{const n=nodes.get(id);if(!n)fail('unknown pressure node');return position(n)});
      if(points.length!==4||!Number.isFinite(e.pressurePa))fail('invalid pressure element');
      // Exact uniform pressure resultant and first moments on two triangles.
      // Three equal vertex weights per triangle integrate linear moment arms
      // exactly; no Q4 quadrature or assembled solver load vector is reused.
      for(const [a,b,c] of [[points[0],points[1],points[2]],[points[0],points[2],points[3]]]){
        const area=((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;
        if(!(area>0))fail('nonpositive triangle area');
        for(const p of [a,b,c])add(p,[0,0,-e.pressurePa*area/3],zero);
      }
    }
  }
  const forceErrorN=f0.map((x,i)=>x+f1[i]),momentErrorNm=m0.map((x,i)=>x+m1[i]);
  const rel=(v,s)=>Math.max(...v.map(Math.abs))/Math.max(1e-30,...s);
  const relativeForceError=rel(forceErrorN,sf),relativeMomentError=rel(momentErrorNm,sm);
  if(![...f0,...m0,...f1,...m1,...sf,...sm,relativeForceError,relativeMomentError].every(Number.isFinite)||Math.max(relativeForceError,relativeMomentError)>1e-8)fail('force or moment balance failed');
  return {referenceOriginM:[0,0,0],appliedForceN:f0,appliedMomentNm:m0,reactionForceN:f1,reactionMomentNm:m1,forceErrorN,momentErrorNm,relativeForceError,relativeMomentError,forceScaleN:sf,momentScaleNm:sm};
}


/** Calculation-book projection of the existing executed, case-bound joint audit.
 * Blocked cuts remain visible without numeric actions. Not engineering approval.
 */
export function summarizeStoreyCutReview(combinationId,result,joint){
  const fail=m=>{throw new RangeError('Calculation book storey cut: '+m)};
  if(!joint||joint.combinationId!==combinationId||joint.caseId!==result.caseId||
     joint.modelSHA256!==result.modelSHA256||joint.sourceModelSHA256!==result.sourceModelSHA256||
     joint.sourceRevision!==result.sourceRevision||!Array.isArray(joint.storeyCuts))fail('stale or missing audit');
  const seen=new Set(),vector=(v,n=6)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
  if(!Array.isArray(result.frameNodes)||!result.frameNodes.length||result.frameNodes.some(n=>!vector(n.position,3)))fail('missing frame elevations');
  const elevations=[...new Set(result.frameNodes.map(n=>n.position[2]))].sort((a,b)=>a-b).slice(0,-1);
  const span=Math.max(1,...[0,1,2].map(i=>Math.max(...result.frameNodes.map(n=>n.position[i]))-Math.min(...result.frameNodes.map(n=>n.position[i]))));
  if(!Number.isFinite(span)||joint.referenceLengthM!==span||joint.storeyCuts.length!==elevations.length)fail('cut elevation or reference length coverage');
  const cuts=joint.storeyCuts.map((c,i)=>{
    if(c.elevationM!==elevations[i]||seen.has(c.elevationM))fail('invalid elevation coverage');
    seen.add(c.elevationM);
    if(c.status==='blocked'){
      if(!Array.isArray(c.blocked)||!c.blocked.length||['transfer','other','residual','terms','forceResidual','momentResidual','originM','upperObjects'].some(k=>Object.hasOwn(c,k)))fail('invalid blocked cut');
      return {elevationM:c.elevationM,status:c.status,blocked:structuredClone(c.blocked),engineeringApproved:false};
    }
    if(c.status!=='balanced'||!vector(c.transfer)||!vector(c.other)||!vector(c.residual)||!vector(c.originM,3)||
       !Array.isArray(c.upperObjects)||!c.upperObjects.length||
       ![c.forceResidual,c.momentResidual].every(v=>Number.isFinite(v)&&v>=0&&v<=1e-8))fail('invalid balanced cut');
    // Re-accumulate the executed free-body terms before accepting a summary.
    // Receipt consistency only; not a second stiffness solve or source authorization.
    if(c.originM[0]!==0||c.originM[1]!==0||c.originM[2]!==c.elevationM||
       !Array.isArray(c.terms)||!c.terms.length)fail('missing cut term or origin evidence');
    const t=Array(6).fill(0),o=Array(6).fill(0),r=Array(6).fill(0),a=Array(6).fill(0);
    const kinds=['cut-transfer','frame-load','frame-support','wall-load','plate-pressure','surface-support'];
    for(const term of c.terms){
      if(!term||!kinds.includes(term.kind)||!vector(term.wrench))fail('invalid cut term');
      for(let j=0;j<6;j++){
        const v=term.wrench[j];(term.kind==='cut-transfer'?t:o)[j]+=v;r[j]+=v;a[j]+=Math.abs(v);
      }
    }
    const fs=Math.max(1e-30,...a.slice(0,3)),ms=Math.max(fs*span,...a.slice(3));
    const fr=Math.max(...r.slice(0,3).map(Math.abs))/fs,mr=Math.max(...r.slice(3).map(Math.abs))/ms;
    const matches=(u,v)=>u.every((x,j)=>Math.abs(x-v[j])<=1e-12*(j<3?fs:ms));
    if(![...t,...o,...r,...a,fs,ms,fr,mr].every(Number.isFinite)||Math.max(fr,mr)>1e-8||
       !matches(t,c.transfer)||!matches(o,c.other)||!matches(r,c.residual)||
       Math.abs(fr-c.forceResidual)>1e-12||Math.abs(mr-c.momentResidual)>1e-12)
      fail('cut signed wrench or normalized residual mismatch');
    return {elevationM:c.elevationM,status:c.status,originM:c.originM.slice(),
      transfer:c.transfer.slice(),other:c.other.slice(),residual:c.residual.slice(),
      forceResidual:c.forceResidual,momentResidual:c.momentResidual,
      upperObjects:structuredClone(c.upperObjects),engineeringApproved:false};
  });
  return {combinationId,caseId:result.caseId,modelSHA256:result.modelSHA256,sourceModelSHA256:result.sourceModelSHA256,
    sourceRevision:result.sourceRevision,units:{elevation:'m',force:'N',moment:'N m'},cuts,
    coverage:{total:cuts.length,balanced:cuts.filter(c=>c.status==='balanced').length,blocked:cuts.filter(c=>c.status==='blocked').length},
    wholeBuildingVerified:false,engineeringApproved:false};
}
