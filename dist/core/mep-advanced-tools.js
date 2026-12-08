/** Bounded hydraulic and electrical analysis. All design inputs are explicit. */
import {mepPressureDrop} from './bim-mep.js';
import {solvePositiveDefinite, maxAbs} from './bim-engineering-math.js';

export const MEP_ADVANCED_VERSION = '1.0.0';
export const MEP_ADVANCED_LIMITS = Object.freeze({nodes:120, links:300, circuits:200, scenarios:12, curvePoints:100, inputBytes:8*1024*1024});
const WATER = 'plumbing.hydraulic-network';
const ELECTRICAL = 'electrical.short-circuit-coordination';
const clone = value => structuredClone(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const issue = (id, severity, message) => ({id, severity, message});
const col = (key, label, unit) => ({key, label, ...(unit ? {unit} : {})});
const table = (id, title, columns, rows) => ({id, title, columns, rows});
function fail(path, message, code='invalid_input') { throw Object.assign(new TypeError(`${path}：${message}`), {code, path}); }
function plain(value, path, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(path, '须为普通 JSON 对象');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, '未知字段');
  return value;
}
function text(value, path, max=2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail(path, '须为非空且不含控制字符的文本');
  return value.trim();
}
function id(value, path) {
  const s=text(value,path,120);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s) || ['__proto__','prototype','constructor'].includes(s)) fail(path,'标识符格式无效');
  return s;
}
function number(value, path, min=0, max=1e15) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(path,'须为支持范围内的有限数值');
  return Object.is(value,-0) ? 0 : value;
}
function positive(value, path, max=1e15) { const n=number(value,path,0,max); if (n===0) fail(path,'须大于零'); return n; }
function choice(value,path,choices) { if (!choices.includes(value)) fail(path,'须明确选择 '+choices.join(' / ')); return value; }
function rows(value,path,max,min=0) { if (!Array.isArray(value)||value.length<min||value.length>max) fail(path,`须为 ${min}–${max} 项数组`); return value; }
function unique(values,path) { const seen=new Set(); for (const v of values) { if (seen.has(v.id)) fail(path,'编号重复：'+v.id); seen.add(v.id); } return values; }
function basis(value) { plain(value,'input.basis',['source','date','confirmedBy','note']); const b={source:text(value.source,'input.basis.source')}; for (const key of ['date','confirmedBy','note']) if(value[key]!==undefined)b[key]=text(value[key],'input.basis.'+key); return b; }
function check(id,title,actual,operator,limit,unit,source) { return {id,title,actual,operator,limit,unit,source,status:(operator==='lte'?actual<=limit:actual>=limit)?'pass':'fail',regulatoryComplianceChecked:false}; }
function checkIssues(checks) { return checks.filter(c=>c.status==='fail').map(c=>issue(c.id,'error',`${c.title}：${c.actual} ${c.unit}，给定限值 ${c.operator==='lte'?'≤':'≥'} ${c.limit} ${c.unit}`)); }
function preflight(value) {
  let count=0; const ancestors=new Set();
  function walk(x,path,depth) {
    if (++count>500000||depth>24) fail(path,'输入规模超限');
    if(x===null||typeof x==='boolean'||typeof x==='string')return;
    if(typeof x==='number'){if(!Number.isFinite(x))fail(path,'不接受非有限值');return;}
    if(typeof x!=='object'||![Object.prototype,Array.prototype,null].includes(Object.getPrototypeOf(x)))fail(path,'只接受 JSON 数据');
    if(ancestors.has(x))fail(path,'不接受循环引用'); ancestors.add(x);
    for(const key of Reflect.ownKeys(x)) {
      if(typeof key!=='string'||['__proto__','prototype','constructor'].includes(key))fail(path,'不安全的属性');
      if(Array.isArray(x)&&key==='length')continue;
      const d=Object.getOwnPropertyDescriptor(x,key);
      if(!d.enumerable||!own(d,'value'))fail(path+'.'+key,'不接受访问器或不可枚举属性');
      if(Array.isArray(x)&&(!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=x.length))fail(path,'数组属性无效');
      walk(d.value,path+'.'+key,depth+1);
    }
    if(Array.isArray(x))for(let i=0;i<x.length;i++)if(!own(x,i))fail(path,'不接受稀疏数组');
    ancestors.delete(x);
  }
  walk(value,'input',0);
  if(new TextEncoder().encode(JSON.stringify(value)).length>MEP_ADVANCED_LIMITS.inputBytes)fail('input','输入超过 8 MiB');
}
function finite(value,path='result') { if(typeof value==='number'&&!Number.isFinite(value))fail(path,'计算产生非有限值','non_finite_result'); if(value&&typeof value==='object')for(const [k,v]of Object.entries(value))finite(v,path+'.'+k); }

