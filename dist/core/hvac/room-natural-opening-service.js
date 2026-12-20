/** WP-012. Sourced operable windows and one design-condition natural ventilation screening. */
export function assessNaturalOpeningService(context,request) {
 const {windows,inventoryComplete,geometryConfirmed,conditionId,period,indoorC,outdoorC,minimumOutdoorM3S}=context;
 const num=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
 const sourced=x=>x?.confirmed===true&&typeof x.source==='string'&&x.source.trim().length>0&&x.source.length<=500&&!/[\x00-\x1f\x7f]/.test(x.source);
 const same=x=>conditionId!=null&&period!=null&&x?.conditionId===conditionId&&x?.period===period;
 const near=(a,b)=>num(a,0,1e5)&&num(b,0,1e5)&&Math.abs(a-b)<=1e-8;
 const fields=(x,keys,name)=>{if(x==null)return {};if(typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))throw new TypeError('invalid '+name+' fields');return x;};
 const r=fields(request,['confirmed','source','strategy','conditionId','period','windows','flow'],'ventilation');
 const issues=[];
 const issue=(objectId,field,code,owner='HVAC')=>issues.push({objectId,field,code,owner});
 const strategy=sourced(r)&&same(r)&&['natural','mixed','mechanical'].includes(r.strategy)?r.strategy:null;
 if(strategy===null)issue(null,'ventilation.strategy','missing-or-unconfirmed');
 if(!Array.isArray(windows)||new Set(windows.map(w=>w.openingId)).size!==windows.length)throw new TypeError('invalid hosted window inventory');
 const current=new Map(windows.map(w=>[w.openingId,w]));
 const records=r.windows??[];
 if(!Array.isArray(records)||records.length>300)throw new RangeError('ventilation window evidence limit');
 const indexed=new Map();
 for(const entry of records){
  fields(entry,['openingId','geometry','operation'],'window evidence');
  if(!current.has(entry.openingId)||indexed.has(entry.openingId))throw new RangeError('foreign or duplicate ventilation opening');
  indexed.set(entry.openingId,entry);
 }
 const apertures=windows.map(w=>{
  const e=indexed.get(w.openingId),g=fields(e?.geometry,['confirmed','source','widthM','heightM','operableSashCount','clearAreaM2'],'sash geometry');
  const o=fields(e?.operation,['confirmed','source','conditionId','period','openingFraction'],'sash operation');
  let count=null,clear=null,fraction=null,effective=null;
  if(!geometryConfirmed||!num(w.widthM,Number.MIN_VALUE,1e4)||!num(w.heightM,Number.MIN_VALUE,1e4))issue(w.openingId,'ventilation.geometry','missing-current-opening-dimensions','architecture');
  else if(!sourced(g))issue(w.openingId,'ventilation.geometry','unconfirmed-operable-sash','architecture');
  else if(!near(g.widthM,w.widthM)||!near(g.heightM,w.heightM))issue(w.openingId,'ventilation.geometry','stale-opening-dimensions','architecture');
  else if(!Number.isInteger(g.operableSashCount)||!num(g.operableSashCount,0,1000))issue(w.openingId,'ventilation.operableSashCount','missing-or-invalid','architecture');
  else {
   count=g.operableSashCount;
   if(num(g.clearAreaM2,0,w.widthM*w.heightM)&&(count!==0||g.clearAreaM2===0))clear=g.clearAreaM2;
   else issue(w.openingId,'ventilation.clearAreaM2','missing-or-invalid','architecture');
  }
  if(count===0&&clear===0)effective=0;
  else if(sourced(o)&&same(o)&&num(o.openingFraction,0,1)){fraction=o.openingFraction;if(clear!==null)effective=clear*fraction;}
  else issue(w.openingId,'ventilation.operation','missing-or-unconfirmed-opening-fraction','operator');
  return {openingId:w.openingId,widthM:w.widthM??null,heightM:w.heightM??null,operableSashCount:count,clearAreaM2:clear,openingFraction:fraction,effectiveOpeningAreaM2:effective,geometrySource:count===null?null:g.source,operationSource:fraction===null?null:o.source};
 });
 const complete=inventoryComplete===true&&geometryConfirmed===true;
 if(!complete)issue(null,'ventilation.inventory','unconfirmed-exterior-window-inventory','architecture');
 const total=k=>complete&&apertures.every(a=>a[k]!==null)?apertures.reduce((s,a)=>s+a[k],0):null;
 const effectiveOpeningAreaM2=total('effectiveOpeningAreaM2'),operableSashCount=total('operableSashCount'),clearAreaM2=total('clearAreaM2');
 let windFlowM3S=null,stackFlowM3S=null,naturalFlowM3S=null;
 const f=fields(r.flow,['confirmed','source','conditionId','period','basis','windSpeedMS','windEffectiveness','dischargeCoefficient','neutralHeightM'],'natural flow');
 if(strategy==='natural'||strategy==='mixed'){
  if(effectiveOpeningAreaM2===0)windFlowM3S=stackFlowM3S=naturalFlowM3S=0;
  else if(effectiveOpeningAreaM2!==null){
   if(sourced(f)&&same(f)&&f.basis==='single-zone-wind-stack-screening'&&num(f.windSpeedMS,0,100)&&num(f.windEffectiveness,0,1)&&num(f.dischargeCoefficient,0,1)&&num(f.neutralHeightM,0,1000)&&num(indoorC,-80,80)&&num(outdoorC,-80,80)){
    windFlowM3S=f.windEffectiveness*effectiveOpeningAreaM2*f.windSpeedMS;
    stackFlowM3S=f.dischargeCoefficient*effectiveOpeningAreaM2*Math.sqrt(2*9.80665*f.neutralHeightM*Math.abs(indoorC-outdoorC)/(indoorC+273.15));
    naturalFlowM3S=Math.hypot(windFlowM3S,stackFlowM3S);
   }else issue(null,'ventilation.flow','missing-or-unconfirmed-wind-stack-boundary');
  }
 }
 const knownMinimum=num(minimumOutdoorM3S,0,1e6)?minimumOutdoorM3S:null;
 if(strategy==='natural'&&naturalFlowM3S!==null&&knownMinimum!==null&&naturalFlowM3S<knownMinimum)issue(null,'ventilation.flow','window-screening-shortfall');
 return {strategy,strategySource:strategy===null?null:r.source,conditionId:conditionId??null,period:period??null,apertures,operableSashCount,clearAreaM2,effectiveOpeningAreaM2,knownEffectiveOpeningAreaM2:apertures.some(a=>a.effectiveOpeningAreaM2!==null)?apertures.reduce((s,a)=>s+(a.effectiveOpeningAreaM2??0),0):null,windFlowM3S,stackFlowM3S,naturalFlowM3S,minimumOutdoorM3S:knownMinimum,screeningShortfallM3S:naturalFlowM3S===null||knownMinimum===null?null:Math.max(0,knownMinimum-naturalFlowM3S),flowSource:naturalFlowM3S===null||effectiveOpeningAreaM2===0?null:f.source,issues,ventilationVerified:false,engineeringApproved:false,limitations:['Clear usable operable area is a source quantity, not nominal aperture area. Opening fraction describes the current use condition.','Single-zone wind/stack screening only; no pressure network, cross-ventilation, air quality, regulation or installed performance proof. No credit against mechanical outdoor air or thermal load without a separate verified system strategy.']};
}
