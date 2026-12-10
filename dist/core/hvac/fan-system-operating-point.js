/** Single fixed-speed fan, constant density, common total-pressure reference.
 * Only the supplied monotone piecewise-linear curve and P0 + K Q² system law. */
function object(x, keys) {
  if (!x || ![Object.prototype,null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');})) throw new TypeError('invalid record');
  return x;
}
function number(x,min,max){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw new RangeError('outside supported numeric domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000)throw new TypeError('explicit source required');return x;}
function dense(x){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<2||x.length>200||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense curve required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid curve point');return d.value;});}
export function solveFanSystemOperatingPoint(raw){
  object(raw,['basis','densityKgM3','densitySource','curveSource','curve','system']);
  if(raw.basis!=='fixed-speed-common-total-pressure')throw new TypeError('unsupported pressure or speed basis');
  const densityKgM3=number(raw.densityKgM3,.5,2),densitySource=source(raw.densitySource),curveSource=source(raw.curveSource);
  const s=object(raw.system,['offsetPa','resistancePaPerM6S2','source']);
  const system={offsetPa:number(s.offsetPa,0,20000),resistancePaPerM6S2:number(s.resistancePaPerM6S2,1e-9,1e6),source:source(s.source)};
  const curve=dense(raw.curve).map(p=>{object(p,['flowM3S','totalPressurePa','totalEfficiency']);const q=number(p.flowM3S,0,1000),e=number(p.totalEfficiency,0,1);if(q>0&&e<.001)throw new RangeError('positive-flow efficiency below supported domain');return {flowM3S:q,totalPressurePa:number(p.totalPressurePa,0,20000),totalEfficiency:e};});
  for(let i=1;i<curve.length;i++)if(curve[i].flowM3S<=curve[i-1].flowM3S||curve[i].totalPressurePa>curve[i-1].totalPressurePa)throw new RangeError('strictly increasing flow and nonincreasing pressure required');
  const load=q=>system.offsetPa+system.resistancePaPerM6S2*q*q;
  const delta=p=>p.totalPressurePa-load(p.flowM3S);
  const result={model:'fixed-speed-fan-quadratic-system',input:{basis:raw.basis,densityKgM3,densitySource,curveSource,curve,system},operatingPoint:null,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const first=delta(curve[0]),last=delta(curve.at(-1));
  if(first<0||last>0)return {...result,status:'outside-curve-coverage',direction:first<0?'below-minimum-flow':'above-maximum-flow',endpointResidualPa:[first,last]};
  let a=curve[0],b=a,q=a.flowM3S,p=a.totalPressurePa,e=a.totalEfficiency;
  for(let i=0;i<curve.length;i++){
    a=curve[i];
    if(delta(a)===0){b=a;q=a.flowM3S;p=a.totalPressurePa;e=a.totalEfficiency;break;}
    b=curve[i+1];if(!b)throw new Error('unresolved bracket');
    if(delta(b)>=0)continue;
    const fraction=q=>(q-a.flowM3S)/(b.flowM3S-a.flowM3S);
    const pressure=q=>a.totalPressurePa+(b.totalPressurePa-a.totalPressurePa)*fraction(q);
    let lo=a.flowM3S,hi=b.flowM3S;
    for(let j=0;j<128;j++){
      const mid=lo+(hi-lo)/2;if(mid===lo||mid===hi)break;
      if(pressure(mid)-load(mid)>0)lo=mid;else hi=mid;
    }
    q=Math.abs(pressure(lo)-load(lo))<=Math.abs(pressure(hi)-load(hi))?lo:hi;
    p=pressure(q);e=a.totalEfficiency+(b.totalEfficiency-a.totalEfficiency)*fraction(q);break;
  }
  const systemPressurePa=load(q),residualPa=p-systemPressurePa;
  const normalizedResidual=Math.abs(residualPa)/Math.max(1,p,systemPressurePa);
  if(normalizedResidual>1e-10)return {...result,status:'numerical-failure',normalizedResidual};
  const airPowerW=q*p, shaftPowerW=q>0&&e>=.001?airPowerW/e:null;
  return {...result,status:q===0?'zero-flow-intersection':shaftPowerW===null?'efficiency-outside-supported-domain':'solved-given-inputs',operatingPoint:{flowM3S:q,fanTotalPressurePa:p,systemTotalPressurePa:systemPressurePa,totalEfficiency:e,airPowerW,shaftPowerW,pressureResidualPa:residualPa,normalizedResidual,bracketFlowM3S:[a.flowM3S,b.flowM3S]}};
}
