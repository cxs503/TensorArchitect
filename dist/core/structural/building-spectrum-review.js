/** Explicit single horizontal direction pseudo-acceleration response of current coupled modes. SI. */
import {checkJSON,plain,rows,id,unique,finite,text} from '../production-data.js';
import {assembleFrame3DSystem} from '../structural-frame3d.js';
import {equalDampingCQCCorrelation} from '../structural-advanced.js';
const fail=m=>{throw new RangeError(m);};
function combine(v,c){
 let q=0,scale=0;
 for(let i=0;i<v.length;i++)for(let j=0;j<v.length;j++){const term=v[i]*c[i][j]*v[j];q+=term;scale+=Math.abs(term);}
 if(!Number.isFinite(q)||q < -1e-12*Math.max(Number.MIN_VALUE,scale))fail('Invalid CQC quadratic form');
 return Math.sqrt(Math.max(0,q));
}
// Elastic nodal restoring actions K_local T u, not total dynamic section actions.
function recoverMemberActions(model,frameNodes,modes,index,c,raw){
 const p=plain(raw,['source'],'member action review');text(p.source,'member action source',4000);
 if(!model?.frame||!Array.isArray(model.plates)||!Array.isArray(model.walls)||!Array.isArray(model.footings))fail('Current coupled model required for member actions');
 const a=assembleFrame3DSystem(model.frame);
 if(a.model.nodes.length!==frameNodes.length||a.model.nodes.some((n,i)=>n.id!==frameNodes[i].id||n.position.some((x,j)=>x!==frameNodes[i].position[j])))fail('Member action frame node identity/order mismatch');
 const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
 const members=a.prepared.map(e=>{
  const signed=modes.map(m=>{
   const q=e.dofs.map(d=>index.has(d)?finite(m.vector[index.get(d)],'modal vector component')*m.modalCoordinate:0);
   const local=e.T.map(row=>dot(row,q)),forces=e.k.map(row=>dot(row,local));
   if(!Array.from(forces).every(Number.isFinite))fail('Nonfinite elastic modal member action');
   return {mode:m.mode,localEndActions:Array.from(forces)};
  });
  return {memberId:e.member.id,objectId:e.member.objectId,from:e.member.from,to:e.member.to,localAxes:e.axes,lengthM:e.L,
   modalActions:signed,peakAbsoluteLocalEndActions:Array.from({length:12},(_,j)=>combine(signed.map(x=>x.localEndActions[j]),c))};
 });
 return {source:p.source,method:'elastic-restoring-K-local-T-u-then-CQC',
  localEndActionOrder:['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'],
  units:{force:'N',moment:'N·m'},frameMemberCount:members.length,members,
  excludedWallObjectIds:model.walls.map(v=>v.objectId),excludedPlateObjectIds:model.plates.map(v=>v.objectId),excludedFootingObjectIds:model.footings.map(v=>v.objectId),
  simultaneousSignedState:false,designActionsApproved:false,
  limitations:['Elastic restoring nodal actions only; distributed inertia, geometric stiffness, missing mass, wall/plate actions and foundation reactions are not recovered here.','CQC component peaks are not simultaneous signed design force vectors; no seismic load combinations or RC design approval.']};
}
// Nested prefixes of one mass-normalized eigenbasis: diagnostic, not a proof of full-spectrum convergence.
function reviewModeTruncation(raw,modes,c,channels,represented,threshold,toleranceKeys=['displacementM','driftRatio','forceN','momentNm']){
 const p=plain(raw,['source','modeCounts','relativeTolerance','absoluteTolerances'],'mode truncation review');
 text(p.source,'mode truncation source',4000);
 const counts=rows(p.modeCounts,'mode truncation counts',8);
 if(counts.length<2||counts.some((n,i)=>!Number.isInteger(n)||n<1||n>modes.length||(i>0&&n<=counts[i-1]))||counts.at(-1)!==modes.length)
  fail('Mode truncation counts must increase and end at the solved mode count');
 const rel=finite(p.relativeTolerance,'mode truncation relative tolerance',0,1);
 const a=plain(p.absoluteTolerances,toleranceKeys,'absolute response tolerances');
 for(const k of toleranceKeys)finite(a[k],k+' absolute tolerance',1e-15,1e6);
 const prefixes=counts.map(n=>{
  const corr=c.slice(0,n).map(row=>row.slice(0,n));
  const mass=modes.slice(0,n).reduce((s,m)=>s+m.effectiveMassKg,0);
  return {modeCount:n,effectiveMassKg:mass,representedMassRatio:mass/represented,
   peaks:channels.map(v=>combine(v.signed.slice(0,n),corr))};
 });
 const comparisons=prefixes.slice(1).map((cur,i)=>{
  const prev=prefixes[i],checks=channels.map((v,j)=>{
   const x=prev.peaks[j],y=cur.peaks[j],delta=Math.abs(y-x),limit=a[v.kind]+rel*Math.max(Math.abs(x),Math.abs(y));
   return {channel:v.id,kind:v.kind,previousPeak:x,currentPeak:y,absoluteChange:delta,tolerance:limit,passed:delta<=limit,utilization:delta/limit};
  });
  const worst=checks.reduce((x,y)=>y.utilization>x.utilization?y:x);
  return {fromModeCount:prev.modeCount,toModeCount:cur.modeCount,checkedChannelCount:checks.length,
   failedChannelCount:checks.filter(v=>!v.passed).length,worstChannel:worst,failedChannels:checks.filter(v=>!v.passed),passed:checks.every(v=>v.passed)};
 });
 const final=prefixes.at(-1),responsePassed=comparisons.at(-1).passed,massPassed=final.representedMassRatio+1e-10>=threshold;
 return {source:p.source,method:'nested-prefix-CQC-same-solved-basis',relativeTolerance:rel,absoluteTolerances:a,
  prefixes:prefixes.map(({peaks,...v})=>v),comparisons,channelCount:channels.length,responsePassed,massPassed,
  passed:responsePassed&&massPassed,completeSpectrumVerified:false,engineeringApproved:false,
  limitations:['Only the last two explicitly requested prefixes determine responsePassed; earlier failures remain recorded.','Convergence covers the returned response channels and represented directional mass only. Unmodeled mass, omitted higher modes, missing-mass correction and engineering approval are not established.']};
}
export function reviewCoupledSpectrum(modal,frameNodes,raw,currentModel=null){
 const p=plain(checkJSON(raw),['direction','spectrum','minimumModeledMassRatio','driftPairs','memberForceReview','modeTruncationReview'],'coupled spectrum review');
 if(!['X','Y'].includes(p.direction))fail('Explicit horizontal X or Y direction required');
 const axis=p.direction==='X'?0:1,threshold=finite(p.minimumModeledMassRatio,'modeled mass threshold',.01,1);
 const s=plain(p.spectrum,['kind','units','source','dampingRatio','interpolation','outOfRange','points'],'spectrum');
 if(s.kind!=='pseudo-acceleration'||s.interpolation!=='linear'||s.outOfRange!=='error')fail('Explicit pseudo-acceleration, linear interpolation and no extrapolation required');
 plain(s.units,['period','acceleration'],'spectrum units');
 if(s.units.period!=='s'||s.units.acceleration!=='m/s²')fail('Spectrum units must be s and m/s²');
 text(s.source,'spectrum source',4000);
 const z=finite(s.dampingRatio,'damping ratio',1e-6,.5);
 const points=rows(s.points,'spectrum points',1000).map(v=>{
  plain(v,['period','acceleration'],'spectrum point');
  return {period:finite(v.period,'period',0,1e8),acceleration:finite(v.acceleration,'acceleration',0,1e6)};
 });
 if(points.length<2||points.some((v,i)=>i>0&&v.period<=points[i-1].period))fail('Spectrum periods must be strictly increasing');
 const at=T=>{
  if(T<points[0].period||T>points.at(-1).period)fail('Mode period outside explicit spectrum');
  const i=points.findIndex(v=>v.period>=T);if(i===0)return points[0].acceleration;
  const a=points[i-1],b=points[i];return a.acceleration+(b.acceleration-a.acceleration)*(T-a.period)/(b.period-a.period);
 };
 if(modal?.format!=='tensorarchitect-multi-surface-modal-result'||!modal.modes.length)fail('Current coupled modal result required');
 const represented=finite(modal.mass.representedKg[axis],'represented mass',Number.MIN_VALUE),projected=finite(modal.mass.projectedKg[axis],'projected mass',Number.MIN_VALUE);
 const free=modal.freeDofIndices,index=new Map(free.map((x,i)=>[x,i]));
 if(index.size!==free.length)fail('Duplicate free DOFs');
 const modes=modal.modes.map(m=>{
  const w2=finite(m.eigenvaluePerS2,'eigenvalue',Number.MIN_VALUE),T=finite(m.periodS,'modal period',Number.MIN_VALUE);
  if(Math.abs(T*Math.sqrt(w2)/(2*Math.PI)-1)>1e-10)fail('Inconsistent modal period');
  const gamma=finite(m.participationFactorsKgSqrt?.[axis],'signed participation'),mass=finite(m.effectiveMassKg[axis],'effective mass',0);
  if(Math.abs(gamma*gamma-mass)>1e-10*Math.max(1e-30,mass))fail('Inconsistent participation mass');
  const Sa=at(T),q=gamma*Sa/w2;
  if(m.freeMassNormalizedVector.length!==free.length)fail('Modal vector length mismatch');
  return {mode:m.mode,omega:Math.sqrt(w2),periodS:T,spectralAccelerationMPerS2:Sa,participationKgSqrt:gamma,effectiveMassKg:mass,modalCoordinate:q,equivalentDirectionalInertiaN:mass*Sa,vector:m.freeMassNormalizedVector};
 });
 const c=modes.map(a=>modes.map(b=>equalDampingCQCCorrelation(a.omega,b.omega,z)));
 const u=(m,i)=>{const j=index.get(6*i+axis);return j===undefined?0:finite(m.vector[j],'modal vector component')*m.modalCoordinate;};
 const nodes=frameNodes.map((n,i)=>({nodeId:n.id,positionM:n.position,peakDisplacementM:combine(modes.map(m=>u(m,i)),c)}));
 const byId=new Map(frameNodes.map((n,i)=>[n.id,i]));
 if(byId.size!==frameNodes.length)fail('Duplicate frame node IDs');
 const pairs=rows(p.driftPairs,'explicit drift pairs',1000);
 unique(pairs.map(v=>id(v.id,'pair ID')),'drift pair IDs');
 const drift=pairs.map(v=>{
  plain(v,['id','lowerNodeId','upperNodeId','source'],'drift pair');text(v.source,'drift pair source',4000);
  const l=byId.get(id(v.lowerNodeId)),h=byId.get(id(v.upperNodeId));
  if(l===undefined||h===undefined)fail('Unknown drift pair node');
  const a=frameNodes[l].position,b=frameNodes[h].position,H=b[2]-a[2];
  if(!(H>0)||Math.hypot(b[0]-a[0],b[1]-a[1])>1e-8)fail('Drift pair must be vertically aligned with positive height');
  const relative=modes.map(m=>u(m,h)-u(m,l)),peak=combine(relative,c);
  return {id:v.id,lowerNodeId:v.lowerNodeId,upperNodeId:v.upperNodeId,source:v.source,heightM:H,modalRelativeDisplacementM:relative,peakRelativeDisplacementM:peak,peakDriftRatio:peak/H};
 });
 const cumulative=modes.reduce((a,m)=>a+m.effectiveMassKg,0);
 if(cumulative>projected*(1+1e-9)||projected>represented*(1+1e-9))fail('Inconsistent directional mass coverage');
 const ratio=cumulative/represented;
 const memberForceReview=Object.hasOwn(p,'memberForceReview')?recoverMemberActions(currentModel,frameNodes,modes,index,c,p.memberForceReview):null;
 const truncation=Object.hasOwn(p,'modeTruncationReview')?reviewModeTruncation(p.modeTruncationReview,modes,c,[
  {id:'directional-inertia',kind:'forceN',signed:modes.map(m=>m.equivalentDirectionalInertiaN)},
  ...frameNodes.map((n,i)=>({id:'node:'+n.id,kind:'displacementM',signed:modes.map(m=>u(m,i))})),
  ...drift.flatMap(v=>[{id:'relative:'+v.id,kind:'displacementM',signed:v.modalRelativeDisplacementM},{id:'drift:'+v.id,kind:'driftRatio',signed:v.modalRelativeDisplacementM.map(x=>x/v.heightM)}]),
  ...(memberForceReview?memberForceReview.members.flatMap(m=>memberForceReview.localEndActionOrder.map((key,j)=>({id:'member:'+m.memberId+':'+key,kind:j%6<3?'forceN':'momentNm',signed:m.modalActions.map(x=>x.localEndActions[j])}))):[])
 ],represented,threshold):null;
 return {format:'tensorarchitect-coupled-spectrum-review',schemaVersion:1,sourceRevision:modal.sourceRevision,sourceModelSHA256:modal.sourceModelSHA256,modelSHA256:modal.modelSHA256,modalInputSHA256:modal.inputSHA256,
  direction:p.direction,spectrum:s,combination:'CQC',correlationMatrix:c,modes:modes.map(({vector,...v})=>v),frameNodes:nodes,driftPairs:drift,
  equivalentDirectionalInertiaPeakN:combine(modes.map(m=>m.equivalentDirectionalInertiaN),c),
  massCheck:{representedKg:represented,projectedKg:projected,cumulativeEffectiveKg:cumulative,omittedRepresentedKg:Math.max(0,represented-cumulative),ratio,minimumModeledMassRatio:threshold,passed:ratio+1e-10>=threshold},
  ...(memberForceReview?{memberForceReview}:{}),...(truncation?{modeTruncationReview:truncation}:{}),
  engineeringApproved:false,wholeBuildingVerified:false,readyForConstruction:false,
  limitations:['Candidate elastic response only for the supplied direction, equal damping and modeled DOFs. CQC peak components are not simultaneous signed states.','Selected aligned frame node pairs are explicit witnesses, not automatic whole-floor drift coverage. Equivalent directional modal inertia is not the total foundation reaction.','No missing-mass or rigid response correction, full-spectrum convergence guarantee, orthogonal direction combination, approved member design forces, code spectrum selection or seismic approval. Directional represented mass excludes unmodeled structural/nonstructural mass.']};
}

