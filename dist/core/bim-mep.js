/** Steady incompressible hydraulic network. All quantities are SI; pressure is gauge Pa. */
import {normalizeMepNetwork,engineeringNumber} from './bim-engineering-schema.js';
import {solvePositiveDefinite,maxAbs,stableEngineeringHash,engineeringGeometryFingerprint,engineeringAnalyticalGeometryFingerprint} from './bim-engineering-math.js';

export function mepSection(edge){const area=edge.shape==='circle'?Math.PI*edge.diameter**2/4:edge.width*edge.height;return {area,hydraulicDiameter:edge.shape==='circle'?edge.diameter:2*edge.width*edge.height/(edge.width+edge.height)};}

/** Exact laminar rectangular-duct series, truncated after odd n=99 (remainder < 1e-8). */
function laminarResistance(edge,fluid){
  if(edge.shape==='circle')return 128*fluid.dynamicViscosity*edge.length/(Math.PI*edge.diameter**4);
  const a=Math.max(edge.width,edge.height),b=Math.min(edge.width,edge.height);let sum=0;
  for(let n=1;n<100;n+=2)sum+=Math.tanh(n*Math.PI*a/(2*b))/n**5;
  return 12*fluid.dynamicViscosity*edge.length/(a*b**3*(1-192*b*sum/(Math.PI**5*a)));
}

/** Colebrook's implicit smooth/rough pipe relation, solved in x=1/sqrt(f). */
export function colebrookFriction(reynolds,relativeRoughness){
  engineeringNumber(reynolds,'湍流 Reynolds 数',4000,1e12);engineeringNumber(relativeRoughness,'相对粗糙度',0,.1);
  let lo=.1,hi=100;const f=x=>x+2*Math.log10(relativeRoughness/3.7+2.51*x/reynolds);
  for(let i=0;i<65;i++){const mid=(lo+hi)/2;if(f(mid)>0)hi=mid;else lo=mid;}
  return 1/((lo+hi)/2)**2;
}

export function mepPressureDrop(edge,flow,fluid){
  const {area,hydraulicDiameter:d}=mepSection(edge),velocity=flow/area,reynolds=fluid.density*Math.abs(velocity)*d/fluid.dynamicViscosity;
  let loss,frictionFactor=null,regime='specified';
  if(edge.model==='linear')loss=edge.resistance*flow;
  else if(edge.model==='quadratic')loss=edge.resistance*flow*Math.abs(flow);
  else {
    const local=edge.minorLoss*fluid.density*velocity*Math.abs(velocity)/2;
    if(edge.frictionFactor!=null){frictionFactor=edge.frictionFactor;regime='fixed-friction';loss=(frictionFactor*edge.length/d+edge.minorLoss)*fluid.density*velocity*Math.abs(velocity)/2;}
    else {
      if(edge.roughness/d>.1)throw new RangeError('相对粗糙度超过 Colebrook 支持范围 '+edge.id);
      const linear=laminarResistance(edge,fluid)*flow;
      if(reynolds<=2000){regime='laminar';frictionFactor=reynolds===0?null:2*d*laminarResistance(edge,fluid)*area/(edge.length*fluid.density*Math.max(Math.abs(velocity),1e-30));loss=linear+local;}
      else {
        frictionFactor=colebrookFriction(Math.max(4000,reynolds),edge.roughness/d);
        const turbulent=frictionFactor*edge.length/d*fluid.density*velocity*Math.abs(velocity)/2;
        if(reynolds<4000){regime='transition-review';const t=(reynolds-2000)/2000,weight=t*t*(3-2*t);loss=(1-weight)*linear+weight*turbulent+local;}
        else {regime='turbulent';loss=turbulent+local;}
      }
    }
  }
  return {loss,velocity,reynolds,frictionFactor,regime,area,hydraulicDiameter:d};
}

