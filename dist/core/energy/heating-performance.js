// Interval-mean electric heat pump, explicit running performance and off draw.
function fields(o,ks){if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(x,a,b){if(typeof x!=='number'||!Number.isFinite(x)||x<a||x>b)throw new RangeError('outside domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
function arr(x,a,b){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<a||x.length>b||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense array required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function axis(x,a,b){const v=arr(x,2,64).map(n=>num(n,a,b));if(v.some((n,i)=>i&&n<=v[i-1]))throw new RangeError('ascending axis required');return v;}
function bracket(a,x){if(x<a[0]||x>a.at(-1))return null;const j=a.findIndex(y=>y>=x);return j===0?[0,0,0]:[j-1,j,(x-a[j-1])/(a[j]-a[j-1])];}
const mix=(a,b,t)=>a+(b-a)*t;
const interp=(b,f)=>mix(f(b[0]),f(b[1]),b[2]);
export function accountHeatingPerformance(raw){
 fields(raw,['basis','equipment','intervals']);if(raw.basis!=='electric-heat-pump-explicit-interval-duty')throw new TypeError('unsupported basis');
 const e=raw.equipment;fields(e,['source','powerBoundary','ambientC','waterC','fractions','grid','offKW','auxiliaryKW','auxiliarySource']);source(e.source);source(e.auxiliarySource);if(e.powerBoundary!=='running-unit-electric-excludes-external-auxiliary')throw new TypeError('power boundary required');
 const a=axis(e.ambientC,-60,60),w=axis(e.waterC,1,95),p=axis(e.fractions,1e-6,1);if(p.at(-1)!==1)throw new RangeError('full load required');
 const g=arr(e.grid,a.length,a.length).map(r=>arr(r,w.length,w.length).map(c=>{fields(c,['capacityKW','cop']);return {capacityKW:num(c.capacityKW,1e-6,1e6),cop:arr(c.cop,p.length,p.length).map(x=>num(x,1,30))};}));
 const off=num(e.offKW,0,1e6),aux=num(e.auxiliaryKW,0,1e6);let elapsed=0;
 const rows=arr(raw.intervals,1,20000).map(s=>{fields(s,['startS','durationS','ambientC','waterC','demandKW','source']);source(s.source);if(s.startS!==elapsed)throw new RangeError('noncontiguous intervals');const dt=num(s.durationS,1,86400);if(!Number.isSafeInteger(dt))throw new RangeError('integer seconds required');elapsed+=dt;const h=dt/3600,d=num(s.demandKW,0,1e6),ab=bracket(a,num(s.ambientC,-60,60)),wb=bracket(w,num(s.waterC,1,95));
 const base={...s,endS:elapsed};const unknown=(status,capacityKW=null)=>({...base,status,capacityKW,deliveredKW:null,cop:null,unitKW:null,auxiliaryKW:null,sourceHeatKW:null,electricKWh:null,heatResidualKW:null});
 if(d===0)return {...base,status:'off',capacityKW:null,deliveredKW:0,cop:null,unitKW:off,auxiliaryKW:0,sourceHeatKW:0,electricKWh:off*h,heatResidualKW:null};
 if(!ab||!wb)return unknown('temperature-not-covered');const table=f=>interp(ab,i=>interp(wb,j=>f(g[i][j]))),capacity=table(c=>c.capacityKW);if(d>capacity)return unknown('capacity-limited',capacity);const pb=bracket(p,d/capacity);if(!pb)return unknown('part-load-not-covered',capacity);
 const cop=interp(pb,k=>table(c=>c.cop[k])),unit=d/cop,src=d-unit,res=d-unit-src;return {...base,status:'served',capacityKW:capacity,deliveredKW:d,cop,unitKW:unit,auxiliaryKW:aux,sourceHeatKW:src,electricKWh:(unit+aux)*h,heatResidualKW:res};});
 const complete=rows.every(r=>r.status==='served'||r.status==='off');return {model:raw.basis,input:structuredClone(raw),durationS:elapsed,rows,serviceComplete:complete,electricKWh:complete?rows.reduce((s,r)=>s+r.electricKWh,0):null,deliveredHeatKWh:complete?rows.reduce((s,r)=>s+r.deliveredKW*r.durationS/3600,0):null,sourceHeatKWh:complete?rows.reduce((s,r)=>s+r.sourceHeatKW*r.durationS/3600,0):null,annualCoverageChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
