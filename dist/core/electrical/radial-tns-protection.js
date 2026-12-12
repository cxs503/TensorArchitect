import {screenTimeSelectivity} from './protection-time-selectivity.js';
// Single source, unloaded radial TN-S A-PE fault, one metallic return.
// Integer mV/mOhm/mA/us. Outward rounding uses exact BigInt comparisons.
const MAX=1e12;
function rec(o,ks){if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d?.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit record required');return o;}
function arr(a,min,max){if(!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||a.length<min||a.length>max||Reflect.ownKeys(a).length!==a.length+1)throw new TypeError('explicit array required');return Array.from({length:a.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(a,String(i));if(!d?.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('explicit array element required');return d.value;});}
function int(x,lo,hi){if(!Number.isSafeInteger(x)||x<lo||x>hi)throw new RangeError('integer outside supported range');return x;}
function src(s){if(typeof s!=='string'||!s.trim()||s.length>2000||/[\x00-\x1f]/.test(s))throw new TypeError('source required');return s;}
function id(s){if(typeof s!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(s))throw new TypeError('invalid id');return s;}
function range(o,min,max){rec(o,['min','max']);const lo=int(o.min,min,max);return [BigInt(lo),BigInt(int(o.max,lo,max))];}
function loop(o){rec(o,['resistanceMOhm','reactanceMOhm','source']);src(o.source);return [...range(o.resistanceMOhm,0,1e9),...range(o.reactanceMOhm,0,1e9)];}
const add=(a,b)=>a.map((x,i)=>x+b[i]);
function sqrtFloor(n){if(n<2n)return n;let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));for(;;){const y=(x+n/x)/2n;if(y>=x)return x;x=y;}}
function bound(v,r,x,ceil){const d=r*r+x*x;if(d===0n)throw new RangeError('singular fault loop');const n=(1000n*v)**2n,f=sqrtFloor(n/d);return ceil&&f*f*d<n?f+1n:f;}
function device(o){rec(o,['id','basis','source','breakingCapacityMA','points']);if(o.basis!=='non-current-limiting-monotone-time-bounds')throw new TypeError('unsupported device');id(o.id);src(o.source);int(o.breakingCapacityMA,1,MAX);const p=arr(o.points,2,100);p.forEach((a,i)=>{rec(a,['currentMA','minimumOperationUS','maximumClearingUS']);int(a.currentMA,1,MAX);int(a.minimumOperationUS,1,MAX);int(a.maximumClearingUS,a.minimumOperationUS,MAX);if(i&&(a.currentMA<=p[i-1].currentMA||a.minimumOperationUS>p[i-1].minimumOperationUS||a.maximumClearingUS>p[i-1].maximumClearingUS))throw new RangeError('nonmonotone device curve');});return o;}
const curve=(d,key)=>({id:d.id,source:d.source,points:d.points.map(p=>({currentMA:p.currentMA,timeUS:p[key]}))});
export function screenRadialTNSProtection(raw){
  rec(raw,['basis','sending','branches','scenarios','marginUS','marginSource']);if(raw.basis!=='radial-tns-a-pe-unloaded')throw new TypeError('unsupported basis');
  const s=rec(raw.sending,['id','voltageMV','loop','source']),root=id(s.id),v=range(s.voltageMV,1,1e9),z=loop(s.loop);src(s.source);int(raw.marginUS,1,MAX);src(raw.marginSource);
  const edges=new Map(),edgeIds=new Set(),deviceIds=new Set(),children=new Map([[root,[]]]);
  for(const e of arr(raw.branches,1,100)){rec(e,['id','from','to','phaseLoop','peLoop','device']);const k=id(e.id),a=id(e.from),b=id(e.to);if(edgeIds.has(k)||b===root||a===b||edges.has(b))throw new TypeError('invalid radial edge');edgeIds.add(k);const d=device(e.device);if(deviceIds.has(d.id))throw new TypeError('duplicate device');deviceIds.add(d.id);edges.set(b,{raw:e,z:add(loop(e.phaseLoop),loop(e.peLoop))});children.set(b,[]);}
  for(const [b,e] of edges){if(!children.has(e.raw.from))throw new TypeError('unknown parent');children.get(e.raw.from).push(b);}
  const order=[root],paths=new Map([[root,[]]]),imp=new Map([[root,z]]);for(let i=0;i<order.length;i++)for(const b of children.get(order[i])){const e=edges.get(b);order.push(b);paths.set(b,[...paths.get(order[i]),e.raw]);imp.set(b,add(imp.get(order[i]),e.z));}if(order.length!==edges.size+1)throw new TypeError('disconnected or cyclic network');
  const results=[],seen=new Set();for(const f of arr(raw.scenarios,0,100)){rec(f,['nodeId','faultLoop','maximumClearingUS','source']);const k=id(f.nodeId);if(!edges.has(k)||seen.has(k))throw new TypeError('unknown or duplicate fault node');seen.add(k);src(f.source);int(f.maximumClearingUS,1,MAX);const [rlo,rhi,xlo,xhi]=add(imp.get(k),loop(f.faultLoop));const lo=bound(v[0],rhi,xhi,false),hi=bound(v[1],rlo,xlo,true),path=paths.get(k),pathIds=path.map(e=>e.id);
    if(lo<1n||hi>BigInt(MAX)){results.push({nodeId:k,pathIds,status:'outside-current-domain',faultRange:null});continue;}
    const faultRange={minMA:Number(lo),maxMA:Number(hi),source:'outward-rounded supplied voltage and series loop ranges for '+k};const terminal=path.at(-1).device,breaking=path.map(e=>({deviceId:e.device.id,capacityMA:e.device.breakingCapacityMA,status:faultRange.maxMA<=e.device.breakingCapacityMA?'pass':'fail'}));
    const covered=terminal.points[0].currentMA<=faultRange.minMA&&terminal.points.at(-1).currentMA>=faultRange.maxMA;const anchor=covered?terminal.points.findLast(p=>p.currentMA<=faultRange.minMA):null;
    const clearing={deviceId:terminal.id,maximumClearingUS:anchor?.maximumClearingUS??null,anchorMA:anchor?.currentMA??null,limitUS:f.maximumClearingUS,status:!anchor?'unknown-curve-coverage':anchor.maximumClearingUS<=f.maximumClearingUS?'pass':'not-demonstrated'};
    const coordination=path.slice(0,-1).map(e=>{const d=e.device,r=screenTimeSelectivity({basis:'same-current-non-current-limiting-monotone-time-bounds',faultRange,downstream:curve(terminal,'maximumClearingUS'),upstream:curve(d,'minimumOperationUS'),marginUS:raw.marginUS,marginSource:raw.marginSource});return {upstreamDeviceId:d.id,downstreamDeviceId:terminal.id,status:r.status,governing:r.governing,intervalChecks:r.checks.length};});
    const status=breaking.some(b=>b.status==='fail')?'fail-breaking-capacity':clearing.status==='unknown-curve-coverage'||coordination.some(c=>c.status==='unknown-curve-coverage')?'unknown-curve-coverage':clearing.status!=='pass'||coordination.some(c=>c.status!=='pass-given-bounds')?'not-demonstrated':'pass-given-bounds';
    results.push({nodeId:k,pathIds,faultRange,loopMOhm:{minR:Number(rlo),maxR:Number(rhi),minX:Number(xlo),maxX:Number(xhi)},status,breaking,clearing,coordination});
  }
  const missingNodes=order.slice(1).filter(k=>!seen.has(k)),all=missingNodes.length===0&&results.every(r=>r.status==='pass-given-bounds');
  return {model:raw.basis,input:structuredClone(raw),status:all?'pass-given-bounds':'incomplete-or-not-demonstrated',allDeclaredNodeScenariosPassed:all,missingNodes,results,backupProtectionChecked:false,regulatoryComplianceEstablished:false,installationSafetyEstablished:false,readyForConstruction:false};
}
