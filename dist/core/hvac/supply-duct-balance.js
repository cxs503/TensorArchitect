/** Fixed design airflow, single-fan total-pressure supply tree. SI units. */
function obj(x, keys) {
  if (!x || ![Object.prototype, null].includes(Object.getPrototypeOf(x))) throw new TypeError('plain object required');
  for (const k of Reflect.ownKeys(x)) {
    const d = Object.getOwnPropertyDescriptor(x, k);
    if (!keys.includes(k) || !d.enumerable || !Object.hasOwn(d, 'value')) throw new TypeError('unsupported property');
  }
  for (const k of keys) if (!Object.hasOwn(x, k)) throw new TypeError('missing ' + k);
  return x;
}
function num(x, lo, hi) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi) throw new RangeError('number outside supported domain');
  return x;
}
function str(x) {
  if (typeof x !== 'string' || !x.trim() || x.length > 2000) throw new TypeError('explicit source/id required');
  return x;
}
function id(x) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(str(x))) throw new TypeError('invalid id');
  return x;
}
function rows(x, max) {
  if (!Array.isArray(x) || Object.getPrototypeOf(x) !== Array.prototype || x.length < 1 || x.length > max || Reflect.ownKeys(x).length !== x.length + 1) throw new TypeError('dense array required');
  return Array.from({length:x.length}, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(x, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d,'value')) throw new TypeError('invalid array element');
    return d.value;
  });
}
const sum = a => a.reduce((s,x)=>s+x,0);
export function solveSupplyDuctBalance(raw) {
  obj(raw,['rootId','densityKgM3','densitySource','fan','ducts','terminals']);
  const root=id(raw.rootId), rho=num(raw.densityKgM3,.5,2), densitySource=str(raw.densitySource);
  const f=obj(raw.fan,['availableTotalPressurePa','availableFlowM3S','efficiency','basis','source']);
  if(f.basis!=='coincident-guaranteed-envelope')throw new TypeError('fan pressure/flow envelope must be guaranteed jointly');
  const fan={availableTotalPressurePa:num(f.availableTotalPressurePa,0,20000),availableFlowM3S:num(f.availableFlowM3S,0,1000),efficiency:num(f.efficiency,.01,1),basis:f.basis,source:str(f.source)};
  const by=new Map(), children=new Map([[root,[]]]);
  for (const d of rows(raw.ducts,300)) {
    obj(d,['id','parentId','section','lengthM','darcyFactor','localK','maxVelocityMS','source','limitSource']);
    const key=id(d.id), parentId=id(d.parentId);
    if (children.has(key)) throw new TypeError('duplicate duct/root id');
    const s=d.section;
    let area, diameter, section;
    if (s && Object.getOwnPropertyDescriptor(s,'shape')?.value==='round') {
      obj(s,['shape','diameterM']); diameter=num(s.diameterM,.02,10);area=Math.PI*diameter**2/4;section={shape:'round',diameterM:diameter};
    } else {
      obj(s,['shape','widthM','heightM']);if(s.shape!=='rectangular')throw new TypeError('unsupported section');
      const w=num(s.widthM,.02,10), h=num(s.heightM,.02,10);area=w*h;diameter=2*w*h/(w+h);section={shape:'rectangular',widthM:w,heightM:h};
    }
    by.set(key,{id:key,parentId,section,areaM2:area,hydraulicDiameterM:diameter,lengthM:num(d.lengthM,0,1000),darcyFactor:num(d.darcyFactor,.001,.2),localK:num(d.localK,0,1000),maxVelocityMS:num(d.maxVelocityMS,.01,30),source:str(d.source),limitSource:str(d.limitSource)});
    children.set(key,[]);
  }
  for(const d of by.values()) {
    if(!children.has(d.parentId)) throw new TypeError('unknown parent');
    children.get(d.parentId).push(d.id);
  }
  const terminals=new Map(), terminalIds=new Set();
  for(const t of rows(raw.terminals,300)) {
    obj(t,['id','ductId','flowM3S','requiredTotalPressurePa','maxBalancingLossPa','source','limitSource']);
    const key=id(t.ductId), tid=id(t.id);
    if(!by.has(key)||children.get(key).length||terminals.has(key)||terminalIds.has(tid)||children.has(tid))throw new TypeError('one distinct terminal per leaf required');
    terminalIds.add(tid);terminals.set(key,{id:tid,ductId:key,flowM3S:num(t.flowM3S,1e-6,1000),requiredTotalPressurePa:num(t.requiredTotalPressurePa,0,20000),maxBalancingLossPa:num(t.maxBalancingLossPa,0,20000),source:str(t.source),limitSource:str(t.limitSource)});
  }
  const visited=new Set();
  function flow(key) {
    if(visited.has(key))throw new TypeError('cycle');visited.add(key);
    const cs=children.get(key), t=terminals.get(key);
    if(!cs.length&&!t)throw new TypeError('unserved leaf');
    const q=t?t.flowM3S:sum(cs.map(flow));
    if(q>1000)throw new RangeError('flow domain exceeded');
    if(key!==root){const d=by.get(key), v=q/d.areaM2;
      if(v>30)throw new RangeError('velocity outside model domain');
      const dp=(d.darcyFactor*d.lengthM/d.hydraulicDiameterM+d.localK)*rho*v*v/2;
      Object.assign(d,{flowM3S:q,velocityMS:v,totalPressureLossPa:dp,velocityPassed:v<=d.maxVelocityMS});
    }
    return q;
  }
  const q=flow(root);if(visited.size!==by.size+1)throw new TypeError('disconnected or cyclic ducts');
  function paths(key, accumulated) {
    for(const child of children.get(key)){
      const d=by.get(child), loss=accumulated+d.totalPressureLossPa;
      d.pathLossPa=loss;
      if(terminals.has(child)){const t=terminals.get(child);t.pathLossPa=loss;t.pathRequiredPa=loss+t.requiredTotalPressurePa;}
      paths(child,loss);
    }
  }
  paths(root,0);
  const ts=[...terminals.values()], ds=[...by.values()], pressure=Math.max(...ts.map(t=>t.pathRequiredPa));
  if(pressure>20000)throw new RangeError('pressure outside model domain');
  for(const t of ts){t.balancingLossPa=pressure-t.pathRequiredPa;t.balancingPassed=t.balancingLossPa<=t.maxBalancingLossPa;}
  const airPower=q*pressure, dissipated=sum(ds.map(d=>d.flowM3S*d.totalPressureLossPa))+sum(ts.map(t=>t.flowM3S*(t.requiredTotalPressurePa+t.balancingLossPa)));
  const massResidual=rho*(q-sum(ts.map(t=>t.flowM3S))), powerResidual=airPower-dissipated;
  const maxNodeMassResidual=Math.max(...ds.map(d=>rho*Math.abs(d.flowM3S-(terminals.get(d.id)?.flowM3S??sum(children.get(d.id).map(k=>by.get(k).flowM3S))))));
  const conserved=Math.max(Math.abs(massResidual),maxNodeMassResidual)<=1e-10*Math.max(1,rho*q)&&Math.abs(powerResidual)<=1e-10*Math.max(1,airPower);
  const fanPassed=q<=fan.availableFlowM3S&&pressure<=fan.availableTotalPressurePa;
  return {model:'fixed-flow-total-pressure-supply-tree',densityKgM3:rho,densitySource,rootId:root,fan,ducts:ds,terminals:ts,totalFlowM3S:q,requiredTotalPressurePa:pressure,criticalTerminalIds:ts.filter(t=>t.pathRequiredPa===pressure).map(t=>t.id),airPowerW:airPower,shaftPowerW:airPower/fan.efficiency,fanPassed,massResidualKgS:massResidual,maxNodeMassResidualKgS:maxNodeMassResidual,powerResidualW:powerResidual,conserved,status:conserved&&fanPassed&&ds.every(d=>d.velocityPassed)&&ts.every(t=>t.balancingPassed)?'pass-given-inputs':'fail',operatingPointSolved:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