function invertPressure(edge,drop,fluid){
  if(edge.model==='linear')return {flow:drop/edge.resistance,gradient:1/edge.resistance};
  if(edge.model==='quadratic'){const flow=Math.sign(drop)*Math.sqrt(Math.abs(drop)/edge.resistance);return {flow,gradient:1/(2*Math.sqrt(edge.resistance*Math.max(Math.abs(drop),1e-8)))};}
  if(Math.abs(drop)<1e-14){const grad=edge.frictionFactor==null?1/laminarResistance(edge,fluid):1/Math.max(1e-8,mepPressureDrop(edge,1e-8,fluid).loss/1e-8);return {flow:0,gradient:grad};}
  const target=Math.abs(drop);let lo=0,hi=Math.max(1e-8,Math.abs(drop)/laminarResistance(edge,fluid));
  hi=Math.min(hi,1e5);for(let i=0;i<60&&mepPressureDrop(edge,hi,fluid).loss<target;i++)hi*=2;
  if(!Number.isFinite(hi)||mepPressureDrop(edge,hi,fluid).loss<target)throw new RangeError('无法为管流建立压力求根区间 '+edge.id);
  for(let i=0;i<72;i++){const mid=(lo+hi)/2;if(mepPressureDrop(edge,mid,fluid).loss>target)hi=mid;else lo=mid;}
  const positive=(lo+hi)/2,epsilon=Math.max(positive*1e-5,1e-11),left=Math.max(0,positive-epsilon),right=positive+epsilon;
  const derivative=(mepPressureDrop(edge,right,fluid).loss-mepPressureDrop(edge,left,fluid).loss)/(right-left);
  if(!(derivative>0&&Number.isFinite(derivative)))throw new RangeError('非单调管路阻力 '+edge.id);
  return {flow:Math.sign(drop)*positive,gradient:1/derivative};
}

function validateAnchors(nodes,edges){
  const adjacency=new Map(nodes.map(n=>[n.id,[]]));for(const e of edges){adjacency.get(e.from).push(e.to);adjacency.get(e.to).push(e.from);}
  const seen=new Set(),byId=new Map(nodes.map(n=>[n.id,n]));
  for(const node of nodes){if(seen.has(node.id))continue;const stack=[node.id],component=[];let anchored=false;
    while(stack.length){const id=stack.pop();if(seen.has(id))continue;seen.add(id);component.push(id);if(byId.get(id).pressure!==null)anchored=true;stack.push(...adjacency.get(id).filter(x=>!seen.has(x)));}
    if(!anchored)throw new RangeError('每个连通网络至少需要一个压力边界；未约束节点：'+component.join(', '));
  }
}