const HYDRAULIC_SOURCES = [
  {title:'US EPA EPANET 2.2 — The Network Model',url:'https://usepa.github.io/EPANET2.2/3_network_model.html',relevance:'Fixed hydraulic heads, prescribed demands, emitter head relations and explicit pump curves. No curve inferred from a single point.'},
  {title:'US EPA EPANET 2.2 — Analysis Algorithms',url:'https://usepa.github.io/EPANET2.2/12_analysis_algorithms.html',relevance:'Conservation of mass and link energy equations; independently checked with EPANET, not an embedded EPANET runtime.'}
];
const ELECTRICAL_SOURCES = [
  {title:'Schneider Electric — Three-phase short-circuit current at a point in an LV installation',url:'https://www.electrical-installation.org/enwiki/3-phase_short-circuit_current_(Isc)_at_any_point_within_a_LV_installation',relevance:'Positive-sequence series resistance/reactance and symmetrical RMS short-circuit current.'},
  {title:'ABB — International standard requirements for selectivity',url:'https://new.abb.com/low-voltage/solutions/selectivity/focus-on/standard-requirements',relevance:'Earliest upstream operation versus latest downstream clearing; curve separation does not certify high-current selectivity or manufacturer-tested combinations.'}
];
const EXAMPLE_SOURCE='SYNTHETIC-TEST：人工构造软件验算数据，不是实际工程设计参数';
const EXAMPLE_BASIS={source:EXAMPLE_SOURCE};
const pipe = (id,from,to,lengthM,diameterM) => ({id,name:id,from,to,kind:'pipe',lengthM,diameterM,roughnessM:.0001,minorLossCoefficient:0,maxVelocityMS:3,source:EXAMPLE_SOURCE});
const junction = (id,elevationM,demandM3S) => ({id,name:id,kind:'junction',elevationM,demandM3S,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:EXAMPLE_SOURCE,emitter:null,source:EXAMPLE_SOURCE});
const protection = (id,time) => ({id,breakingCapacityA:25000,maximumClearingTimeS:2,curve:{basis:'non-current-limiting-time-delay',points:[{currentA:100,minimumOperatingTimeS:time,maximumClearingTimeS:time*1.1},{currentA:50000,minimumOperatingTimeS:time,maximumClearingTimeS:time*1.1}],source:EXAMPLE_SOURCE},source:EXAMPLE_SOURCE});
const DEFINITIONS = [
  {id:WATER,name:'有环管网、泵曲线与压力出流',discipline:'plumbing',description:'解算多定水头边界和有环管网的连续性、能量平衡，处理明示 Q–H 泵曲线及压力依赖出流，并核对压力/流速与收敛残差。',inputUnits:{head:'m 水头',flow:'m³/s',pressure:'Pa 表压',length:'m',density:'kg/m³',viscosity:'Pa·s',resistanceCoefficient:'m/(m³/s)^n，n 为明示指数',emitterCoefficient:'(m³/s)/m^n，n 为明示指数',pumpCoefficient:'m/(m³/s)²'},sources:HYDRAULIC_SOURCES,limitations:['满管、稳态、等温、不可压缩液体；固定需求与明示出流可并存，不生成卫生器具当量、消防同时作用数量或设计流量。','圆管沿程/局部损失复用平台 Darcy–Weisbach/Colebrook 核；Re 2000–4000 的平滑插值须复核。也可输入带来源的线性/二次水头阻力。','泵按明确的 H=a−bQ² 和给定有效流量区间求解；求解中使用有符号延拓，最终反向、负扬程或超曲线范围均判不合格。未模拟泵停机、止回阀/调压阀状态切换、汽蚀、水锤或水质。','流量残差、能量残差与物理适用性分别报告；数学收敛不代表消防设计、服务压力或专业审查通过。'],inputExample:{basis:EXAMPLE_BASIS,fluid:{densityKgM3:1000,dynamicViscosityPaS:.001,gravityMS2:9.81,source:EXAMPLE_SOURCE},solver:{maximumIterations:100,flowToleranceM3S:1e-10,headToleranceM:1e-7},nodes:[{id:'R',name:'合成定水头边界',kind:'reservoir',elevationM:0,headM:40,source:EXAMPLE_SOURCE},junction('A',2,.001),junction('B',4,.002),junction('C',3,.001)],links:[pipe('P1','R','A',100,.1),pipe('P2','A','B',80,.08),pipe('P3','B','C',70,.08),pipe('P4','C','A',90,.08)]}},
  {id:ELECTRICAL,name:'三相短路与保护曲线包络核对',discipline:'electrical',description:'按明示正序复阻抗和电压系数计算径向三相对称短路电流，检查装设点分断容量、末端清除时间及全给定故障电流区间的曲线包络间隔。',inputUnits:{voltage:'V 线电压 RMS',impedance:'Ω 每相正序（已折算到同一电压侧）',current:'A 对称 RMS',time:'s'},sources:ELECTRICAL_SOURCES,limitations:['仅一个等值电源、同一电压侧、径向无环、三相金属性对称故障；不处理单相接地、零序网络、不平衡、发电机/电动机贡献、峰值、直流偏置或电弧。','每个场景的电源阻抗、电压系数和各支路电阻系数须明示。计算范围由提供场景定义，不自动称为规范最大/最小短路电流。','保护曲线须是非限流延时装置的最早动作/最晚完全开断包络，采用分段双对数插值；不外推未知电流区间。区间极值同时检查曲线折点与内部驻点。','时间包络分离只是数值核对；不核定厂家组合试验、短时耐受 Icw、峰值接通能力、电缆热稳定、后备保护、能量选择性或自动切断电源合规。'],inputExample:{basis:EXAMPLE_BASIS,source:{id:'SUPPLY',name:'合成电源',lineVoltageV:400,source:EXAMPLE_SOURCE},scenarios:[{id:'S1',name:'明示边界一',voltageFactor:1.05,sourceResistanceOhm:.005,sourceReactanceOhm:.015,source:EXAMPLE_SOURCE},{id:'S2',name:'明示边界二',voltageFactor:.95,sourceResistanceOhm:.008,sourceReactanceOhm:.02,source:EXAMPLE_SOURCE}],coordination:{requiredMarginS:.05,source:EXAMPLE_SOURCE},circuits:[{id:'MAIN',name:'合成主干',parentId:'SUPPLY',impedance:{resistanceOhm:.004,reactanceOhm:.002,source:EXAMPLE_SOURCE},resistanceFactors:[{scenarioId:'S1',factor:1,source:EXAMPLE_SOURCE},{scenarioId:'S2',factor:1.2,source:EXAMPLE_SOURCE}],protection:protection('CB-MAIN',.5)},{id:'BRANCH',name:'合成分路',parentId:'MAIN',impedance:{resistanceOhm:.02,reactanceOhm:.004,source:EXAMPLE_SOURCE},resistanceFactors:[{scenarioId:'S1',factor:1,source:EXAMPLE_SOURCE},{scenarioId:'S2',factor:1.2,source:EXAMPLE_SOURCE}],protection:protection('CB-BRANCH',.1)}]}}
];

