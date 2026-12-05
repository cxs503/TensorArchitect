import {normalizeScene,sceneKey} from './facade-scene.js';
import {evaluateScene,FACADE_QUALITY} from './facade-solver.js';

const FIELDS=['overhang','leftFin','rightFin'];
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
const shadeKey=s=>JSON.stringify([...s.windows].sort(byId).map(w=>[w.id,...FIELDS.map(k=>w[k])]));
function differences(before,after){
  const old=new Map(before.windows.map(w=>[w.id,w])),changes=[];
  for(const w of after.windows)for(const field of FIELDS)if(w[field]!==old.get(w.id)[field])changes.push({windowId:w.id,field,from:old.get(w.id)[field],to:w[field]});
  return changes;
}
function measure(scene,result,base){
  const changes=differences(base,scene),movement=changes.reduce((s,c)=>s+Math.abs(c.to-c.from),0);
  const violation=result.constraints.items.reduce((s,c)=>s+(c.id==='sky-view'?Math.max(0,c.limit-c.value):Math.max(0,c.value-c.limit)),0);
  return {scene,result,changes,movement,violation};
}
const rankers={
  movement:(a,b)=>a.movement-b.movement||a.result.summary.incidentKWh-b.result.summary.incidentKWh,
  incident:(a,b)=>a.result.summary.incidentKWh-b.result.summary.incidentKWh||a.movement-b.movement,
  sky:(a,b)=>b.result.summary.meanSkyView-a.result.summary.meanSkyView||a.movement-b.movement
};

