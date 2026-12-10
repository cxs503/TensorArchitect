// Steady single-loop sensible heat balance; all flows and thermal inputs are supplied.
export function solveHotWaterRecirculation(input) {
  const num=(v,k,min,max)=>{if(!Number.isFinite(v)||v<min||v>max)throw new RangeError(k);return v;};
  const label=(v,k)=>{if(typeof v!=='string'||!v.trim())throw new TypeError(k);return v;};
  const list=(v,k)=>{if(!Array.isArray(v)||!v.length||v.length>300)throw new RangeError(k);return v;};
  const t=(v,k)=>num(v,k,0,100);
  label(input.source,'source');
  const cp=num(input.specificHeatJkgK,'specificHeatJkgK',1000,10000);
  const supply=t(input.supplyC,'supplyC'), cold=t(input.makeupC,'makeupC');
  if(cold>supply)throw new RangeError('makeup hotter than supply');
  const rec=num(input.returnKgS,'returnKgS',1e-6,1000);
  const capacity=num(input.heaterCapacityW,'heaterCapacityW',0,1e12);
  const minReturn=t(input.minReturnC,'minReturnC');
  const ids=new Set();
  function segment(s,delivery){
    const id=label(s.id,'segment id');if(ids.has(id))throw new RangeError('duplicate segment');ids.add(id);
    const base={id,source:label(s.source,'segment source'),uaWk:num(s.uaWk,'uaWk',0,1e8),ambientC:t(s.ambientC,'ambientC')};
    if(!delivery&&(Object.hasOwn(s,'drawKgS')||Object.hasOwn(s,'minDeliveryC')))throw new RangeError('return segment cannot draw');
    return delivery?{...base,drawKgS:num(s.drawKgS,'drawKgS',0,1000),minDeliveryC:t(s.minDeliveryC,'minDeliveryC')}:base;
  }
  const forward=list(input.supplySegments,'supplySegments').map(s=>segment(s,true));
  const back=list(input.returnSegments,'returnSegments').map(s=>segment(s,false));
  const demand=forward.reduce((sum,s)=>sum+s.drawKgS,0);
  // Suffix sums avoid subtracting a large draw from a very small return flow.
  const remaining=Array(forward.length+1).fill(rec);
  for(let i=forward.length-1;i>=0;i--)remaining[i]=remaining[i+1]+forward[i].drawKgS;
  let temp=supply,loss=0,drawHeat=0;const rows=[],checks=[];
  function pass(s,m){
    const inletC=temp, attenuation=-Math.expm1(-s.uaWk/(m*cp));
    const drop=(inletC-s.ambientC)*attenuation;
    temp=inletC-drop;const heatLossW=m*cp*drop;loss+=heatLossW;
    return {id:s.id,source:s.source,flowKgS:m,inletC,outletC:temp,heatLossW};
  }
  for(let i=0;i<forward.length;i++){
    const s=forward[i],row=pass(s,remaining[i]);drawHeat+=s.drawKgS*cp*(temp-cold);
    rows.push({...row,drawKgS:s.drawKgS,downstreamKgS:remaining[i+1]});
    if(s.drawKgS>0)checks.push({id:s.id,kind:'delivery-temperature',actual:temp,minimum:s.minDeliveryC,pass:temp>=s.minDeliveryC});
  }
  for(const s of back)rows.push(pass(s,rec));
  const returnC=temp,makeupKgS=demand;
  const heaterW=cp*(rec*(supply-returnC)+demand*(supply-cold));
  const massResidualKgS=remaining[0]-rec-demand;
  const energyResidualW=heaterW-loss-drawHeat;
  const massScale=Math.max(1,remaining[0]);
  const energyScale=Math.max(1,Math.abs(heaterW),Math.abs(loss),Math.abs(drawHeat),remaining[0]*cp*100);
  checks.push({kind:'return-temperature',actual:returnC,minimum:minReturn,pass:returnC>=minReturn},
    {kind:'heater-capacity',actual:heaterW,minimum:0,maximum:capacity,pass:heaterW>=0&&heaterW<=capacity},
    {kind:'mass-balance',actual:massResidualKgS,pass:Math.abs(massResidualKgS)<=1e-10*massScale},
    {kind:'energy-balance',actual:energyResidualW,pass:Math.abs(energyResidualW)<=1e-10*energyScale});
  return {source:input.source,rows,returnC,makeupKgS,supplyKgS:remaining[0],returnKgS:rec,
    mixedHeaterInletC:(rec*returnC+demand*cold)/remaining[0],heaterW,distributionHeatLossW:loss,drawHeatW:drawHeat,massResidualKgS,energyResidualW,checks,
    status:checks.every(c=>c.pass)?'calculated':'requires-correction',engineeringApproved:false,regulatoryComplianceChecked:false};
}