function normalizeHydraulic(input) {
  plain(input,'input',['basis','fluid','solver','nodes','links']);
  const f=plain(input.fluid,'input.fluid',['densityKgM3','dynamicViscosityPaS','gravityMS2','source']);
  const fluid={density:positive(f.densityKgM3,'input.fluid.densityKgM3',20000),dynamicViscosity:positive(f.dynamicViscosityPaS,'input.fluid.dynamicViscosityPaS',1000),gravity:positive(f.gravityMS2,'input.fluid.gravityMS2',100)};
  text(f.source,'input.fluid.source');
  const s=plain(input.solver,'input.solver',['maximumIterations','flowToleranceM3S','headToleranceM']);
  const solver={maximumIterations:number(s.maximumIterations,'input.solver.maximumIterations',1,500),flowToleranceM3S:number(s.flowToleranceM3S,'input.solver.flowToleranceM3S',1e-13,1e-5),headToleranceM:number(s.headToleranceM,'input.solver.headToleranceM',1e-10,.001)};
  if(!Number.isSafeInteger(solver.maximumIterations))fail('input.solver.maximumIterations','须为整数');
  const nodes=unique(rows(input.nodes,'input.nodes',MEP_ADVANCED_LIMITS.nodes,2).map((v,i)=>{
    const p='input.nodes.'+i;
    plain(v,p,v?.kind==='reservoir'?['id','name','kind','elevationM','headM','source']:['id','name','kind','elevationM','demandM3S','minimumPressurePa','maximumPressurePa','limitSource','emitter','source']);
    const node={id:id(v.id,p+'.id'),name:text(v.name,p+'.name',200),kind:choice(v.kind,p+'.kind',['reservoir','junction']),elevationM:number(v.elevationM,p+'.elevationM',-2000,10000),source:text(v.source,p+'.source')};
    if(node.kind==='reservoir') { node.headM=number(v.headM,p+'.headM',-2000,1e5); if(node.headM<node.elevationM)fail(p+'.headM','定水头边界低于其高程'); }
    else {
      node.demandM3S=number(v.demandM3S,p+'.demandM3S',0,100);
      node.minimumPressurePa=number(v.minimumPressurePa,p+'.minimumPressurePa',0,1e9);
      node.maximumPressurePa=number(v.maximumPressurePa,p+'.maximumPressurePa',node.minimumPressurePa,1e9);
      node.limitSource=text(v.limitSource,p+'.limitSource');
      if(v.emitter===null)node.emitter=null;
      else {
        const e=plain(v.emitter,p+'.emitter',['coefficientM3SPerHeadPower','exponent','thresholdHeadM','source']);
        node.emitter={coefficient:positive(e.coefficientM3SPerHeadPower,p+'.emitter.coefficientM3SPerHeadPower',100),exponent:number(e.exponent,p+'.emitter.exponent',.1,2),thresholdHeadM:number(e.thresholdHeadM,p+'.emitter.thresholdHeadM',0,1e5),source:text(e.source,p+'.emitter.source')};
      }
    }
    return node;
  }),'input.nodes');
  const links=unique(rows(input.links,'input.links',MEP_ADVANCED_LIMITS.links,1).map((v,i)=>{
    const p='input.links.'+i,common=['id','name','from','to','kind','source'];
    const kind=choice(v?.kind,p+'.kind',['pipe','resistance','pump']);
    plain(v,p,[...common,...(kind==='pipe'?['lengthM','diameterM','roughnessM','minorLossCoefficient','maxVelocityMS']:kind==='resistance'?['coefficientHeadPerFlowPower','exponent']:['shutoffHeadM','coefficientMPerFlowSquared','minimumFlowM3S','maximumFlowM3S','efficiency'])]);
    const link={id:id(v.id,p+'.id'),name:text(v.name,p+'.name',200),from:id(v.from,p+'.from'),to:id(v.to,p+'.to'),kind,source:text(v.source,p+'.source')};
    if(link.from===link.to)fail(p,'管路首尾不能为同一节点');
    if(kind==='pipe') {
      Object.assign(link,{length:positive(v.lengthM,p+'.lengthM',1e6),diameter:positive(v.diameterM,p+'.diameterM',10),roughness:number(v.roughnessM,p+'.roughnessM',0,1),minorLoss:number(v.minorLossCoefficient,p+'.minorLossCoefficient',0,1e6),maxVelocityMS:positive(v.maxVelocityMS,p+'.maxVelocityMS',100),shape:'circle',model:'darcy-weisbach',frictionFactor:null});
      if(link.roughness/link.diameter>.1)fail(p+'.roughnessM','相对粗糙度超过 0.1');
    } else if(kind==='resistance') {
      link.coefficient=positive(v.coefficientHeadPerFlowPower,p+'.coefficientHeadPerFlowPower',1e18);
      link.exponent=choice(v.exponent,p+'.exponent',[1,2]);
    } else {
      Object.assign(link,{shutoffHeadM:positive(v.shutoffHeadM,p+'.shutoffHeadM',1e5),coefficient:positive(v.coefficientMPerFlowSquared,p+'.coefficientMPerFlowSquared',1e18),minimumFlowM3S:number(v.minimumFlowM3S,p+'.minimumFlowM3S',0,100),maximumFlowM3S:positive(v.maximumFlowM3S,p+'.maximumFlowM3S',100),efficiency:positive(v.efficiency,p+'.efficiency',1)});
      if(link.maximumFlowM3S<=link.minimumFlowM3S)fail(p,'泵有效流量上限须大于下限');
      if(link.shutoffHeadM-link.coefficient*link.maximumFlowM3S**2<0)fail(p,'给定泵有效区间包含负扬程');
    }
    return link;
  }),'input.links');
  unique([...nodes,...links],'input.network-ids');
  const byId=new Map(nodes.map(n=>[n.id,n])),adjacency=new Map(nodes.map(n=>[n.id,[]]));
  for(const link of links) {
    if(!byId.has(link.from)||!byId.has(link.to))fail('input.links','管路引用未知节点：'+link.id);
    adjacency.get(link.from).push(link.to); adjacency.get(link.to).push(link.from);
  }
  const seen=new Set(); let components=0;
  for(const node of nodes) {
    if(seen.has(node.id))continue;
    const pending=[node.id],members=[]; let anchored=false;
    while(pending.length) { const nid=pending.pop(); if(seen.has(nid))continue; seen.add(nid);members.push(nid);anchored ||= byId.get(nid).kind==='reservoir';pending.push(...adjacency.get(nid)); }
    if(!anchored)fail('input.nodes','连通分量没有定水头边界：'+members.join(', '),'unanchored_network');
    if(members.length===1)fail('input.nodes','孤立节点没有管路：'+members[0]);
    components++;
  }
  return {basis:basis(input.basis),fluid,solver,nodes,links,components};
}

