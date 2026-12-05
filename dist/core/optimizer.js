import {normalizeModel,evaluate} from './physics.js';
import {clamp} from './geometry.js';

const rounded=x=>Math.round(x*10000)/10000;
const unique=values=>[...new Set(values.map(rounded))];
const key=(m,f)=>[m.wwr[f],m.overhang[f],m.fin[f]].join('|');
function changes(base,m,f) {
  const labels={wwr:'窗墙比',overhang:'上遮阳外挑',fin:'侧翼外挑'};
  return Object.keys(labels).filter(k=>Math.abs(base[k][f]-m[k][f])>1e-9).map(k=>({
    field:k,facade:f,label:labels[k],from:base[k][f],to:m[k][f],unit:k==='wwr'?'比例':'m'
  }));
}
function movement(base,m,f) {
  return Math.abs(base.wwr[f]-m.wwr[f])/.55+
    Math.abs(base.overhang[f]-m.overhang[f])/3+Math.abs(base.fin[f]-m.fin[f])/3;
}
function violation(e,m) {
  return Math.max(0,m.minDaylight-e.selected.daylight.mean)/Math.max(m.minDaylight,.1)+
    Math.max(0,Math.max(...Object.values(m.overhang),...Object.values(m.fin))-m.maxProjection);
}

