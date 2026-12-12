// Piecewise-constant inflow and ideal controlled outlet; SI units, no hydraulic rating curve.
export function solveRainwaterDetention(input) {
  const number=(v,k,lo,hi)=>{if(!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(k);return v;};
  const source=(v,k)=>{if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(k);return v;};
  const exact=(v,keys,k)=>{if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(k);const d=Object.getOwnPropertyDescriptors(v);if(Reflect.ownKeys(d).length!==keys.length||keys.some(a=>!Object.hasOwn(d,a)||!Object.hasOwn(d[a],'value')))throw new TypeError(k);return Object.fromEntries(keys.map(a=>[a,d[a].value]));};
  const a=exact(input,['capacityM3','initialM3','outletLimitM3s','sources','intervals'],'input');
  const sources=exact(a.sources,['capacityM3','initialM3','outletLimitM3s'],'sources');
  for(const k of Object.keys(sources))source(sources[k],k+' source');
  const capacity=number(a.capacityM3,'capacityM3',1e-6,1e9);
  let storage=number(a.initialM3,'initialM3',0,capacity);
  const limit=number(a.outletLimitM3s,'outletLimitM3s',0,1e5);
  if(!Array.isArray(a.intervals)||!a.intervals.length||a.intervals.length>100000)throw new RangeError('intervals');
  let time=0,inTotal=0,outTotal=0,spillTotal=0,peak=storage,maxResidual=0,anySpill=false;
  const rows=[];
  for(let i=0;i<a.intervals.length;i++){
    const v=exact(a.intervals[i],['durationS','inflowM3s','source'],'interval');
    const dt=number(v.durationS,'durationS',1e-3,86400),q=number(v.inflowM3s,'inflowM3s',0,1e5);
    source(v.source,'inflow source');
    const start=storage,inflow=q*dt,delta=(q-limit)*dt;
    let outflow,spill=0,spillDurationS=0;
    if(delta>=0){
      const room=capacity-start;
      spill=Math.max(0,delta-room);
      storage=delta>=room?capacity:start+delta;
      outflow=limit*dt;
      if(spill>0)spillDurationS=spill/(q-limit);
    }else{
      const draw=Math.min(start,-delta);
      storage=draw===start?0:start-draw;
      outflow=inflow+draw;
    }
    const residual=start+inflow-outflow-spill-storage;
    const normalized=Math.abs(residual)/Math.max(1,start,inflow,outflow,spill,storage);
    maxResidual=Math.max(maxResidual,normalized);
    anySpill||=spill>0;
    peak=Math.max(peak,storage);inTotal+=inflow;outTotal+=outflow;spillTotal+=spill;
    rows.push({startS:time,endS:time+dt,source:v.source,inflowM3s:q,startM3:start,endM3:storage,inflowM3:inflow,outflowM3:outflow,spillM3:spill,spillDurationS,peakSpillM3s:spill>0?q-limit:0,residualM3:residual});
    time+=dt;
  }
  const residual=a.initialM3+inTotal-outTotal-spillTotal-storage;
  const normalized=Math.abs(residual)/Math.max(1,a.initialM3,inTotal,outTotal,spillTotal,storage);
  const balanced=Math.max(normalized,maxResidual)<=1e-10;
  return {method:'ideal-controlled-outlet-piecewise-constant',sources,capacityM3:capacity,initialM3:a.initialM3,outletLimitM3s:limit,durationS:time,rows,peakStorageM3:peak,finalStorageM3:storage,totalInflowM3:inTotal,totalOutflowM3:outTotal,totalSpillM3:spillTotal,residualM3:residual,maxNormalizedResidual:Math.max(normalized,maxResidual),status:!balanced?'balance-failed':anySpill?'overflow':'no-overflow-in-supplied-series',engineeringApproved:false,regulatoryComplianceChecked:false,limitations:['Ideal outlet discharges at limit while water is available; when empty it passes at most current inflow. No head dependence, delayed response or tailwater.','Supplied series only; no rainfall-runoff generation, overflow route sizing, real storm adequacy or regulatory conclusion.']};
}