function hydraulicLinkState(link,headDrop,fluid) {
  if(link.kind==='resistance'||link.kind==='pump') {
    const shifted=headDrop+(link.kind==='pump'?link.shutoffHeadM:0),exponent=link.kind==='pump'?2:link.exponent;
    const flow=Math.sign(shifted)*(Math.abs(shifted)/link.coefficient)**(1/exponent);
    const derivative=exponent===1?1/link.coefficient:1/(2*Math.sqrt(link.coefficient*Math.max(Math.abs(shifted),1e-8)));
    return {flow,derivative};
  }
  const rhoG=fluid.density*fluid.gravity;
  const laminar=128*fluid.dynamicViscosity*link.length/(Math.PI*link.diameter**4)/rhoG;
  if(headDrop===0)return {flow:0,derivative:1/laminar};
  const target=Math.abs(headDrop);let lo=0,hi=Math.max(1e-10,Math.min(100,target/laminar));
  const loss=q=>mepPressureDrop(link,q,fluid).loss/rhoG;
  for(let i=0;i<48&&loss(hi)<target;i++)hi*=2;
  if(!Number.isFinite(hi)||loss(hi)<target)fail('solver','无法建立管流求根区间：'+link.id,'hydraulic_range');
  for(let i=0;i<62;i++){const mid=(lo+hi)/2;if(loss(mid)>target)hi=mid;else lo=mid;}
  const flow=(lo+hi)/2,eps=Math.max(1e-12,flow*1e-5),left=Math.max(0,flow-eps),right=flow+eps;
  const gradient=(loss(right)-loss(left))/(right-left);
  if(!(gradient>0&&Number.isFinite(gradient)))fail('solver','非单调管路阻力：'+link.id,'hydraulic_range');
  return {flow:Math.sign(headDrop)*flow,derivative:1/gradient};
}
function hydraulicLinkLoss(link,q,fluid) {
  if(link.kind==='pipe')return mepPressureDrop(link,q,fluid).loss/(fluid.density*fluid.gravity);
  if(link.kind==='pump')return -link.shutoffHeadM+link.coefficient*q*Math.abs(q);
  return link.coefficient*q*Math.abs(q)**(link.exponent-1);
}
function emitterState(node,head) {
  if(!node.emitter)return {flow:0,derivative:0};
  const pressureHead=Math.max(0,head-node.elevationM-node.emitter.thresholdHeadM),{coefficient:c,exponent:n}=node.emitter;
  return {flow:c*pressureHead**n,derivative:pressureHead>0?c*n*Math.max(pressureHead,1e-8)**(n-1):0};
}
function hydraulic(input) {
  const n=normalizeHydraulic(input),{nodes,links,fluid,solver}=n;
  const indices=new Map(nodes.map((v,i)=>[v.id,i])),unknown=nodes.flatMap((v,i)=>v.kind==='junction'?[i]:[]),rowOf=new Map(unknown.map((v,i)=>[v,i]));
  const known=nodes.filter(v=>v.kind==='reservoir'),mean=known.reduce((s,v)=>s+v.headM,0)/known.length;
  let heads=nodes.map(v=>v.kind==='reservoir'?v.headM:mean),iterations=0,termination='iteration-limit';
  const history=[];
  function evaluate(values,withJacobian=false) {
    const emitters=nodes.map((v,i)=>emitterState(v,values[i])),balances=nodes.map((v,i)=>(v.demandM3S??0)+emitters[i].flow),flows=[];
    const jacobian=withJacobian?Array.from({length:unknown.length},()=>new Float64Array(unknown.length)):null;
    if(withJacobian)for(let j=0;j<unknown.length;j++)jacobian[j][j]+=emitters[unknown[j]].derivative;
    for(const link of links) {
      const a=indices.get(link.from),b=indices.get(link.to),state=hydraulicLinkState(link,values[a]-values[b],fluid);
      flows.push(state.flow);balances[a]+=state.flow;balances[b]-=state.flow;
      if(withJacobian) {
        const ia=rowOf.get(a),ib=rowOf.get(b);
        if(ia!==undefined)jacobian[ia][ia]+=state.derivative;
        if(ib!==undefined)jacobian[ib][ib]+=state.derivative;
        if(ia!==undefined&&ib!==undefined){jacobian[ia][ib]-=state.derivative;jacobian[ib][ia]-=state.derivative;}
      }
    }
    return {flows,balances,emitters,jacobian,residual:unknown.map(i=>balances[i])};
  }
  for(;iterations<solver.maximumIterations;iterations++) {
    const state=evaluate(heads,true),norm=maxAbs(state.residual);history.push({iteration:iterations,continuityResidualM3S:norm});
    if(norm<=solver.flowToleranceM3S){termination='residual-tolerance';break;}
    let correction;
    try{correction=solvePositiveDefinite(state.jacobian,state.residual.map(x=>-x));}
    catch(error){fail('solver',error.message,'singular_hydraulic_system');}
    let accepted=false;
    for(let step=1;step>=1/1048576;step/=2) {
      const candidate=[...heads]; for(let j=0;j<unknown.length;j++)candidate[unknown[j]]+=step*correction[j];
      if(candidate.some(v=>!Number.isFinite(v)))continue;
      const candidateNorm=maxAbs(evaluate(candidate).residual);
      if(candidateNorm<norm||candidateNorm<=solver.flowToleranceM3S){heads=candidate;accepted=true;break;}
    }
    if(!accepted){termination='line-search-stalled';break;}
  }
  const final=evaluate(heads),rhoG=fluid.density*fluid.gravity,checks=[],issues=[];
  const resultLinks=links.map((link,i)=>{
    const q=final.flows[i],headDropM=heads[indices.get(link.from)]-heads[indices.get(link.to)],computedHeadLossM=hydraulicLinkLoss(link,q,fluid);
    const row={id:link.id,name:link.name,from:link.from,to:link.to,kind:link.kind,flowM3S:q,headDropM,computedHeadLossM,energyResidualM:headDropM-computedHeadLossM};
    if(link.kind==='pipe') {
      const state=mepPressureDrop(link,q,fluid);
      Object.assign(row,{velocityMS:state.velocity,reynolds:state.reynolds,frictionFactor:state.frictionFactor,regime:state.regime,diameterM:link.diameter,lengthM:link.length});
      checks.push(check(link.id+'-velocity',link.name+' 流速绝对值',Math.abs(state.velocity),'lte',link.maxVelocityMS,'m/s',link.source));
      if(state.regime==='transition-review')issues.push(issue(link.id+'-transition','warning',link.id+' 位于 Re 2000–4000，过渡流阻力须复核'));
    } else if(link.kind==='pump') {
      const headGainM=-computedHeadLossM,admissible=q>=link.minimumFlowM3S&&q<=link.maximumFlowM3S&&q>=0&&headGainM>=0;
      Object.assign(row,{headGainM,pumpCurveAdmissible:admissible,hydraulicPowerW:admissible?rhoG*q*headGainM:null,inputPowerW:admissible?rhoG*q*headGainM/link.efficiency:null});
      checks.push(check(link.id+'-min-flow',link.name+' 泵曲线流量下限',q,'gte',link.minimumFlowM3S,'m³/s',link.source),check(link.id+'-max-flow',link.name+' 泵曲线流量上限',q,'lte',link.maximumFlowM3S,'m³/s',link.source),check(link.id+'-head',link.name+' 泵扬程',headGainM,'gte',0,'m',link.source));
      if(!admissible)issues.push(issue(link.id+'-curve-domain','error',link.id+' 的数学解在泵物理曲线范围之外，不能作为有效运行点；未自动切换泵/阀状态'));
    }
    return row;
  });
  const resultNodes=nodes.map((node,i)=>{
    const pressurePa=(heads[i]-node.elevationM)*rhoG;
    if(node.kind==='junction')checks.push(check(node.id+'-min-pressure',node.name+' 最小服务表压',pressurePa,'gte',node.minimumPressurePa,'Pa',node.limitSource),check(node.id+'-max-pressure',node.name+' 最大表压',pressurePa,'lte',node.maximumPressurePa,'Pa',node.limitSource));
    return {id:node.id,name:node.name,kind:node.kind,elevationM:node.elevationM,headM:heads[i],pressurePa,demandM3S:node.demandM3S??0,emitterFlowM3S:final.emitters[i].flow,boundarySupplyM3S:node.kind==='reservoir'?final.balances[i]:0,continuityResidualM3S:node.kind==='junction'?final.balances[i]:0};
  });
  const continuityResidualM3S=maxAbs(final.residual),energyResidualM=maxAbs(resultLinks.map(l=>l.energyResidualM));
  const converged=continuityResidualM3S<=solver.flowToleranceM3S&&energyResidualM<=solver.headToleranceM;
  if(converged)termination='residual-tolerance';
  if(!converged)issues.push(issue('hydraulic-not-converged','error','管网未满足显式连续性/能量残差容差；以下数值为未收敛末次迭代，不能用于设计结论'));
  issues.push(...checkIssues(checks));
  const totalBoundarySupplyM3S=resultNodes.reduce((s,v)=>s+v.boundarySupplyM3S,0),totalPrescribedDemandM3S=resultNodes.reduce((s,v)=>s+v.demandM3S,0),totalEmitterFlowM3S=resultNodes.reduce((s,v)=>s+v.emitterFlowM3S,0);
  const headFlowBalanceM4S=resultNodes.reduce((s,v)=>s+v.headM*(v.boundarySupplyM3S-v.demandM3S-v.emitterFlowM3S),0)-resultLinks.reduce((s,v)=>s+v.flowM3S*v.computedHeadLossM,0);
  return {results:{converged,hydraulicallyAdmissible:converged&&!issues.some(v=>v.severity==='error'),termination,iterations,componentCount:n.components,cycleRank:links.length-nodes.length+n.components,nodes:resultNodes,links:resultLinks,totalBoundarySupplyM3S,totalPrescribedDemandM3S,totalEmitterFlowM3S,globalContinuityResidualM3S:totalBoundarySupplyM3S-totalPrescribedDemandM3S-totalEmitterFlowM3S,energyBalanceResidualW:rhoG*headFlowBalanceM4S,continuityResidualM3S,energyResidualM,tolerances:clone(solver),iterationHistory:history,checks,pressureDependentOutletModel:'explicit-coefficient-times-positive-pressure-head-to-exponent',solverModel:'damped-nodal-newton-with-link-inversion'},issues,quantities:links.filter(v=>v.kind==='pipe').map(v=>({id:v.id,name:v.name,quantity:v.length,unit:'m'})),tables:[table('hydraulic-nodes','节点水头与供需平衡',[col('id','节点'),col('headM','水头','m'),col('pressurePa','表压','Pa'),col('demandM3S','规定需求','m³/s'),col('emitterFlowM3S','压力出流','m³/s'),col('boundarySupplyM3S','边界供流','m³/s'),col('continuityResidualM3S','连续性残差','m³/s')],resultNodes),table('hydraulic-links','管路能量平衡',[col('id','管段'),col('from','起点'),col('to','终点'),col('flowM3S','流量','m³/s'),col('headDropM','水头差','m'),col('computedHeadLossM','阻力/负扬程','m'),col('energyResidualM','能量残差','m'),col('regime','流态')],resultLinks),table('hydraulic-pumps','泵实际运行点',[col('id','泵'),col('flowM3S','流量','m³/s'),col('headGainM','扬程','m'),col('hydraulicPowerW','水力功率','W'),col('inputPowerW','输入功率','W'),col('pumpCurveAdmissible','在给定曲线内')],resultLinks.filter(v=>v.kind==='pump'))],diagrams:[{id:'hydraulic-network',title:'真实管网连通与计算流向（负值表示反向）',nodes:nodes.map(v=>({id:v.id,label:v.name})),edges:resultLinks.map(v=>({from:v.from,to:v.to,label:v.id+' / '+(v.flowM3S*1000).toPrecision(5)+' L/s'}))}]};
}

