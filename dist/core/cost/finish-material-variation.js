/** Same-scope horizontal finish material variation; no labour, tax or whole-project approval. */
import {checkJSON,plain,hashJSON,clone} from '../production-data.js';
import {measureHorizontalFinishMaterialTakeoff as measure} from './horizontal-finish-material-takeoff.js';
const key=(...v)=>JSON.stringify(v);
const sum=(rows,field)=>rows.reduce((s,r)=>s+r[field],0);
const scope=r=>r.assemblies.map(a=>key(a.buildingId,a.levelId,a.spaceId,a.surface)).sort();
const lineKey=l=>key(l.buildingId,l.levelId,l.spaceId,l.surface,l.id);
async function snapshot(raw){
  plain(raw,['project','options','expectedOptionsSHA256'],'variation snapshot');
  if(await hashJSON(raw.options)!==raw.expectedOptionsSHA256)throw new RangeError('stale finish options digest');
  return measure(raw.project,raw.options);
}
function compareLine(a,b){
  const l=b??a,kind=!a?'added':!b?'removed':a.materialId!==b.materialId?'replaced':'retained';
  const complete=(!a||a.amount!==null)&&(!b||b.amount!==null);
  const delta=complete?(b?.amount??0)-(a?.amount??0):null;
  const quantityEffect=complete&&kind==='retained'?(b.procurementVolumeM3-a.procurementVolumeM3)*a.rate.valuePerM3:null;
  const rateEffect=complete&&kind==='retained'?b.procurementVolumeM3*(b.rate.valuePerM3-a.rate.valuePerM3):null;
  const scopeChangeEffect=complete&&kind!=='retained'?delta:null;
  const residual=complete?delta-(quantityEffect??0)-(rateEffect??0)-(scopeChangeEffect??0):null;
  if(residual!==null&&Math.abs(residual)>Math.max(1e-8,Math.abs(a?.amount??0)*1e-12,Math.abs(b?.amount??0)*1e-12))throw new RangeError('variation cost decomposition does not close');
  return {buildingId:l.buildingId,levelId:l.levelId,spaceId:l.spaceId,surface:l.surface,layerId:l.id,kind,before:a??null,after:b??null,delta,quantityEffect,rateEffect,scopeChangeEffect,residual};
}
export async function measureFinishMaterialVariation(raw){
  checkJSON(raw);const request=clone(raw);plain(request,['before','after'],'finish variation');
  const before=await snapshot(request.before),after=await snapshot(request.after);
  if(before.projectId!==after.projectId||before.currency!==after.currency)throw new RangeError('same project and currency required');
  if(after.projectRevision<before.projectRevision||after.projectRevision===before.projectRevision&&after.projectSHA256!==before.projectSHA256)throw new RangeError('model change requires a later revision');
  if(JSON.stringify(scope(before))!==JSON.stringify(scope(after)))throw new RangeError('selected building/level/space/surface scope changed');
  const old=new Map(before.lines.map(l=>[lineKey(l),l])),next=new Map(after.lines.map(l=>[lineKey(l),l]));
  const lines=[...new Set([...old.keys(),...next.keys()])].sort().map(k=>compareLine(old.get(k),next.get(k)));
  const unknown=lines.filter(l=>l.delta===null).map(l=>({buildingId:l.buildingId,levelId:l.levelId,spaceId:l.spaceId,surface:l.surface,layerId:l.layerId,beforeUnpriced:l.before?.amount===null,afterUnpriced:l.after?.amount===null}));
  const priced=lines.filter(l=>l.delta!==null),materials=new Map();
  for(const [side,report] of [['before',before],['after',after]])for(const l of report.lines){
    const m=materials.get(l.materialId)??{materialId:l.materialId,unit:'m3',beforeInstalled:0,afterInstalled:0,beforeProcurement:0,afterProcurement:0};
    m[side+'Installed']+=l.installedVolumeM3;m[side+'Procurement']+=l.procurementVolumeM3;materials.set(l.materialId,m);
  }
  const materialQuantities=[...materials.values()].sort((a,b)=>a.materialId<b.materialId?-1:a.materialId>b.materialId?1:0).map(m=>({...m,installedDeltaM3:m.afterInstalled-m.beforeInstalled,procurementDeltaM3:m.afterProcurement-m.beforeProcurement}));
  const comparablePricedDelta=sum(priced,'delta'),quantityEffect=priced.reduce((s,l)=>s+(l.quantityEffect??0),0),rateEffect=priced.reduce((s,l)=>s+(l.rateEffect??0),0),scopeChangeEffect=priced.reduce((s,l)=>s+(l.scopeChangeEffect??0),0);
  const completeDelta=unknown.length?null:after.selectedMaterialTotal-before.selectedMaterialTotal;
  const residual=comparablePricedDelta-quantityEffect-rateEffect-scopeChangeEffect;
  const tolerance=Math.max(1e-8,before.knownSubtotal*1e-12,after.knownSubtotal*1e-12);
  if(Math.abs(residual)>tolerance||completeDelta!==null&&Math.abs(completeDelta-comparablePricedDelta)>tolerance)throw new RangeError('aggregate variation cost does not close');
  const binding=r=>({projectRevision:r.projectRevision,projectSHA256:r.projectSHA256,optionsSHA256:r.optionsSHA256,selectedMaterialTotal:r.selectedMaterialTotal,knownSubtotal:r.knownSubtotal,unselectedBaseSpaces:r.unselectedBaseSpaces});
  return {projectId:before.projectId,currency:before.currency,before:binding(before),after:binding(after),inputsSHA256:await hashJSON(request),lines,materialQuantities,unknown,comparablePricedDelta,completeDelta,pricedEffects:{quantityEffect,rateEffect,scopeChangeEffect,residual},wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Same selected building/level/space/surface horizontal material layers. Retained material: old rate times quantity change, new quantity times rate change. Added/removed/replaced layers: separate cost effect, no comparable unit rate assumed. Unpriced line changes excluded from priced effects; complete delta is null if any required rate is missing. No labour, installation, price-index normalization, tax or whole-project budget.'};
}
