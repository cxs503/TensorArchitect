/** Single fixed-speed fan, discrete hourly on/off dispatch. Feasibility is an
 * explicit external per-terminal service assessment, not inferred from power.
 * Transition energy is additional to steady power; no within-hour dynamics. */
function record(x, keys) {
  if (!x || ![Object.prototype,null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');})) throw new TypeError('invalid record');
}
function num(x,min,max){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw new RangeError('outside supported domain');return x;}
function integer(x,min,max){num(x,min,max);if(!Number.isInteger(x))throw new TypeError('integer required');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');return x;}
function state(x){if(x!=='on'&&x!=='off')throw new TypeError('invalid state');return x==='on'?1:0;}
function status(x){if(!['met','unmet','unknown'].includes(x))throw new TypeError('invalid service status');return x;}
export function optimizeFanMinimumRunDispatch(raw){
  record(raw,['basis','fanId','onPowerW','offPowerW','startupKWh','shutdownKWh','minOnHours','minOffHours','parameterSource','initial','hours']);
  if(raw.basis!=='single-fixed-speed-hourly-on-off')throw new TypeError('unsupported basis');
  const fanId=source(raw.fanId),parameterSource=source(raw.parameterSource);
  const power=[num(raw.offPowerW,0,1e9),num(raw.onPowerW,0,1e9)];
  const transition=[num(raw.shutdownKWh,0,1e6),num(raw.startupKWh,0,1e6)];
  const min=[integer(raw.minOffHours,1,168),integer(raw.minOnHours,1,168)];
  record(raw.initial,['state','remainingLockedHours','source']);
  const initialMode=state(raw.initial.state),initialLock=integer(raw.initial.remainingLockedHours,0,min[initialMode]-1),initialSource=source(raw.initial.source);
  const a=raw.hours;if(!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||a.length<1||a.length>8784||Reflect.ownKeys(a).length!==a.length+1)throw new TypeError('dense hours required');
  const hours=Array.from({length:a.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(a,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid hour');const h=d.value;record(h,['hourIndex','offService','onService','source']);if(h.hourIndex!==i)throw new TypeError('noncontiguous hours');return {hourIndex:i,service:[status(h.offService),status(h.onService)],source:source(h.source)};});
  const unknownCandidateHours=hours.filter(h=>h.service.includes('unknown')).length;
  // State after an hour: mode and number of following hours still locked.
  const states=min.flatMap((n,m)=>Array.from({length:n},(_,remaining)=>({m,remaining})));
  const index=(m,r)=>(m?min[0]:0)+r, count=states.length;
  let costs=new Float64Array(count).fill(Infinity);costs[index(initialMode,initialLock)]=0;
  const parents=new Int16Array(hours.length*count).fill(-1);
  for(const h of hours){
    const next=new Float64Array(count).fill(Infinity);
    for(let j=0;j<count;j++){
      if(!Number.isFinite(costs[j]))continue;
      const {m,remaining}=states[j];
      for(let k=0;k<2;k++){
        if((remaining>0&&k!==m)||h.service[k]!=='met')continue;
        const target=index(k,k===m?Math.max(0,remaining-1):min[k]-1);
        const cost=costs[j]+power[k]/1000+(k!==m?transition[k]:0);
        if(cost<next[target]){next[target]=cost;parents[h.hourIndex*count+target]=j;}
      }
    }
    costs=next;
  }
  const base={model:raw.basis,fanId,parameterSource,initial:{...raw.initial,source:initialSource},unknownCandidateHours,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  let end=0;for(let j=1;j<count;j++)if(costs[j]<costs[end])end=j;
  if(!Number.isFinite(costs[end]))return {...base,status:unknownCandidateHours?'indeterminate-no-known-feasible-schedule':'no-feasible-schedule',serviceComplete:false,optimalityCertified:false,energyKWh:null,rows:null,finalState:null};
  const finalState={state:states[end].m?'on':'off',remainingLockedHours:states[end].remaining};
  const rows=new Array(hours.length);let j=end;
  for(let i=hours.length-1;i>=0;i--){
    const p=parents[i*count+j],k=states[j].m,m=states[p].m;
    rows[i]={hourIndex:i,state:k?'on':'off',remainingLockedHours:states[j].remaining,service:'met',source:hours[i].source,steadyKWh:power[k]/1000,transitionKWh:k===m?0:transition[k],started:k===1&&m===0,stopped:k===0&&m===1};j=p;
  }
  let steadyKWh=0,transitionKWh=0,starts=0,stops=0;for(const h of rows){steadyKWh+=h.steadyKWh;transitionKWh+=h.transitionKWh;starts+=Number(h.started);stops+=Number(h.stopped);}
  const energyKWh=steadyKWh+transitionKWh,residualKWh=energyKWh-costs[end];
  if(Math.abs(residualKWh)>1e-10*Math.max(1,energyKWh))throw new Error('energy ledger residual');
  return {...base,status:unknownCandidateHours?'known-feasible-optimum-only':'optimal-given-inputs',serviceComplete:true,optimalityCertified:unknownCandidateHours===0,energyKWh,steadyKWh,transitionKWh,starts,stops,residualKWh,rows,finalState};
}