function normalizeElectrical(input) {
  plain(input,'input',['basis','source','scenarios','coordination','circuits']);
  const s=plain(input.source,'input.source',['id','name','lineVoltageV','source']);
  const source={id:id(s.id,'input.source.id'),name:text(s.name,'input.source.name',200),lineVoltageV:positive(s.lineVoltageV,'input.source.lineVoltageV',1000000),source:text(s.source,'input.source.source')};
  const scenarios=unique(rows(input.scenarios,'input.scenarios',MEP_ADVANCED_LIMITS.scenarios,1).map((v,i)=>{
    const p='input.scenarios.'+i;plain(v,p,['id','name','voltageFactor','sourceResistanceOhm','sourceReactanceOhm','source']);
    const row={id:id(v.id,p+'.id'),name:text(v.name,p+'.name',200),voltageFactor:positive(v.voltageFactor,p+'.voltageFactor',2),sourceResistanceOhm:number(v.sourceResistanceOhm,p+'.sourceResistanceOhm',0,1e6),sourceReactanceOhm:number(v.sourceReactanceOhm,p+'.sourceReactanceOhm',0,1e6),source:text(v.source,p+'.source')};
    if(Math.hypot(row.sourceResistanceOhm,row.sourceReactanceOhm)===0)fail(p,'电源等值阻抗不能为零');
    return row;
  }),'input.scenarios');
  const c=plain(input.coordination,'input.coordination',['requiredMarginS','source']),coordination={requiredMarginS:number(c.requiredMarginS,'input.coordination.requiredMarginS',0,1000),source:text(c.source,'input.coordination.source')};
  const circuits=unique(rows(input.circuits,'input.circuits',MEP_ADVANCED_LIMITS.circuits,1).map((v,i)=>{
    const p='input.circuits.'+i;plain(v,p,['id','name','parentId','impedance','resistanceFactors','protection']);
    const z=plain(v.impedance,p+'.impedance',['resistanceOhm','reactanceOhm','source']);
    const impedance={resistanceOhm:number(z.resistanceOhm,p+'.impedance.resistanceOhm',0,1e6),reactanceOhm:number(z.reactanceOhm,p+'.impedance.reactanceOhm',0,1e6),source:text(z.source,p+'.impedance.source')};
    if(Math.hypot(impedance.resistanceOhm,impedance.reactanceOhm)===0)fail(p+'.impedance','支路阻抗不能为零');
    const factors=rows(v.resistanceFactors,p+'.resistanceFactors',scenarios.length,scenarios.length).map((f,j)=>{const q=p+'.resistanceFactors.'+j;plain(f,q,['scenarioId','factor','source']);return {scenarioId:id(f.scenarioId,q+'.scenarioId'),factor:positive(f.factor,q+'.factor',100),source:text(f.source,q+'.source')};});
    if(new Set(factors.map(f=>f.scenarioId)).size!==scenarios.length||factors.some(f=>!scenarios.some(s=>s.id===f.scenarioId)))fail(p+'.resistanceFactors','每个场景须恰有一个明确电阻系数');
    const pr=plain(v.protection,p+'.protection',['id','breakingCapacityA','maximumClearingTimeS','curve','source']);
    const cr=plain(pr.curve,p+'.protection.curve',['basis','points','source']);
    choice(cr.basis,p+'.protection.curve.basis',['non-current-limiting-time-delay']);
    const points=rows(cr.points,p+'.protection.curve.points',MEP_ADVANCED_LIMITS.curvePoints,2).map((pt,j)=>{const q=p+'.protection.curve.points.'+j;plain(pt,q,['currentA','minimumOperatingTimeS','maximumClearingTimeS']);const row={currentA:positive(pt.currentA,q+'.currentA',1e9),minimumOperatingTimeS:positive(pt.minimumOperatingTimeS,q+'.minimumOperatingTimeS',1e6),maximumClearingTimeS:positive(pt.maximumClearingTimeS,q+'.maximumClearingTimeS',1e6)};if(row.minimumOperatingTimeS>row.maximumClearingTimeS)fail(q,'最早动作时间不得晚于最晚完全开断时间');return row;});
    for(let j=1;j<points.length;j++)if(points[j].currentA<=points[j-1].currentA||points[j].minimumOperatingTimeS>points[j-1].minimumOperatingTimeS||points[j].maximumClearingTimeS>points[j-1].maximumClearingTimeS)fail(p+'.protection.curve.points','电流须严格递增，时间包络须不递增');
    const protection={id:id(pr.id,p+'.protection.id'),breakingCapacityA:positive(pr.breakingCapacityA,p+'.protection.breakingCapacityA',1e9),maximumClearingTimeS:positive(pr.maximumClearingTimeS,p+'.protection.maximumClearingTimeS',1e6),curve:{basis:cr.basis,points,source:text(cr.source,p+'.protection.curve.source')},source:text(pr.source,p+'.protection.source')};
    return {id:id(v.id,p+'.id'),name:text(v.name,p+'.name',200),parentId:id(v.parentId,p+'.parentId'),impedance,resistanceFactors:factors,protection};
  }),'input.circuits');
  unique([source,...circuits,...circuits.map(v=>v.protection)],'input.electrical-ids');
  const byId=new Map(circuits.map(v=>[v.id,v])),children=new Map([[source.id,[]],...circuits.map(v=>[v.id,[]])]);
  for(const circuit of circuits){if(!children.has(circuit.parentId))fail('input.circuits','未知上游节点：'+circuit.parentId);children.get(circuit.parentId).push(circuit.id);}
  const order=[],pending=[source.id],seen=new Set();
  for(let i=0;i<pending.length;i++){const nid=pending[i];if(seen.has(nid))fail('input.circuits','配电网络形成循环');seen.add(nid);if(nid!==source.id)order.push(nid);pending.push(...children.get(nid));}
  if(order.length!==circuits.length)fail('input.circuits','存在环或未连接至唯一等值电源的支路');
  return {basis:basis(input.basis),source,scenarios,coordination,circuits,byId,children,order};
}

