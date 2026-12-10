/** Constant-density radial supply network with prescribed inlet total pressure.
 * All outlets have the same total-pressure reference; loss = K Q^2 (SI).
 * Coefficients and their validated flow intervals are supplied, never inferred. */
const sum = xs => xs.reduce((a,b)=>a+b,0);
function record(x,keys){
  if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x)))throw new TypeError('plain object required');
  for(const k of Reflect.ownKeys(x)){const d=Object.getOwnPropertyDescriptor(x,k);if(!keys.includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('unsupported property');}
  for(const k of keys)if(!Object.hasOwn(x,k))throw new TypeError('missing '+k);
}
function number(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported range');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000)throw new TypeError('source required');return x;}
function id(x){if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(source(x)))throw new TypeError('invalid id');return x;}
function rows(x){
  if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>300||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense array required');
  return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid array element');return d.value;});
}
function loss(x,minimum){const min=number(x.minFlowM3S,0,1000);return {lossK:number(x.lossK,minimum,1e10),minFlowM3S:min,maxFlowM3S:number(x.maxFlowM3S,min,1000),source:source(x.source)};}
const within=(q,x)=>q>=x.minFlowM3S&&q<=x.maxFlowM3S;
export function solvePressureDrivenSupplyTree(raw){
  record(raw,['rootId','inletTotalPressurePa','pressureSource','densityKgM3','densitySource','ducts','terminals']);
  const root=id(raw.rootId),p0=number(raw.inletTotalPressurePa,0,20000),rho=number(raw.densityKgM3,.5,2);
  const pressureSource=source(raw.pressureSource),densitySource=source(raw.densitySource);
  const ds=new Map(),cs=new Map([[root,[]]]),ts=new Map(),ids=new Set([root]);
  for(const x of rows(raw.ducts)){
    record(x,['id','parentId','lossK','minFlowM3S','maxFlowM3S','source']);const key=id(x.id);
    if(ids.has(key))throw new TypeError('duplicate id');ids.add(key);ds.set(key,{id:key,parentId:id(x.parentId),...loss(x,0)});cs.set(key,[]);
  }
  for(const d of ds.values()){if(!cs.has(d.parentId))throw new TypeError('unknown parent');cs.get(d.parentId).push(d.id);}
  for(const x of rows(raw.terminals)){
    record(x,['id','ductId','lossK','minFlowM3S','maxFlowM3S','requiredFlowM3S','source','limitSource']);const key=id(x.id),ductId=id(x.ductId);
    if(ids.has(key)||!ds.has(ductId)||cs.get(ductId).length||ts.has(ductId))throw new TypeError('one distinct terminal per leaf required');ids.add(key);ts.set(ductId,{id:key,ductId,...loss(x,1e-6),requiredFlowM3S:number(x.requiredFlowM3S,0,1000),limitSource:source(x.limitSource)});
  }
  const visited=new Set(),equiv=new Map(),down=new Map();
  function reduce(key){
    if(visited.has(key))throw new TypeError('cycle');visited.add(key);
    const children=cs.get(key),t=ts.get(key);if(!children.length&&!t)throw new TypeError('unserved leaf');
    const k=t?t.lossK:1/sum(children.map(c=>1/Math.sqrt(reduce(c))))**2;
    down.set(key,k);const total=k+(ds.get(key)?.lossK??0);equiv.set(key,total);return total;
  }
  const k=reduce(root);if(visited.size!==ds.size+1)throw new TypeError('disconnected or cyclic ducts');
  const totalFlow=Math.sqrt(p0/k);if(totalFlow>1000)throw new RangeError('total flow outside model domain');
  function distribute(key,q,p){
    const d=ds.get(key),t=ts.get(key);
    // Compute pressure from the remaining resistance, not subtraction of nearly equal pressures.
    const nodeP=key===root?p:p*down.get(key)/equiv.get(key);
    if(d)Object.assign(d,{flowM3S:q,inletTotalPressurePa:p,outletTotalPressurePa:nodeP,totalPressureLossPa:d.lossK*q*q,withinCoefficientRange:within(q,d)});
    if(t){Object.assign(t,{flowM3S:q,inletTotalPressurePa:nodeP,totalPressureLossPa:t.lossK*q*q,withinCoefficientRange:within(q,t),servicePassed:q>=t.requiredFlowM3S});return;}
    for(const c of cs.get(key))distribute(c,Math.sqrt(nodeP/equiv.get(c)),nodeP);
  }
  distribute(root,totalFlow,p0);
  const ducts=[...ds.values()],terminals=[...ts.values()];
  const maxNodeMassResidualKgS=rho*Math.max(...[root,...ds.keys()].map(key=>Math.abs((ds.get(key)?.flowM3S??totalFlow)-(ts.get(key)?.flowM3S??sum(cs.get(key).map(c=>ds.get(c).flowM3S))))));
  const maxPressureResidualPa=Math.max(...ducts.map(d=>Math.abs(d.inletTotalPressurePa-d.outletTotalPressurePa-d.totalPressureLossPa)),...terminals.map(t=>Math.abs(t.inletTotalPressurePa-t.totalPressureLossPa)));
  const airPowerW=p0*totalFlow,dissipationW=sum([...ducts,...terminals].map(x=>x.flowM3S*x.totalPressureLossPa)),powerResidualW=airPowerW-dissipationW;
  const conserved=maxNodeMassResidualKgS<=1e-10*Math.max(1,rho*totalFlow)&&maxPressureResidualPa<=1e-10*Math.max(1,p0)&&Math.abs(powerResidualW)<=1e-10*Math.max(1,airPowerW);
  const coefficientRangesCovered=[...ducts,...terminals].every(x=>x.withinCoefficientRange);
  const status=!conserved?'numerical-failure':!coefficientRangesCovered?'outside-coefficient-range':terminals.every(t=>t.servicePassed)?'pass-given-inputs':'service-failure';
  return {model:'pressure-driven-quadratic-supply-tree',rootId:root,inletTotalPressurePa:p0,pressureSource,densityKgM3:rho,densitySource,equivalentLossK:k,totalFlowM3S:totalFlow,ducts,terminals,airPowerW,dissipationW,powerResidualW,maxNodeMassResidualKgS,maxPressureResidualPa,conserved,coefficientRangesCovered,status,fanOperatingPointSolved:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