export function solveMepNetwork(input,{maxIterations=100,flowTolerance=1e-9,pressureTolerance=1e-4}={}){
  const network=normalizeMepNetwork(input),{nodes,fluid}=network,edges=network.edges.filter(e=>e.enabled);
  engineeringNumber(maxIterations,'迭代次数',1,500);engineeringNumber(flowTolerance,'流量残差容差',1e-14,.1);engineeringNumber(pressureTolerance,'压力残差容差',1e-10,100);
  if(!Number.isSafeInteger(maxIterations))throw new RangeError('迭代次数须为整数');
  if(!nodes.length||!edges.length)return {status:'not-configured',converged:false,scope:'steady-incompressible',engineeringApproved:false,diagnostics:['请建立管路连接与压力边界。'],nodes:[],edges:[]};
  validateAnchors(nodes,edges);const indices=new Map(nodes.map((n,i)=>[n.id,i])),unknown=nodes.flatMap((n,i)=>n.pressure===null?[i]:[]),rowOf=new Map(unknown.map((i,j)=>[i,j]));
  const known=nodes.filter(n=>n.pressure!==null).map(n=>n.pressure+fluid.density*fluid.gravity*n.position[2]);const mean=known.reduce((s,x)=>s+x,0)/known.length;
  let potentials=nodes.map(n=>n.pressure===null?mean:n.pressure+fluid.density*fluid.gravity*n.position[2]),iterations=0,converged=false;
  const evaluate=(values,withJacobian=false)=>{
    const balances=nodes.map(n=>n.demand),flows=[],jacobian=withJacobian?Array.from({length:unknown.length},()=>new Float64Array(unknown.length)):null;
    for(const edge of edges){const a=indices.get(edge.from),b=indices.get(edge.to),state=invertPressure(edge,values[a]-values[b]+edge.pumpPressure,fluid);flows.push(state.flow);balances[a]+=state.flow;balances[b]-=state.flow;
      if(withJacobian){const ia=rowOf.get(a),ib=rowOf.get(b);if(ia!==undefined)jacobian[ia][ia]+=state.gradient;if(ib!==undefined)jacobian[ib][ib]+=state.gradient;if(ia!==undefined&&ib!==undefined){jacobian[ia][ib]-=state.gradient;jacobian[ib][ia]-=state.gradient;}}
    }return {balances,flows,residual:unknown.map(i=>balances[i]),jacobian};
  };
  for(;iterations<maxIterations;iterations++){
    const current=evaluate(potentials,true),norm=maxAbs(current.residual);if(norm<=flowTolerance){converged=true;break;}
    const correction=solvePositiveDefinite(current.jacobian,current.residual.map(x=>-x)),oldNorm=norm;let accepted=false;
    for(let step=1;step>=1/65536;step/=2){const candidate=[...potentials];for(let j=0;j<unknown.length;j++)candidate[unknown[j]]+=step*correction[j];const next=evaluate(candidate);if(maxAbs(next.residual)<oldNorm||maxAbs(next.residual)<=flowTolerance){potentials=candidate;accepted=true;break;}}
    if(!accepted)break;
  }
  const final=evaluate(potentials),rows=edges.map((edge,i)=>{const a=indices.get(edge.from),b=indices.get(edge.to),physics=mepPressureDrop(edge,final.flows[i],fluid);return {id:edge.id,objectId:edge.objectId,from:edge.from,to:edge.to,flow:final.flows[i],...physics,pressureResidual:potentials[a]-potentials[b]+edge.pumpPressure-physics.loss};});
  const continuityResidual=maxAbs(final.residual),energyResidual=maxAbs(rows.map(r=>r.pressureResidual));converged=continuityResidual<=flowTolerance&&energyResidual<=pressureTolerance;
  const diagnostics=[];if(rows.some(r=>r.regime==='transition-review'))diagnostics.push('存在 Re 2000–4000 过渡流；此区间使用平滑插值，仅供复核，未标记为已验证流动工况。');
  if(fluid.density<50&&rows.some(r=>Math.abs(r.velocity)>30))diagnostics.push('气体流速超过 30 m/s；恒密度近似需另行复核。');
  if(!converged)diagnostics.push('未达到指定连续方程或能量方程残差；不得使用为收敛计算结果。');
  const resultNodes=nodes.map((n,i)=>({id:n.id,name:n.name,position:n.position,pressure:potentials[i]-fluid.density*fluid.gravity*n.position[2],hydraulicPotential:potentials[i],demand:n.demand,boundary:n.pressure!==null,boundarySupply:n.pressure!==null?final.balances[i]:0,continuityResidual:n.pressure===null?final.balances[i]:0}));
  return {status:converged?(diagnostics.length?'requires-review':'converged'):'not-converged',converged,engineeringApproved:false,scope:'steady, isothermal, incompressible, prescribed demand, constant-pressure pump; no transients or pressure-dependent demand',sourceRevision:network.sourceRevision,inputHash:stableEngineeringHash(network),iterations,units:{pressure:'Pa gauge',flow:'m³/s',velocity:'m/s',density:'kg/m³'},residuals:{continuityM3s:continuityResidual,energyPa:energyResidual,flowTolerance,pressureTolerance},nodes:resultNodes,edges:rows,diagnostics};
}

