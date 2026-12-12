import {screenRadialBackupProtection} from './radial-backup-protection.js';
import {screenRadialThermalDuty} from './radial-thermal-duty.js';

// Conservative rectangular backup I²t witness: no assumption about interpolation.
// The primary remains stuck closed; every conductor on the fault path carries
// the declared RMS envelope until independent upstream clearing.
export function buildRadialBackupDutyDelivery(protectionInput,thermalInput){
  const keys=['conductors','rmsFactorPermille','rmsFactorSource'];
  if(!thermalInput||![Object.prototype,null].includes(Object.getPrototypeOf(thermalInput))||Reflect.ownKeys(thermalInput).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(thermalInput,k);return !d?.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit thermal input required');
  const normal=screenRadialThermalDuty({network:protectionInput.network,conductors:thermalInput.conductors,rmsFactorPermille:thermalInput.rmsFactorPermille,rmsFactorSource:thermalInput.rmsFactorSource});
  const backup=screenRadialBackupProtection(protectionInput);
  const data=new Map(normal.input.conductors.map(c=>[c.branchId,c]));
  const rows=[];
  function unresolved(nodeId,path,reason){
    for(const branchId of path)for(const role of ['phase','pe'])rows.push({nodeId,branchId,role,status:reason,backupDeviceId:null,maximumClearingUS:null,upperI2tA2S:null,allowableI2tA2S:null,requiredSectionMM2:null,utilization:null});
  }
  for(const r of backup.results){
    if(!r.faultRange||r.backupClearing?.maximumClearingUS==null){unresolved(r.nodeId,r.faultPathIds,'unresolved-backup-envelope');continue;}
    const t=r.backupClearing.maximumClearingUS;
    const n=BigInt(r.faultRange.maxMA)**2n*BigInt(t)*BigInt(normal.input.rmsFactorPermille)**2n;
    const upperI2tA2S=Number(n)/1e18;
    for(const branchId of r.faultPathIds)for(const role of ['phase','pe']){
      const c=data.get(branchId)[role],capacity=BigInt(c.sectionMilliMM2)**2n*BigInt(c.kMilli)**2n*1000000n;
      const valid=t<=c.maximumAdiabaticUS, status=r.status!=='pass-given-bounds'?'backup-protection-not-demonstrated':!valid?'outside-adiabatic-duration':n<=capacity?'pass-given-bounds':'not-demonstrated-by-rectangle';
      rows.push({nodeId:r.nodeId,branchId,role,status,backupDeviceId:r.backupDeviceId,maximumClearingUS:t,maximumCurrentMA:r.faultRange.maxMA,upperI2tA2S,allowableI2tA2S:Number(capacity)/1e18,requiredSectionMM2:valid?Math.sqrt(upperI2tA2S)/(c.kMilli/1000):null,utilization:valid?Number(n)/Number(capacity):null,exactDutyNumerator:n.toString(),exactCapacityNumerator:capacity.toString(),denominator:'1000000000000000000',conductorSource:c.source});
    }
  }
  const incoming=new Map(protectionInput.network.branches.map(e=>[e.to,e]));
  for(const nodeId of backup.normal.missingNodes){const path=[];for(let k=nodeId;incoming.has(k);){const e=incoming.get(k);path.push(e.id);k=e.from;}unresolved(nodeId,path.reverse(),'missing-fault-scenario');}
  const all=normal.allDeclaredChecksPassed&&backup.allDeclaredPrimaryAndBackupTimeChecksPassed&&rows.length>0&&rows.every(r=>r.status==='pass-given-bounds');
  const table={id:'radial-backup-duty',title:'Backup clearing conductor thermal screening',columns:[
    {key:'nodeId',label:'Fault node'},{key:'branchId',label:'Circuit'},{key:'role',label:'Conductor'},{key:'backupDeviceId',label:'Backup device'},
    {key:'maximumClearingUS',label:'Clearing upper time',unit:'us'},{key:'upperI2tA2S',label:'Backup duty upper bound',unit:'A2s'},{key:'allowableI2tA2S',label:'Allowable duty',unit:'A2s'},
    {key:'requiredSectionMM2',label:'Thermal section',unit:'mm2'},{key:'utilization',label:'Upper utilization'},{key:'status',label:'Screening status'}],rows:rows.map(r=>Object.fromEntries(['nodeId','branchId','role','backupDeviceId','maximumClearingUS','upperI2tA2S','allowableI2tA2S','requiredSectionMM2','utilization','status'].map(k=>[k,r[k]]))),drawingPolicy:'report-only',drawingReason:'Complete fault-path event schedule belongs in calculation report.'};
  return {model:'radial-backup-rectangular-adiabatic-duty',normal,backup,rows,tables:[table],status:all?'pass-given-bounds':'incomplete-or-not-demonstrated',allDeclaredChecksPassed:all,regulatoryComplianceEstablished:false,readyForConstruction:false};
}