function curveAt(curve,currentA) {
  const points=curve.points;
  if(currentA<points[0].currentA)return {coverage:'below-defined-range',minimumOperatingTimeS:null,maximumClearingTimeS:null};
  if(currentA>points.at(-1).currentA)return {coverage:'above-defined-range',minimumOperatingTimeS:null,maximumClearingTimeS:null};
  let i=1;while(i<points.length-1&&points[i].currentA<currentA)i++;
  const a=points[i-1],b=points[i],fraction=Math.log(currentA/a.currentA)/Math.log(b.currentA/a.currentA);
  const interpolate=key=>Math.exp(Math.log(a[key])+fraction*Math.log(b[key]/a[key]));
  return {coverage:'covered',minimumOperatingTimeS:interpolate('minimumOperatingTimeS'),maximumClearingTimeS:interpolate('maximumClearingTimeS')};
}
function curvePower(curve,currentA,key) {
  const points=curve.points;let i=1;while(i<points.length-1&&points[i].currentA<currentA)i++;
  const a=points[i-1],b=points[i],exponent=Math.log(b[key]/a[key])/Math.log(b.currentA/a.currentA);
  return {exponent,logCoefficient:Math.log(a[key])-exponent*Math.log(a.currentA)};
}
/** Exact interval minimum for the stated piecewise log-log interpolation. */
function envelopeSeparation(upstream,downstream,minimumCurrentA,maximumCurrentA,requiredMarginS) {
  if(minimumCurrentA<Math.max(upstream.points[0].currentA,downstream.points[0].currentA)||maximumCurrentA>Math.min(upstream.points.at(-1).currentA,downstream.points.at(-1).currentA))return {status:'not-covered',minimumSeparationS:null,criticalCurrentA:null,marginAfterRequirementS:null,evaluatedCurrentCount:0};
  const points=[...new Set([minimumCurrentA,maximumCurrentA,...upstream.points.map(v=>v.currentA),...downstream.points.map(v=>v.currentA)].filter(v=>v>=minimumCurrentA&&v<=maximumCurrentA))].sort((a,b)=>a-b),candidates=[...points];
  for(let i=1;i<points.length;i++) {
    const left=points[i-1],right=points[i],mid=Math.sqrt(left)*Math.sqrt(right),u=curvePower(upstream,mid,'minimumOperatingTimeS'),d=curvePower(downstream,mid,'maximumClearingTimeS');
    if(u.exponent<0&&d.exponent<0&&Math.abs(u.exponent-d.exponent)>1e-14) {
      const logCritical=(Math.log(-d.exponent)+d.logCoefficient-Math.log(-u.exponent)-u.logCoefficient)/(u.exponent-d.exponent);
      if(logCritical>Math.log(left)&&logCritical<Math.log(right))candidates.push(Math.exp(logCritical));
    }
  }
  let minimumSeparationS=Infinity,criticalCurrentA=null;
  for(const currentA of candidates) {const separation=curveAt(upstream,currentA).minimumOperatingTimeS-curveAt(downstream,currentA).maximumClearingTimeS;if(separation<minimumSeparationS){minimumSeparationS=separation;criticalCurrentA=currentA;}}
  const marginAfterRequirementS=minimumSeparationS-requiredMarginS;
  return {status:marginAfterRequirementS>=0?'pass':'fail',minimumSeparationS,criticalCurrentA,marginAfterRequirementS,evaluatedCurrentCount:candidates.length};
}