/** Bounded, explicit catalogue families; all scores are recomputed on the complete scene. */
export function searchScene(input,{windowIds,quality='standard'}={}){
  if(!Object.hasOwn(FACADE_QUALITY,quality))throw new RangeError('搜索质量必须为 draft、standard 或 fine');
  const scene=normalizeScene(input),baseline=evaluateScene(scene,{quality});let evaluatedCount=1;
  if(windowIds!==undefined&&(!Array.isArray(windowIds)||windowIds.some(id=>typeof id!=='string')))throw new TypeError('参与搜索的窗 ID 必须为字符串数组');
  const allIds=new Set(scene.windows.map(w=>w.id));
  for(const id of windowIds??[])if(!allIds.has(id))throw new RangeError(`搜索目标窗 ${id} 不存在`);
  const requested=new Set(windowIds??[...allIds]),selected=scene.windows.filter(w=>requested.has(w.id)&&!w.locked),selectedIds=new Set(selected.map(w=>w.id));
  const common={baseline,candidates:[],evaluatedCount,message:'',search:{quality,selectedWindowIds:[...selectedIds],lockedExcluded:scene.windows.filter(w=>requested.has(w.id)&&w.locked).map(w=>w.id),
    method:'尺寸目录内的五类统一遮阳组合，加至多八扇高暴露窗的单窗邻近尺寸；草稿筛选后完整场景复算',
    optimality:'有限候选族与有限复核名单；未穷举各窗所有组合，不保证全局最优',
    criteria:'最少改动按外挑变化绝对值之和；直射最少按总窗面入射 kWh；天空保留最多按窗面积加权天空可见率。三项不作隐含加权。',
    constraintScope:'所有窗，包括锁定窗和未选窗，均须满足天空可见率下限与最大外挑。阈值为用户筛选条件，并非规范。'}};
  if(!selected.length)return {...common,message:requested.size?'所选窗均已锁定，未修改任何窗。':'没有选中可调整的窗。'};
  const values=scene.constraints.catalogue.filter(v=>v<=scene.constraints.maxProjection+1e-9),baseKey=shadeKey(scene),proposals=new Map();
  const propose=edit=>{
    const candidate=normalizeScene(scene);for(const w of candidate.windows)if(selectedIds.has(w.id))edit(w);
    const key=shadeKey(candidate);if(key!==baseKey&&!proposals.has(key))proposals.set(key,candidate);
  };
  for(const value of values){
    propose(w=>{w.overhang=value;});
    propose(w=>{w.leftFin=value;});
    propose(w=>{w.rightFin=value;});
    propose(w=>{w.leftFin=value;w.rightFin=value;});
    propose(w=>{w.overhang=value;w.leftFin=value;w.rightFin=value;});
  }
  // Position-dependent local alternatives; uniform families above still cover every selected window.
  const ranked=[...selected].sort((a,b)=>{
    const aa=baseline.windows.find(w=>w.id===a.id),bb=baseline.windows.find(w=>w.id===b.id);
    return bb.incidentKWhM2*bb.area-aa.incidentKWhM2*aa.area||byId(a,b);
  }).slice(0,8);
  for(const target of ranked)for(const field of FIELDS){
    const smaller=values.filter(v=>v<target[field]-1e-9).at(-1),larger=values.find(v=>v>target[field]+1e-9);
    for(const value of [smaller,larger])if(value!==undefined)propose(w=>{if(w.id===target.id)w[field]=value;});
  }
  if(!proposals.size)return {...common,message:'目录中没有可改变所选窗的不同尺寸；未生成重复方案。'};
  const screened=[];
  for(const candidate of proposals.values()){
    const result=evaluateScene(candidate,{quality:'draft'});evaluatedCount++;
    screened.push(measure(candidate,result,scene));
  }
  const shortlist=new Map();
  for(const rank of Object.values(rankers)){
    const ordered=[...screened].sort((a,b)=>Number(b.result.constraints.feasible)-Number(a.result.constraints.feasible)||rank(a,b));
    for(const entry of ordered.slice(0,6))shortlist.set(shadeKey(entry.scene),entry);
  }
  // Near-feasible options may cross a sampled boundary at higher resolution.
  for(const entry of [...screened].sort((a,b)=>a.violation-b.violation||rankers.incident(a,b)).slice(0,4))shortlist.set(shadeKey(entry.scene),entry);
  const refined=[];
  for(const entry of shortlist.values()){
    const result=quality==='draft'?entry.result:evaluateScene(entry.scene,{quality});if(quality!=='draft')evaluatedCount++;
    refined.push(measure(entry.scene,result,scene));
  }
  const feasible=refined.filter(e=>e.result.constraints.feasible),pool=feasible.length?feasible:refined,emitted=new Map(),candidates=[];
  const specs=[['movement','最少改动'],['incident','直射入射最少'],['sky','天空保留最多']];
  for(const [criterion,label] of specs){
    const entry=[...pool].sort(rankers[criterion])[0];if(!entry)continue;
    const key=shadeKey(entry.scene),duplicate=emitted.get(key);
    // A runner-up must never inherit an extremum label merely to fill three cards.
    if(duplicate){duplicate.criteria.push(criterion);duplicate.label+=` / ${label}`;continue;}
    const result=entry.result,deltaIncident=result.summary.incidentKWh-baseline.summary.incidentKWh;
    const candidate={id:`shade-${criterion}`,label,scene:entry.scene,result,changes:entry.changes,feasible:result.constraints.feasible,
      criterion,criteria:[criterion],changeMagnitude:entry.movement,
      delta:{incidentKWh:deltaIncident,heatGainKWh:result.summary.heatGainKWh-baseline.summary.heatGainKWh,skyView:result.summary.meanSkyView-baseline.summary.meanSkyView}};
    emitted.set(key,candidate);candidates.push(candidate);
  }
  for(const c of candidates)c.explanation=`${c.label}：在本次已复核${feasible.length?'且满足筛选约束':''}的候选中排序；累计外挑改动 ${c.changeMagnitude.toFixed(2)} m，窗面直射总入射${c.delta.incidentKWh<=0?'减少':'增加'} ${Math.abs(c.delta.incidentKWh).toFixed(3)} kWh。${c.feasible?'':'该方案未通过筛选条件，不能标记为合格。'}不保证全局最优。`;
  return {...common,candidates,evaluatedCount,
    message:feasible.length?`已复算 ${shortlist.size} 个不同方案，返回 ${candidates.length} 个满足本次筛选阈值的不同遮阳方案。`:'本次有限搜索未找到通过全部筛选阈值的方案；返回未通过的诊断方案，不代表可行域不存在。',
    search:{...common.search,catalogue:values,screenedCount:screened.length,refinedCount:shortlist.size,localVariationWindowIds:ranked.map(w=>w.id),baselineSceneKey:sceneKey(scene)}};
}
