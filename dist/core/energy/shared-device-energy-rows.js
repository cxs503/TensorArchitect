/** WP-012: per-object electricity delivery from an already reconciled shared ledger. */
export function buildSharedDeviceEnergyRows(receipt) {
 const expectedHours=receipt.partition.summary.expectedHours,knownHours=receipt.reconciledSharedHours;
 if(!Number.isInteger(expectedHours)||expectedHours<1||!Number.isInteger(knownHours)||knownHours<0||knownHours>expectedHours)throw new RangeError('invalid shared energy coverage');
 const coverage=receipt.equipmentCoverage, rows=[];
 for(const d of receipt.sharedDevices){
  if(d.hourly.length!==knownHours)throw new RangeError('shared device hour count differs');
  const total=d.hourly.reduce((s,h)=>{if(!Number.isFinite(h.powerKW)||h.powerKW<0)throw new RangeError('invalid shared device power');return s+h.powerKW;},0);
  if(!Number.isFinite(total))throw new RangeError('nonfinite shared energy');
  rows.push({objectId:d.objectId,membership:'shared',use:d.use,source:d.source,expectedHours,knownHours,knownElectricKWh:knownHours?total:null,completePeriodElectricKWh:knownHours===expectedHours?total:null});
 }
 for(const [membership,ids] of [['dedicated',coverage.dedicatedEquipmentIds],['unbound',coverage.unboundActiveEquipmentIds]])for(const objectId of ids)rows.push({objectId,membership,use:null,source:null,expectedHours,knownHours:null,knownElectricKWh:null,completePeriodElectricKWh:null});
 return rows.sort((a,b)=>a.objectId<b.objectId?-1:a.objectId>b.objectId?1:0);
}