function electrical(input) {
  const n=normalizeElectrical(input),faults=[],deviceDutyChecks=[],clearingChecks=[],issues=[],pairChecks=[];
  const maps=new Map();
  for(const scenario of n.scenarios) {
    const known=new Map();
    function fault(nodeId,resistanceOhm,reactanceOhm,path) {
      const impedanceOhm=Math.hypot(resistanceOhm,reactanceOhm),phaseVoltageV=scenario.voltageFactor*n.source.lineVoltageV/Math.sqrt(3),currentA=phaseVoltageV/impedanceOhm;
      const row={scenarioId:scenario.id,nodeId,resistanceOhm,reactanceOhm,impedanceOhm,phaseVoltageV,currentA,currentRealA:phaseVoltageV*resistanceOhm/impedanceOhm**2,currentImaginaryA:-phaseVoltageV*reactanceOhm/impedanceOhm**2,impedanceAngleDeg:Math.atan2(reactanceOhm,resistanceOhm)*180/Math.PI,pathCircuitIds:path};
      known.set(nodeId,row);faults.push(row);return row;
    }
    fault(n.source.id,scenario.sourceResistanceOhm,scenario.sourceReactanceOhm,[]);
    for(const circuitId of n.order) {
      const c=n.byId.get(circuitId),parent=known.get(c.parentId),factor=c.resistanceFactors.find(v=>v.scenarioId===scenario.id).factor;
      const row=fault(c.id,parent.resistanceOhm+c.impedance.resistanceOhm*factor,parent.reactanceOhm+c.impedance.reactanceOhm,[...parent.pathCircuitIds,c.id]);
      // The device is at the sending end. Its breaking duty is not the smaller end-of-cable current.
      deviceDutyChecks.push({...check(`${scenario.id}-${c.protection.id}-breaking`,c.protection.id+' 装设点分断容量',parent.currentA,'lte',c.protection.breakingCapacityA,'A',c.protection.source),scenarioId:scenario.id,circuitId:c.id,deviceId:c.protection.id,installationNodeId:c.parentId});
      const curve=curveAt(c.protection.curve,row.currentA),status=curve.coverage==='covered'?(curve.maximumClearingTimeS<=c.protection.maximumClearingTimeS?'pass':'fail'):'not-covered';
      clearingChecks.push({scenarioId:scenario.id,circuitId:c.id,deviceId:c.protection.id,faultCurrentA:row.currentA,...curve,allowedClearingTimeS:c.protection.maximumClearingTimeS,status});
      if(status==='not-covered')issues.push(issue(`${scenario.id}-${c.id}-curve-uncovered`,'warning',c.protection.id+' 的曲线不覆盖 '+scenario.id+' 末端故障电流，未外推或给出通过结论'));
      if(status==='fail')issues.push(issue(`${scenario.id}-${c.id}-clearing-time`,'error',c.protection.id+' 最晚开断时间超过明示限值'));
    }
    maps.set(scenario.id,known);
  }
  for(const circuitId of n.order) {
    const down=n.byId.get(circuitId),up=n.byId.get(down.parentId);if(!up)continue;
    const subtree=[],pending=[down.id];for(let i=0;i<pending.length;i++){subtree.push(pending[i]);pending.push(...n.children.get(pending[i]));}
    const minimumCurrentA=Math.min(...n.scenarios.flatMap(s=>subtree.map(id=>maps.get(s.id).get(id).currentA)));
    const maximumCurrentA=Math.max(...n.scenarios.map(s=>maps.get(s.id).get(down.parentId).currentA));
    const separation=envelopeSeparation(up.protection.curve,down.protection.curve,minimumCurrentA,maximumCurrentA,n.coordination.requiredMarginS);
    pairChecks.push({upstreamDeviceId:up.protection.id,downstreamDeviceId:down.protection.id,minimumCurrentA,maximumCurrentA,requiredMarginS:n.coordination.requiredMarginS,...separation,selectivityCertified:false,manufacturerPairTestVerified:false});
    if(separation.status==='fail')issues.push(issue(up.id+'-'+down.id+'-curve-overlap','error','给定故障区间内 '+up.protection.id+' 最早动作与 '+down.protection.id+' 最晚开断包络未达到明示时间间隔'));
    if(separation.status==='not-covered')issues.push(issue(up.id+'-'+down.id+'-curve-uncovered','warning','给定故障区间超出 '+up.protection.id+' / '+down.protection.id+' 的完整曲线覆盖；未据局部包络给出通过结论'));
  }
  issues.push(...checkIssues(deviceDutyChecks));
  const faultEnvelopes=[n.source.id,...n.order].map(nodeId=>{const values=faults.filter(v=>v.nodeId===nodeId);return {nodeId,minimumCurrentA:Math.min(...values.map(v=>v.currentA)),maximumCurrentA:Math.max(...values.map(v=>v.currentA))};});
  const allProvidedNumericChecksPassed=deviceDutyChecks.every(v=>v.status==='pass')&&clearingChecks.every(v=>v.status==='pass')&&pairChecks.every(v=>v.status==='pass');
  return {results:{phaseModel:'balanced-three-phase-bolted-fault-positive-sequence',currentDefinition:'prospective-symmetrical-rms',faults,faultEnvelopes,deviceDutyChecks,clearingChecks,pairChecks,allProvidedNumericChecksPassed,shortCircuitCalculated:true,continuousCurveEnvelopeCompared:pairChecks.length>0,manufacturerPairTestVerified:false,selectivityCertified:false,earthingFaultsCalculated:false},issues,quantities:n.circuits.map(v=>({id:v.protection.id,name:v.protection.id,quantity:1,unit:'台'})),tables:[table('three-phase-faults','显式场景三相短路',[col('scenarioId','场景'),col('nodeId','故障节点'),col('resistanceOhm','等值 R','Ω'),col('reactanceOhm','等值 X','Ω'),col('impedanceOhm','等值 |Z|','Ω'),col('currentA','对称 RMS','A'),col('currentRealA','电流实部','A'),col('currentImaginaryA','电流虚部','A')],faults),table('breaking-duty','装设点分断容量核对',[col('scenarioId','场景'),col('deviceId','保护'),col('installationNodeId','装设节点'),col('actual','装设点故障电流','A'),col('limit','分断容量','A'),col('status','数值核对')],deviceDutyChecks),table('fault-clearing','末端故障开断时间',[col('scenarioId','场景'),col('deviceId','保护'),col('faultCurrentA','故障电流','A'),col('minimumOperatingTimeS','最早动作','s'),col('maximumClearingTimeS','最晚开断','s'),col('allowedClearingTimeS','明示时间限值','s'),col('coverage','曲线覆盖'),col('status','数值核对')],clearingChecks),table('time-envelope-separation','连续区间曲线包络比较（非组合认证）',[col('upstreamDeviceId','上级'),col('downstreamDeviceId','下级'),col('minimumCurrentA','范围下限','A'),col('maximumCurrentA','范围上限','A'),col('criticalCurrentA','最小间隔处','A'),col('minimumSeparationS','最小时间间隔','s'),col('requiredMarginS','要求间隔','s'),col('status','数值核对')],pairChecks)],diagrams:[{id:'fault-network',title:'单电源径向短路阻抗网络',nodes:[{id:n.source.id,label:n.source.name},...n.circuits.map(v=>({id:v.id,label:v.name}))],edges:n.circuits.map(v=>({from:v.parentId,to:v.id,label:v.protection.id+' / '+v.impedance.resistanceOhm+' + j'+v.impedance.reactanceOhm+' Ω'}))}]};
}