/** Physical endpoints only: geometric crossings are not automatically treated as fittings. */
export function buildMepNetworkFromElements(project,{systemId=null,objectIds=null,tolerance=.001,fluid}={}){
  engineeringNumber(tolerance,'端口捕捉容差 m',1e-8,.1);const nodes=[],edges=[],diagnostics=[];
  const levels=new Map((project.levels??[]).map(l=>[l.id,l])),buildings=new Map((project.buildings??[]).map(b=>[b.id,b]));
  const selected=(project.bim?.elements??[]).filter(e=>['pipe','duct'].includes(e.category)&&(!systemId||e.systemId===systemId)&&(!objectIds||objectIds.includes(e.id)));
  const nodeAt=(point,objectId)=>{let node=nodes.find(n=>Math.hypot(...point.map((x,i)=>x-n.position[i]))<=tolerance);if(!node){node={id:'PORT-N'+String(nodes.length+1).padStart(4,'0'),name:'连接节点 '+(nodes.length+1),position:point,pressure:null,demand:0,sourceObjectIds:[],kind:'junction'};nodes.push(node);}if(!node.sourceObjectIds.includes(objectId))node.sourceObjectIds.push(objectId);return node.id;};
  for(const e of selected){if(e.geometry?.kind!=='segment'){diagnostics.push({objectId:e.id,reason:'仅可从有明确轴线的直管段提取端口。'});continue;}
    const g=e.geometry,l=levels.get(e.levelId),b=buildings.get(l?.buildingId);if(!l||!b)throw new RangeError('管段楼层或建筑不存在');const origin=[b.x,b.y,l.elevation],start=g.start.map((x,i)=>x+origin[i]),end=g.end.map((x,i)=>x+origin[i]),wall=g.wallThickness??0;
    const from=nodeAt(start,e.id),to=nodeAt(end,e.id);if(from===to)throw new RangeError('端口捕捉容差吞并了管段长度 '+e.id);
    const shape=g.section==='circle'?'circle':'rectangle';edges.push({id:'EDGE-'+e.id,name:e.name,objectId:e.id,systemId:e.systemId??null,from,to,length:Math.hypot(...end.map((x,i)=>x-start[i])),shape,diameter:shape==='circle'?g.diameter-2*wall:null,width:shape==='rectangle'?g.width-2*wall:null,height:shape==='rectangle'?g.height-2*wall:null,roughness:.000045,minorLoss:0,frictionFactor:null,model:'darcy-weisbach',resistance:null,pumpPressure:0,enabled:true});
  }
  const ports=[],fittings=[];
  for(const node of nodes){const incident=edges.filter(e=>e.from===node.id||e.to===node.id);node.kind=incident.length===1?'terminal':incident.length===3?'tee':incident.length===4?'cross':'junction';
    if(incident.length===2){const directions=incident.map(e=>{const other=nodes.find(n=>n.id===(e.from===node.id?e.to:e.from)),v=other.position.map((x,i)=>x-node.position[i]),length=Math.hypot(...v);return v.map(x=>x/length);});const dot=directions[0].reduce((s,x,i)=>s+x*directions[1][i],0);node.kind=Math.abs(dot+1)<1e-6?'junction':'elbow';const areas=incident.map(e=>mepSection(e).area);if(Math.abs(areas[0]-areas[1])>1e-8)node.kind='reducer';}
    if(incident.length>1)fittings.push({nodeId:node.id,kind:node.kind,edgeIds:incident.map(e=>e.id),lossCoefficientsAssigned:false});
    for(const e of incident)ports.push({id:e.id+(e.from===node.id?':start':':end'),nodeId:node.id,edgeId:e.id,objectId:e.objectId,position:node.position});
  }
  const network=normalizeMepNetwork({nodes,edges,fluid:fluid??{name:'水 · 20 °C 假设',density:998.2,dynamicViscosity:.001002,gravity:9.80665},sourceRevision:project.revision,sourceGeometryHash:engineeringGeometryFingerprint(project,edges.map(e=>e.objectId)),assumptions:['从 BIM 直管段轴线和内截面提取；节点仅按端点容差合并。','流体、粗糙度、边界压力、需求流量和局部损失系数须由设计者确认。']},project);
  network.sourceAnalysisHash=engineeringAnalyticalGeometryFingerprint(network,'mep');
  return {network,ports,fittings,diagnostics,limitations:['仅合并同位置的端点；穿越管线和管中支路需要显式分段连接。','识别的连接节点尚需指定真实管件及局部损失系数。','压力边界和取用流量须由设计者设置。']};
}
