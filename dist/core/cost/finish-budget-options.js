/** Compare explicit same-geometry, same-layer-thickness material options against a material-only cap. */
import {checkJSON,clone,plain,rows,id,text,finite,unique,hashJSON} from '../production-data.js';
import {measureHorizontalFinishMaterialTakeoff as takeoff} from './horizontal-finish-material-takeoff.js';

// Preserve every declared geometric input, including deductions and clear-height conditions.
// Only material identity, procurement allowance, layer source and quoted price can vary.
function geometry(options){
  return options.selections.map(s=>{
    const face=f=>({...f,layers:f.layers.map(l=>({id:l.id,thicknessM:l.thicknessM}))});
    return {...s,floor:face(s.floor),ceiling:face(s.ceiling)};
  }).sort((a,b)=>a.spaceId<b.spaceId?-1:a.spaceId>b.spaceId?1:0);
}
export async function compareFinishBudgetOptions(raw){
  checkJSON(raw);const q=clone(raw);
  plain(q,['project','expectedProjectSHA256','budget','referenceId','options'],'finish budget options');
  if(await hashJSON(q.project)!==q.expectedProjectSHA256)throw new RangeError('stale project digest');
  plain(q.budget,['cap','currency','source','region','date'],'material-only budget');
  const cap=finite(q.budget.cap,'material-only cap',0,1e16),source=text(q.budget.source,'budget source');
  const region=text(q.budget.region,'common quote region'),date=text(q.budget.date,'common quote date');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new RangeError('invalid common quote date');
  const strictId=(value,label)=>{const key=id(value,label);if(key!==value)throw new RangeError('noncanonical '+label);return key;};
  const referenceId=strictId(q.referenceId,'reference option');
  const opts=rows(q.options,'explicit material options',16);
  if(opts.length<2)throw new RangeError('at least two explicit options required');
  const ids=unique(opts.map(o=>strictId(o.id,'option ID')),'option ID');
  if(!ids.includes(referenceId))throw new RangeError('reference option not found');
  let geometrySHA256=null;const results=[];
  for(const option of opts){
    plain(option,['id','comparisonSource','options','expectedOptionsSHA256'],'material option');
    const comparisonSource=text(option.comparisonSource,'declared comparison basis');
    if(await hashJSON(option.options)!==option.expectedOptionsSHA256)throw new RangeError('stale finish options digest');
    if(option.options.expectedProjectSHA256!==q.expectedProjectSHA256||option.options.currency!==q.budget.currency)throw new RangeError('same project and budget currency required');
    const report=await takeoff(q.project,option.options);
    const hash=await hashJSON(geometry(option.options));
    if(geometrySHA256===null)geometrySHA256=hash;
    else if(hash!==geometrySHA256)throw new RangeError('selected geometry or ordered layer thickness changed');
    for(const l of report.lines)if(l.rate!==null&&(l.rate.region!==region||l.rate.date!==date))throw new RangeError('inconsistent common quote region or date');
    const total=report.selectedMaterialTotal,known=report.knownSubtotal;
    // A near-cap floating-point result is review-only, never rounded into a pass.
    const capReviewBand=Math.max(1e-8,Math.max(cap,known)*1e-12);
    const status=total!==null?(Math.abs(total-cap)<=capReviewBand?'cap-boundary-review':total<cap?'within-material-cap':'over-material-cap'):(known-cap>capReviewBand?'known-subtotal-exceeds-cap':'unpriced-review');
    results.push({id:option.id,comparisonSource,optionsSHA256:report.optionsSHA256,selectedMaterialTotal:total,knownSubtotal:known,unpriced:report.unpriced,lines:report.lines,unselectedBaseSpaces:report.unselectedBaseSpaces,status,capReviewBand,remainingMaterialCap:total===null?null:cap-total});
  }
  const baseline=results.find(r=>r.id===referenceId);
  for(const r of results)r.deltaFromReference=r.selectedMaterialTotal===null||baseline.selectedMaterialTotal===null?null:r.selectedMaterialTotal-baseline.selectedMaterialTotal;
  const priced=results.filter(r=>r.selectedMaterialTotal!==null).sort((a,b)=>a.selectedMaterialTotal-b.selectedMaterialTotal||(a.id<b.id?-1:a.id>b.id?1:0));
  const least=priced[0]?.selectedMaterialTotal??null;
  return {projectId:q.project.id,projectRevision:q.project.revision,projectSHA256:q.expectedProjectSHA256,inputsSHA256:await hashJSON(q),geometrySHA256,budget:{cap,currency:q.budget.currency,source,region,date},referenceId,options:results,fullyPricedOrder:priced.map(r=>r.id),leastFullyPricedIds:least===null?[]:priced.filter(r=>r.selectedMaterialTotal===least).map(r=>r.id),allOptionsPriced:priced.length===results.length,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Same selected horizontal finish geometry and ordered layer IDs/thicknesses only; common declared quote date/region/currency, no price-index normalization. Material-only raw numeric comparison (no display rounding); values within max(1e-8, 1e-12 times the larger of cap and known subtotal) are review-only, never within-cap passes. Unknown costs remain unknown; ranking excludes unpriced options. Declared comparison source is not verified functional equivalence, material qualification, design approval, labour, installation, tax or whole-project cost.'};
}