/** Element-center elastic surface actions of the same solved coupled modes.
 * Wall CST in-plane only; plate MITC4 bending/shear only; no inferred support or design state. */
export function reviewCoupledSurfaceActions(modal,spectrum,assembly,raw){
 const p=plain(checkJSON(raw),['source','modeTruncationReview'],'surface force review'),source=text(p.source,'surface action source',4000);
 if(!assembly||assembly.sha!==modal.modelSHA256||assembly.p.expectedSourceModelSHA256!==modal.sourceModelSHA256||
    assembly.p.expectedSourceRevision!==modal.sourceRevision||spectrum?.modalInputSHA256!==modal.inputSHA256||
    spectrum.modelSHA256!==modal.modelSHA256||spectrum.sourceRevision!==modal.sourceRevision||
    spectrum.sourceModelSHA256!==modal.sourceModelSHA256)fail('Stale coupled surface action binding');
 const free=modal.freeDofIndices,index=new Map(free.map((d,i)=>[d,i])),n=modal.modes.length;
 if(index.size!==free.length||assembly.free.length!==free.length||assembly.free.some((d,i)=>d!==free[i])||
    !n||spectrum.modes.length!==n||spectrum.modes.some((m,i)=>m.mode!==modal.modes[i].mode)||
    spectrum.correlationMatrix.length!==n||spectrum.correlationMatrix.some(row=>row.length!==n))fail('Coupled surface action DOF or mode order mismatch');
 // The source/model hashes identify the solved basis, not mutable spectrum result fields.
 // Replay only the scalar spectrum (no member or drift recovery) before consuming it.
 // Exact comparisons are intentional for the same deterministic calculation and JSON roundtrip.
 if(spectrum.format!=='tensorarchitect-coupled-spectrum-review'||spectrum.schemaVersion!==1||spectrum.combination!=='CQC')
  fail('Invalid coupled spectrum result');
 const replay=reviewCoupledSpectrum(modal,assembly.m.frame.nodes,{
  direction:spectrum.direction,spectrum:spectrum.spectrum,
  minimumModeledMassRatio:spectrum.massCheck?.minimumModeledMassRatio,driftPairs:[]
 });
 const scalarKeys=['mode','omega','periodS','spectralAccelerationMPerS2','participationKgSqrt','effectiveMassKg','modalCoordinate','equivalentDirectionalInertiaN'];
 if(replay.modes.some((m,i)=>scalarKeys.some(k=>m[k]!==spectrum.modes[i][k]))||
    replay.correlationMatrix.some((row,i)=>row.some((v,j)=>v!==spectrum.correlationMatrix[i][j]))||
    Object.keys(replay.massCheck).some(k=>replay.massCheck[k]!==spectrum.massCheck[k]))
  fail('Coupled surface spectrum replay mismatch');
 const count=assembly.parts.reduce((sum,v)=>sum+v.a.elements.length,0);
 if(count*n>15000)fail('Surface mode-element review budget exceeded; reduce requested scope only with explicit review');
 const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
 const modeDisplacements=modal.modes.map((m,i)=>{
  if(m.freeMassNormalizedVector.length!==free.length)fail('Surface modal vector length mismatch');
  const c=finite(spectrum.modes[i].modalCoordinate,'surface modal coordinate');
  return m.freeMassNormalizedVector.map(v=>finite(v,'surface modal vector')*c);
 });
 const surfaces=assembly.parts.map(v=>{
  const {a,map,dim,sign}=v,isWall=v.type==='wall';
  if(!isWall&&v.type!=='plate')fail('Unsupported modal surface type');
  const componentOrder=isWall?['sigmaU','sigmaZ','tauUZ','Nu','Nz','Nuz']:['Mu','Mv','Muv','Qu','Qv'];
  const componentUnits=isWall?['Pa','Pa','Pa','N/m','N/m','N/m']:['N·m/m','N·m/m','N·m/m','N/m','N/m'];
  const local=modeDisplacements.map(u=>map.map((d,j)=>(index.has(d)?u[index.get(d)]:0)*(v.links.has(Math.floor(j/dim))?sign[j%dim]:1)));
  const elements=a.elements.map(e=>{
   const modalActions=local.map((q,i)=>{
    const ue=e.dof.map(j=>q[j]);let values;
    if(isWall){const strain=e.B.map(row=>dot(row,ue)),stress=e.D.map(row=>dot(row,strain));values=[...stress,...stress.map(x=>x*a.parameters.thicknessM)];}
    else{const {B,g}=a.matrix(e,0,0),curvature=B.map(row=>dot(row,ue));values=[...a.Db.map(row=>dot(row,curvature)),...g.map(row=>a.S*dot(row,ue))];}
    if(!values.every(Number.isFinite))fail('Nonfinite modal surface action');
    return {mode:modal.modes[i].mode,components:values};
   });
   return {elementId:e.id,nodeIds:isWall?e.nodeIds:e.ids.map(i=>a.nodes[i].id),modalActions,
    peakAbsoluteComponents:componentOrder.map((_,j)=>combine(modalActions.map(m=>m.components[j]),spectrum.correlationMatrix))};
  });
  return {surfaceId:v.id,objectId:v.objectId,type:v.type,localAxes:isWall?[(a.axis===0?'X':'Y'),'Z']:['X','Y'],componentOrder,componentUnits,
   sampling:isWall?'constant-CST':'Q4-center-MITC4',elements};
 });
 // Separate modal truncation of actual signed element responses from the frame gate.
 const toleranceKeys=['stressPa','membraneForceNPerM','plateMomentNmPerM','transverseShearNPerM'];
 let truncation=null;
 if(Object.hasOwn(p,'modeTruncationReview')){
  if(!count)fail('Surface truncation requires recovered element responses');
  const channels=surfaces.flatMap(s=>s.elements.flatMap(e=>s.componentOrder.map((key,j)=>({
   id:JSON.stringify([s.surfaceId,e.elementId,key]),kind:s.type==='wall'?(j<3?'stressPa':'membraneForceNPerM'):(j<3?'plateMomentNmPerM':'transverseShearNPerM'),
   signed:e.modalActions.map(m=>m.components[j])
  }))));
  const represented=finite(spectrum.massCheck?.representedKg,'surface represented mass',Number.MIN_VALUE);
  const threshold=finite(spectrum.massCheck?.minimumModeledMassRatio,'surface mass threshold',.01,1);
  truncation=reviewModeTruncation(p.modeTruncationReview,spectrum.modes,spectrum.correlationMatrix,channels,represented,threshold,toleranceKeys);
 }
 return {format:'tensorarchitect-coupled-surface-spectrum-review',schemaVersion:1,source,modelSHA256:modal.modelSHA256,
  sourceModelSHA256:modal.sourceModelSHA256,sourceRevision:modal.sourceRevision,modalInputSHA256:modal.inputSHA256,direction:spectrum.direction,
  method:'signed-elastic-element-actions-then-component-CQC',surfaceCount:surfaces.length,elementCount:count,surfaces,
  ...(truncation?{modeTruncationReview:truncation}:{}),
  surfaceConvergenceVerified:false,simultaneousSignedState:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Wall in-plane elastic constant stress and membrane resultants only; no out-of-plane wall response. Plate bending/shear at element center only; no in-plane diaphragm response or design envelope.','No distributed dynamic equilibrium, missing-mass correction, full-spectrum or mesh convergence guarantee, seismic load combinations or design approval. CQC peaks are not simultaneous signed actions.']};
}