const OUTPUT_UNITS = {
  [WATER]:{
    ...Object.fromEntries(['totalBoundarySupplyM3S','totalPrescribedDemandM3S','totalEmitterFlowM3S','globalContinuityResidualM3S','continuityResidualM3S'].map(k=>['results.'+k,'m³/s'])),
    'results.energyBalanceResidualW':'W','results.energyResidualM':'m','results.iterations':'1','results.componentCount':'1','results.cycleRank':'1',
    ...Object.fromEntries(['headM','elevationM'].map(k=>['results.nodes.*.'+k,'m'])),
    ...Object.fromEntries(['demandM3S','emitterFlowM3S','boundarySupplyM3S','continuityResidualM3S'].map(k=>['results.nodes.*.'+k,'m³/s'])),
    'results.nodes.*.pressurePa':'Pa','results.links.*.flowM3S':'m³/s','results.links.*.velocityMS':'m/s','results.links.*.reynolds':'1','results.links.*.frictionFactor':'1',
    ...Object.fromEntries(['headDropM','computedHeadLossM','energyResidualM','headGainM','diameterM','lengthM'].map(k=>['results.links.*.'+k,'m'])),
    'results.links.*.hydraulicPowerW':'W','results.links.*.inputPowerW':'W'
  },
  [ELECTRICAL]:{
    ...Object.fromEntries(['resistanceOhm','reactanceOhm','impedanceOhm'].map(k=>['results.faults.*.'+k,'Ω'])),
    ...Object.fromEntries(['currentA','currentRealA','currentImaginaryA'].map(k=>['results.faults.*.'+k,'A'])),
    'results.faults.*.phaseVoltageV':'V','results.faults.*.impedanceAngleDeg':'°',
    'results.faultEnvelopes.*.minimumCurrentA':'A','results.faultEnvelopes.*.maximumCurrentA':'A',
    'results.clearingChecks.*.faultCurrentA':'A','results.clearingChecks.*.minimumOperatingTimeS':'s','results.clearingChecks.*.maximumClearingTimeS':'s',
    ...Object.fromEntries(['minimumCurrentA','maximumCurrentA','criticalCurrentA'].map(k=>['results.pairChecks.*.'+k,'A'])),
    'results.pairChecks.*.minimumSeparationS':'s','results.pairChecks.*.marginAfterRequirementS':'s'
  }
};
const INPUT_UNITS = {
  [WATER]:{'fluid.densityKgM3':'kg/m³','fluid.dynamicViscosityPaS':'Pa·s','fluid.gravityMS2':'m/s²','nodes.*.elevationM':'m','nodes.*.headM':'m','nodes.*.demandM3S':'m³/s','nodes.*.minimumPressurePa':'Pa','nodes.*.maximumPressurePa':'Pa','nodes.*.emitter.exponent':'1','nodes.*.emitter.thresholdHeadM':'m','links.*.lengthM':'m','links.*.diameterM':'m','links.*.roughnessM':'m','links.*.minorLossCoefficient':'1','links.*.maxVelocityMS':'m/s','links.*.shutoffHeadM':'m','links.*.minimumFlowM3S':'m³/s','links.*.maximumFlowM3S':'m³/s','links.*.efficiency':'1','links.*.exponent':'1'},
  [ELECTRICAL]:{'source.lineVoltageV':'V','scenarios.*.voltageFactor':'1','scenarios.*.sourceResistanceOhm':'Ω','scenarios.*.sourceReactanceOhm':'Ω','coordination.requiredMarginS':'s','circuits.*.impedance.resistanceOhm':'Ω','circuits.*.impedance.reactanceOhm':'Ω','circuits.*.resistanceFactors.*.factor':'1','circuits.*.protection.breakingCapacityA':'A','circuits.*.protection.maximumClearingTimeS':'s','circuits.*.protection.curve.points.*.currentA':'A','circuits.*.protection.curve.points.*.minimumOperatingTimeS':'s','circuits.*.protection.curve.points.*.maximumClearingTimeS':'s'}
};
export function listMepAdvancedTools() { return clone(DEFINITIONS.map(d=>({...d,version:MEP_ADVANCED_VERSION,inputPathUnits:INPUT_UNITS[d.id],outputUnits:OUTPUT_UNITS[d.id]}))); }
export function runMepAdvancedTool(toolId,input) {
  const descriptor=DEFINITIONS.find(d=>d.id===toolId);if(!descriptor)fail('toolId','不支持的高级机电工具','unsupported_tool');preflight(input);
  const raw=toolId===WATER?hydraulic(input):electrical(input);finite(raw);
  return {format:'tensorarchitect-mep-advanced-result',schemaVersion:1,version:MEP_ADVANCED_VERSION,toolId,discipline:descriptor.discipline,status:raw.issues.some(v=>v.severity==='error')?'requires-correction':raw.issues.length?'requires-review':'calculated',...raw,input:clone(input),sourceEvidenceVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,sources:clone(descriptor.sources),limitations:clone(descriptor.limitations)};
}
