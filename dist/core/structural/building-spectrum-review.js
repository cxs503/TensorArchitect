/** Explicit single horizontal direction pseudo-acceleration response of current coupled modes. SI. */
import {checkJSON,plain,rows,id,unique,finite,text} from '../production-data.js';
import {equalDampingCQCCorrelation} from '../structural-advanced.js';
const fail=m=>{throw new RangeError(m);};
function combine(v,c){
 let q=0,scale=0;
 for(let i=0;i<v.length;i++)for(let j=0;j<v.length;j++){const term=v[i]*c[i][j]*v[j];q+=term;scale+=Math.abs(term);}
 if(!Number.isFinite(q)||q < -1e-12*Math.max(Number.MIN_VALUE,scale))fail('Invalid CQC quadratic form');
 return Math.sqrt(Math.max(0,q));
}
export function reviewCoupledSpectrum(modal,frameNodes,raw){
 const p=plain(checkJSON(raw),['direction','spectrum','minimumModeledMassRatio','driftPairs'],'coupled spectrum review');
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
 return {format:'tensorarchitect-coupled-spectrum-review',schemaVersion:1,sourceRevision:modal.sourceRevision,sourceModelSHA256:modal.sourceModelSHA256,modelSHA256:modal.modelSHA256,modalInputSHA256:modal.inputSHA256,
  direction:p.direction,spectrum:s,combination:'CQC',correlationMatrix:c,modes:modes.map(({vector,...v})=>v),frameNodes:nodes,driftPairs:drift,
  equivalentDirectionalInertiaPeakN:combine(modes.map(m=>m.equivalentDirectionalInertiaN),c),
  massCheck:{representedKg:represented,projectedKg:projected,cumulativeEffectiveKg:cumulative,omittedRepresentedKg:Math.max(0,represented-cumulative),ratio,minimumModeledMassRatio:threshold,passed:ratio+1e-10>=threshold},
  engineeringApproved:false,wholeBuildingVerified:false,readyForConstruction:false,
  limitations:['Candidate elastic response only for the supplied direction, equal damping and modeled DOFs. CQC peak components are not simultaneous signed states.','Selected aligned frame node pairs are explicit witnesses, not automatic whole-floor drift coverage. Equivalent directional modal inertia is not the total foundation reaction.','No missing-mass or rigid response correction, modal truncation convergence, orthogonal direction combination, member design forces, code spectrum selection or seismic approval. Directional represented mass excludes unmodeled structural/nonstructural mass.']};
}
