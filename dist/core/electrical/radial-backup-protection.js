import {screenRadialTNSProtection} from './radial-tns-protection.js';
import {screenTimeSelectivity} from './protection-time-selectivity.js';
// Prospective A-PE fault with one primary stuck closed; independent upstream
// devices see the same current from fault inception. No failure-detection logic.
const MAX=1e12;
function record(o,keys){
  if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d?.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit record required');return o;
}
function array(a,min,max){
  if(!Array.isArray(a)||Object.getPrototypeOf(a)!==Array.prototype||a.length<min||a.length>max||Reflect.ownKeys(a).length!==a.length+1)throw new TypeError('explicit array required');
  return Array.from({length:a.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(a,String(i));if(!d?.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('explicit array element required');return d.value;});
}
function integer(v,lo,hi){if(!Number.isSafeInteger(v)||v<lo||v>hi)throw new RangeError('integer outside domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('source required');return v;}
function device(o){
  record(o,['id','basis','source','breakingCapacityMA','points']);
  if(typeof o.id!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(o.id)||o.basis!=='non-current-limiting-monotone-time-bounds')throw new TypeError('unsupported source device');
  source(o.source);integer(o.breakingCapacityMA,1,MAX);const points=array(o.points,2,100);
  points.forEach((p,i)=>{record(p,['currentMA','minimumOperationUS','maximumClearingUS']);integer(p.currentMA,1,MAX);integer(p.minimumOperationUS,1,MAX);integer(p.maximumClearingUS,p.minimumOperationUS,MAX);if(i&&(p.currentMA<=points[i-1].currentMA||p.minimumOperationUS>points[i-1].minimumOperationUS||p.maximumClearingUS>points[i-1].maximumClearingUS))throw new RangeError('nonmonotone curve');});return o;
}
const curve=(d,k)=>({id:d.id,source:d.source,points:d.points.map(p=>({currentMA:p.currentMA,timeUS:p[k]}))});
function coordinate(down,up,faultRange,network){
  const r=screenTimeSelectivity({basis:'same-current-non-current-limiting-monotone-time-bounds',faultRange,downstream:curve(down,'maximumClearingUS'),upstream:curve(up,'minimumOperationUS'),marginUS:network.marginUS,marginSource:network.marginSource});
  return {downstreamDeviceId:down.id,upstreamDeviceId:up.id,status:r.status,governing:r.governing};
}
function clearing(d,range,limit){
  const covered=range.minMA>=d.points[0].currentMA&&range.maxMA<=d.points.at(-1).currentMA;
  const p=covered?d.points.findLast(p=>p.currentMA<=range.minMA):null;
  return {deviceId:d.id,maximumClearingUS:p?.maximumClearingUS??null,anchorMA:p?.currentMA??null,limitUS:limit.maximumClearingUS,limitSource:limit.source,status:!p?'unknown-curve-coverage':p.maximumClearingUS<=limit.maximumClearingUS?'pass':'not-demonstrated'};
}
export function screenRadialBackupProtection(raw){
  record(raw,['basis','network','sourceDevice','backupScenarios']);if(raw.basis!=='single-primary-stuck-closed-independent-upstream')throw new TypeError('unsupported failure basis');
  const network=raw.network,normal=screenRadialTNSProtection(network),s=device(raw.sourceDevice);
  const edges=new Map(network.branches.map(e=>[e.id,e]));if(network.branches.some(e=>e.device.id===s.id))throw new TypeError('source device id must be distinct');
  const nodes=new Set(network.branches.map(e=>e.to)),limits=new Map();
  for(const f of array(raw.backupScenarios,0,nodes.size)){
    record(f,['nodeId','maximumClearingUS','source']);if(!nodes.has(f.nodeId)||limits.has(f.nodeId))throw new TypeError('unknown or duplicate backup scenario');integer(f.maximumClearingUS,1,MAX);source(f.source);limits.set(f.nodeId,f);
  }
  const results=[];
  for(const r of normal.results){
    const path=r.pathIds.map(id=>edges.get(id)),primary=path.at(-1).device,backupEdge=path.at(-2)??null,backup=backupEdge?.device??s;
    const ancestors=backupEdge?[s,...path.slice(0,-2).map(e=>e.device)]:[];
    const base={nodeId:r.nodeId,faultPathIds:r.pathIds,failedPrimaryDeviceId:primary.id,backupDeviceId:backup.id,backupEdgeId:backupEdge?.id??null,normalPathStatus:r.status};
    if(!r.faultRange){results.push({...base,status:'unresolved-fault-current',faultRange:null});continue;}
    const range=r.faultRange,sourceBreaking={deviceId:s.id,capacityMA:s.breakingCapacityMA,status:range.maxMA<=s.breakingCapacityMA?'pass':'fail'};
    const normalSourceCoordination=coordinate(primary,s,range,network);
    const limit=limits.get(r.nodeId);
    if(!limit){results.push({...base,faultRange:range,sourceBreaking,normalSourceCoordination,status:'missing-backup-limit'});continue;}
    const backupBreaking={deviceId:backup.id,capacityMA:backup.breakingCapacityMA,status:range.maxMA<=backup.breakingCapacityMA?'pass':'fail'};
    const backupClearing=clearing(backup,range,limit),backupCoordination=ancestors.map(d=>coordinate(backup,d,range,network));
    const status=r.status==='pass-given-bounds'&&sourceBreaking.status==='pass'&&normalSourceCoordination.status==='pass-given-bounds'&&backupBreaking.status==='pass'&&backupClearing.status==='pass'&&backupCoordination.every(c=>c.status==='pass-given-bounds')?'pass-given-bounds':'not-demonstrated';
    results.push({...base,faultRange:range,sourceBreaking,normalSourceCoordination,backupBreaking,backupClearing,backupCoordination,status});
  }
  const missingBackupNodes=[...nodes].filter(k=>!limits.has(k));
  const all=normal.allDeclaredNodeScenariosPassed&&missingBackupNodes.length===0&&results.every(r=>r.status==='pass-given-bounds');
  return {model:raw.basis,input:structuredClone(raw),normal,results,missingBackupNodes,status:all?'pass-given-bounds':'incomplete-or-not-demonstrated',allDeclaredPrimaryAndBackupTimeChecksPassed:all,backupThermalDutyChecked:false,breakerFailureLogicChecked:false,protectionReliabilityEstablished:false,regulatoryComplianceEstablished:false,readyForConstruction:false};
}
