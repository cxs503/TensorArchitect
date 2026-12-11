/** Steady single-reservoir/single-pump suction head screening.
 * Use total head at the pump suction datum, not suction static gauge pressure.
 * Supplied losses include ALL entrance/pipe/fitting losses up to that datum.
 * Not a model of cavitation, transient suction, intake submergence or pump control. */
function record(v, keys, name) {
  if (!v || ![Object.prototype,null].includes(Object.getPrototypeOf(v)) || Reflect.ownKeys(v).length !== keys.length || keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');})) throw new TypeError(name+' requires explicit fields');
}
function num(v,lo,hi,name){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(name+' outside supported domain');return v;}
function source(v,name){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError(name+' source required');return v;}
function dense(v,min,max,name){if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length<min||v.length>max||Reflect.ownKeys(v).length!==v.length+1)throw new TypeError(name+' dense array required');return Array.from({length:v.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(name+' invalid item');return d.value;});}
/** Curve values are required NPSH at the same speed, impeller and liquid basis;
 * an explicitly supplied additive allowance is separate from the curve.
 * The caller must establish that each operating point and worst-case liquid
 * level/loss combination is physically applicable. No extrapolation. */
export function checkPumpSuctionEnvelope(raw){
  record(raw,['basis','densityKgM3','gravityMS2','fluidSource','curveSource','curve','extraMarginM','marginSource','cases'],'input');
  if(raw.basis!=='steady-single-pump-total-suction-head')throw new TypeError('unsupported suction basis');
  const densityKgM3=num(raw.densityKgM3,500,2000,'density'), gravityMS2=num(raw.gravityMS2,1,20,'gravity');
  const fluidSource=source(raw.fluidSource,'fluid'),curveSource=source(raw.curveSource,'curve'),marginSource=source(raw.marginSource,'margin');
  const extraMarginM=num(raw.extraMarginM,0,1000,'extra margin');
  const curve=dense(raw.curve,2,200,'curve').map(p=>{record(p,['flowM3S','requiredNpshM'],'curve point');return {flowM3S:num(p.flowM3S,0,100,'curve flow'),requiredNpshM:num(p.requiredNpshM,1e-6,1000,'required NPSH')};});
  for(let i=1;i<curve.length;i++)if(curve[i].flowM3S<=curve[i-1].flowM3S)throw new RangeError('curve flow must strictly increase');
  const rhoG=densityKgM3*gravityMS2;
  const rows=dense(raw.cases,1,10000,'cases').map(c=>{
    record(c,['flowM3S','flowSource','liquidLevelM','pumpDatumM','elevationSource','surfaceAbsolutePressurePa','vapourPressurePa','pressureSource','suctionLossM','lossSource'],'case');
    const flowM3S=num(c.flowM3S,1e-12,100,'operating flow'),flowSource=source(c.flowSource,'flow');
    const liquidLevelM=num(c.liquidLevelM,-1e5,1e5,'liquid level'),pumpDatumM=num(c.pumpDatumM,-1e5,1e5,'pump datum'),elevationSource=source(c.elevationSource,'elevation');
    const surfaceAbsolutePressurePa=num(c.surfaceAbsolutePressurePa,1,1e7,'surface absolute pressure'),vapourPressurePa=num(c.vapourPressurePa,0,1e7,'vapour pressure'),pressureSource=source(c.pressureSource,'pressure');
    const suctionLossM=num(c.suctionLossM,0,1e5,'suction loss'),lossSource=source(c.lossSource,'loss');
    const pressureHeadM=(surfaceAbsolutePressurePa-vapourPressurePa)/rhoG,staticHeadM=liquidLevelM-pumpDatumM;
    const availableNpshM=pressureHeadM+staticHeadM-suctionLossM;
    const input={flowM3S,flowSource,liquidLevelM,pumpDatumM,elevationSource,surfaceAbsolutePressurePa,vapourPressurePa,pressureSource,suctionLossM,lossSource};
    let requiredNpshM=null,curveBracketM3S=null;
    if(flowM3S>=curve[0].flowM3S&&flowM3S<=curve.at(-1).flowM3S){
      const hi=curve.findIndex(p=>p.flowM3S>=flowM3S),b=curve[hi];
      if(b.flowM3S===flowM3S){requiredNpshM=b.requiredNpshM;curveBracketM3S=[flowM3S,flowM3S];}
      else {const a=curve[hi-1];requiredNpshM=a.requiredNpshM+(b.requiredNpshM-a.requiredNpshM)*((flowM3S-a.flowM3S)/(b.flowM3S-a.flowM3S));curveBracketM3S=[a.flowM3S,b.flowM3S];}
    }
    const marginM=requiredNpshM===null?null:availableNpshM-requiredNpshM-extraMarginM;
    // Guard roundoff at the decision boundary, including subtraction of large
    // elevations. This is not an engineering safety allowance or a pass tolerance.
    const decisionGuardM=64*Number.EPSILON*Math.max(1,surfaceAbsolutePressurePa/rhoG,vapourPressurePa/rhoG,Math.abs(liquidLevelM),Math.abs(pumpDatumM),suctionLossM,requiredNpshM??0,extraMarginM);
    const status=surfaceAbsolutePressurePa<=vapourPressurePa?'fail-surface-pressure':availableNpshM<=0?'fail-nonpositive-available-head':requiredNpshM===null?'outside-curve-coverage':marginM < -decisionGuardM?'fail-margin':marginM > decisionGuardM?'pass-given-inputs':'indeterminate-numerical-boundary';
    return {input,pressureHeadM,staticHeadM,availableNpshM,requiredNpshM,curveBracketM3S,extraMarginM,marginM,decisionGuardM,status};
  });
  const status=rows.some(r=>r.status.startsWith('fail-'))?'fail':rows.every(r=>r.status==='pass-given-inputs')?'pass-given-inputs':'requires-review';
  return {model:raw.basis,densityKgM3,gravityMS2,fluidSource,curveSource,curve,extraMarginM,marginSource,rows,status,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
