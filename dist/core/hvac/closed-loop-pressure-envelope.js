/** Constant-density, equal-velocity-head, prescribed-flow single series loop.
 * One ideal pump exactly offsets the specified losses; available head at the
 * prescribed flow is a limit, not a pump/system operating-point prediction.
 * Absolute pressure bounds apply at listed nodes only. No equipment approval. */
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function dense(v,min,max){if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length<min||v.length>max||Reflect.ownKeys(v).length!==v.length+1)throw new TypeError('dense array required');return Array.from({length:v.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function number(v,lo,hi){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('outside supported domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('source required');}
function id(v){if(typeof v!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v))throw new TypeError('invalid identity');return v;}
const near=(a,b,scale=0)=>Math.abs(a-b)<=512*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b),scale);
const gte=(a,b,scale=0)=>near(a,b,scale)?'requires-review':a>b?'pass-given-inputs':'fail';
const combine=xs=>xs.includes('fail')?'fail':xs.includes('requires-review')?'requires-review':'pass-given-inputs';
export function solveClosedLoopPressureEnvelope(raw){
  fields(raw,['basis','nodes','edges','referenceNodeId','cases']);
  if(raw.basis!=='constant-density-equal-velocity-head-series-loop')throw new TypeError('unsupported basis');
  const nodes=dense(raw.nodes,2,128);for(const n of nodes){fields(n,['id','elevationM','minimumAbsolutePressurePa','maximumAbsolutePressurePa','source']);id(n.id);number(n.elevationM,-1000,1000);number(n.minimumAbsolutePressurePa,1,1e8);number(n.maximumAbsolutePressurePa,n.minimumAbsolutePressurePa,1e8);source(n.source);}
  const names=nodes.map(n=>n.id),ref=names.indexOf(id(raw.referenceNodeId));if(new Set(names).size!==names.length||ref<0)throw new TypeError('duplicate or missing reference node');
  const edges=dense(raw.edges,nodes.length,nodes.length);let pumps=0;for(let i=0;i<edges.length;i++){const e=edges[i];fields(e,['from','to','kind','lossHeadCoefficient','source']);if(e.from!==names[i]||e.to!==names[(i+1)%names.length])throw new TypeError('ordered directed closed loop required');source(e.source);number(e.lossHeadCoefficient,0,1e9);if(e.kind==='pump'){if(e.lossHeadCoefficient!==0)throw new TypeError('pump edge must have zero separate loss');pumps++;}else if(e.kind!=='loss')throw new TypeError('unsupported edge');}if(pumps!==1)throw new TypeError('exactly one pump required');
  const cases=dense(raw.cases,1,1024);const seen=new Set();const results=cases.map(c=>{
    fields(c,['id','mode','massFlowKgS','densityKgM3','gravityMS2','referenceAbsolutePressurePa','vapourPressurePa','vapourMarginPa','pumpAvailableHeadM','source']);id(c.id);if(seen.has(c.id))throw new TypeError('duplicate case');seen.add(c.id);source(c.source);
    const m=number(c.massFlowKgS,0,100),rho=number(c.densityKgM3,500,1500),g=number(c.gravityMS2,5,15),pRef=number(c.referenceAbsolutePressurePa,1,1e8),pv=number(c.vapourPressurePa,0,1e8),margin=number(c.vapourMarginPa,0,1e8),available=number(c.pumpAvailableHeadM,0,2000);
    if(c.mode==='pump-off'){if(m!==0||available!==0)throw new TypeError('off case requires zero flow and head');}else if(c.mode!=='specified-flow'||m<=0)throw new TypeError('positive specified flow required');
    const q=m/rho,rg=rho*g,losses=edges.map(e=>e.lossHeadCoefficient*q*q),required=losses.reduce((s,x)=>s+x,0);number(required,0,2000);
    const delta=edges.map((e,i)=>e.kind==='pump'?required:-losses[i]);const headOffsets=Array(nodes.length).fill(0);let h=0;
    for(let j=0;j<nodes.length;j++){const i=(ref+j)%nodes.length;headOffsets[i]=h;h+=delta[i];}
    // A near-limit result is not a pass. Scale the guard by the potentially
    // cancelling datum and head terms, including the full bounded loop sum.
    const pressureScale=Math.max(pRef,rg*(required+Math.max(...nodes.map(n=>Math.abs(n.elevationM-nodes[ref].elevationM)))));
    let lo=-Infinity,hi=Infinity,lowerNodeId=null,upperNodeId=null;
    const rows=nodes.map((n,i)=>{const offsetPa=rg*(nodes[ref].elevationM-n.elevationM+headOffsets[i]),pressurePa=pRef+offsetPa,lowerPa=Math.max(n.minimumAbsolutePressurePa,pv+margin),upperPa=n.maximumAbsolutePressurePa;const lowRef=lowerPa-offsetPa,highRef=upperPa-offsetPa;
      if(lowRef>lo){lo=lowRef;lowerNodeId=n.id;}if(highRef<hi){hi=highRef;upperNodeId=n.id;}
      return {nodeId:n.id,elevationM:n.elevationM,pressurePa,offsetPa,minimumPressurePa:lowerPa,maximumPressurePa:upperPa,vapourMarginPa:pressurePa-pv,lowerReferencePa:lowRef,upperReferencePa:highRef,status:combine([gte(pressurePa,lowerPa,pressureScale),gte(upperPa,pressurePa,pressureScale)])};});
    const edgeRows=edges.map((e,i)=>{const j=(i+1)%nodes.length;const headChangeM=(rows[j].pressurePa-rows[i].pressurePa)/rg+nodes[j].elevationM-nodes[i].elevationM;return {from:e.from,to:e.to,kind:e.kind,flowM3S:q,lossHeadM:losses[i],pumpHeadM:e.kind==='pump'?required:0,energyResidualM:headChangeM-delta[i]};});
    const maxEnergyResidualM=Math.max(Math.abs(h),...edgeRows.map(e=>Math.abs(e.energyResidualM))),balanced=maxEnergyResidualM<=1e-10*Math.max(1,required,...nodes.map(n=>Math.abs(n.elevationM-nodes[ref].elevationM)));
    const referenceIntervalStatus=gte(hi,lo,pressureScale),pumpStatus=c.mode==='pump-off'?'pass-given-inputs':gte(available,required);
    const status=balanced?combine([referenceIntervalStatus,pumpStatus,...rows.map(n=>n.status)]):'numerical-failure';
    return {caseId:c.id,mode:c.mode,source:c.source,flowM3S:q,requiredPumpHeadM:required,requiredPumpDifferentialPa:rg*required,availablePumpHeadM:available,pumpStatus,referenceAbsolutePressurePa:pRef,minimumReferencePressurePa:lo,maximumReferencePressurePa:hi,lowerNodeId,upperNodeId,referenceIntervalStatus,minimumNodePressurePa:Math.min(...rows.map(n=>n.pressurePa)),maximumNodePressurePa:Math.max(...rows.map(n=>n.pressurePa)),loopEnergyResidualM:h,maxEnergyResidualM,balanced,rows,edges:edgeRows,status};
  });
  const status=results.some(c=>c.status==='numerical-failure')?'numerical-failure':combine(results.map(c=>c.status));
  return {model:raw.basis,input:structuredClone(raw),cases:results,status,serviceComplete:status==='pass-given-inputs',sourceEvidenceVerified:false,operatingPointVerified:false,npshChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