/** Enumerate a declared, finite parameter grid. This is a reproducible search, not a language-model service. */
export function generateCandidates(input) {
  const base=normalizeModel(input),f=base.targetFacade,baseline=evaluate(base);
  const wwrs=base.locks.wwr?[base.wwr[f]]:unique([base.wwr[f],
    clamp(base.wwr[f]-.08,.1,.65),clamp(base.wwr[f]+.08,.1,.65),.25,.35,.5,.65]);
  const depths=(field,values)=>base.locks[field]?[base[field][f]]:
    unique([base[field][f],...values,base.maxProjection].filter(x=>x<=base.maxProjection+1e-9));
  const overs=depths('overhang',[0,.4,.8,1.2,1.6]);
  const fins=depths('fin',[0,.4,.8,1.2]);
  const baseSolar=baseline.selected.solar.transmittedKWhM2Facade;
  const baseDaylight=baseline.selected.daylight.mean;
  const candidates=[];
  for(const wwr of wwrs) for(const overhang of overs) for(const fin of fins) {
    const model=normalizeModel({...base,wwr:{...base.wwr,[f]:wwr},
      overhang:{...base.overhang,[f]:overhang},fin:{...base.fin,[f]:fin}});
    if(key(model,f)===key(base,f)) continue;
    const evaluation=evaluate(model,{onlyFacade:f,daylightResolution:16});
    const move=movement(base,model,f);
    const solar=evaluation.selected.solar.transmittedKWhM2Facade;
    const daylight=evaluation.selected.daylight.mean;
    const score=.65*solar/Math.max(baseSolar,.005)+.25*move-
      .1*Math.min(2,daylight/Math.max(baseDaylight,.1));
    candidates.push({model,evaluation,move,score,solar,violation:violation(evaluation,model)});
  }
  if(!candidates.length) return {baseline,candidates:[],evaluatedCount:1,
    message:'所有可搜索参数均已锁定，或搜索范围内不存在不同方案。',
    search:{method:'有限参数枚举',targetFacade:f,scope:'仅目标立面的窗墙比、上遮阳和侧翼；体量与旋转保持原值'}};

  const feasibleFirst=(a,b)=>Number(b.evaluation.constraints.feasible)-Number(a.evaluation.constraints.feasible)||a.violation-b.violation;
  const minOrder=[...candidates].sort((a,b)=>feasibleFirst(a,b)||
    Number(b.solar<baseSolar*.98)-Number(a.solar<baseSolar*.98)||a.move-b.move||a.solar-b.solar);
  const balancedOrder=[...candidates].sort((a,b)=>feasibleFirst(a,b)||a.score-b.score);
  const solarOrder=[...candidates].sort((a,b)=>feasibleFirst(a,b)||a.solar-b.solar||a.move-b.move);
  // Shortlists are recomputed with the same settings as the baseline before final ranking.
  const shortlist=new Map();
  for(const order of [minOrder,balancedOrder,solarOrder]) for(const c of order.slice(0,12)) shortlist.set(key(c.model,f),c);
  let refinedCount=0;
  for(const c of shortlist.values()) {
    c.evaluation=evaluate(c.model); refinedCount++;
    c.violation=violation(c.evaluation,c.model);
    c.solar=c.evaluation.selected.solar.transmittedKWhM2Facade;
    c.score=.65*c.solar/Math.max(baseSolar,.005)+.25*c.move-
      .1*Math.min(2,c.evaluation.selected.daylight.mean/Math.max(baseDaylight,.1));
  }
  const refined=[...shortlist.values()],chosen=[],used=new Set();
  const choose=(list,label,id)=>{
    const c=list.find(c=>!used.has(key(c.model,f)));
    if(!c) return;
    used.add(key(c.model,f));
    const lockChecks=[];
    for(const field of ['wwr','overhang','fin']) if(base.locks[field]) lockChecks.push({
      id:`lock-${field}`,label:`保留已锁定${{wwr:'窗墙比',overhang:'上遮阳',fin:'侧翼'}[field]}`,
      passed:c.model[field][f]===base[field][f],value:c.model[field][f],limit:base[field][f]});
    if(base.locks.area) lockChecks.push({id:'lock-area',label:'保留建筑面积',passed:c.evaluation.geometry.area===baseline.geometry.area,
      value:c.evaluation.geometry.area,limit:baseline.geometry.area});
    if(base.locks.rotation) lockChecks.push({id:'lock-rotation',label:'保留建筑旋转',passed:c.model.rotation===base.rotation,
      value:c.model.rotation,limit:base.rotation});
    c.evaluation.constraints.items.push(...lockChecks);
    c.evaluation.constraints.feasible=c.evaluation.constraints.items.every(i=>i.passed);
    const feasible=c.evaluation.constraints.feasible;
    const reduction=baseSolar>1e-9?(baseSolar-c.solar)/baseSolar:null;
    const explanation=feasible
      ?'满足本次设置的直达天空光下限、外挑限制及锁定条件。请结合设计要求复核。'
      :'未满足全部筛选条件；仅供诊断取舍，不能作为通过方案采用。';
    chosen.push({id,label,model:c.model,evaluation:c.evaluation,feasible,
      changes:changes(base,c.model,f),changeMagnitude:c.move,reduction,explanation,
      delta:{solar:c.solar-baseSolar,daylight:c.evaluation.selected.daylight.mean-baseDaylight,
        area:c.evaluation.geometry.area-baseline.geometry.area}});
  };
  choose([...refined].sort((a,b)=>feasibleFirst(a,b)||
    Number(b.solar<baseSolar*.98)-Number(a.solar<baseSolar*.98)||a.move-b.move||a.solar-b.solar),'少量调整','minimal');
  choose([...refined].sort((a,b)=>feasibleFirst(a,b)||a.score-b.score),'综合权衡','balanced');
  choose([...refined].sort((a,b)=>feasibleFirst(a,b)||a.solar-b.solar||a.move-b.move),'直射控制优先','solar');
  return {baseline,candidates:chosen,evaluatedCount:1+candidates.length+refinedCount,
    message:chosen.some(c=>c.feasible)?'候选已按相同计算设置完成复算。':'搜索范围内未找到满足全部条件的候选；请检查约束与允许修改的参数。',
    search:{method:'有限参数枚举；遮挡边界精确投影；粗筛5阶、候选复算8阶高斯积分',targetFacade:f,
      grid:{wwr:wwrs,overhang:overs,fin:fins},refinedCount,
      scope:'仅目标立面的窗墙比、上遮阳和侧翼；体量与旋转保持原值',
      objective:'设计日直射得热指标 / 固定立面面积；兼顾改动量与直达天空光',
      optimality:'有限离散网格与候选短名单；不保证连续设计空间全局最优'}};
}
