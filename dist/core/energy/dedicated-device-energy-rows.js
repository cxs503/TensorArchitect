/** Aggregate actual solved room component electricity, never substitute a missing hour by zero. */
export function buildDedicatedDeviceEnergyRows(part, solved) {
 const expectedHours=solved.summary.expectedHours,start=Date.parse(solved.period.start),end=Date.parse(solved.period.end);
 if(!Number.isInteger(expectedHours)||expectedHours<1||end-start!==expectedHours*3600000)throw new RangeError('invalid dedicated energy period');
 const m=part.coilInput.moistureInput,j=m.jointInput,byId=new Map(),byRoom=new Map();
 const roles=[['heating',j.heatingTerminals,b=>b.objectId],['cooling',j.coolingTerminals,b=>b.equipment.id],['latent',m.rooms,b=>b.objectId]];
 for(const [use,bindings,getId] of roles)for(const b of bindings){
  const objectId=getId(b),key=JSON.stringify([b.spaceId,use]);
  if(byId.has(objectId)||byRoom.has(key))throw new RangeError('duplicate dedicated energy binding');
  const state={objectId,membership:'dedicated',use,source:b.source,expectedHours,knownHours:0,total:0,seen:new Set()};byId.set(objectId,state);byRoom.set(key,state);
 }
 let knownSum=0;
 const byUse=new Map(roles.map(([use])=>[use,{count:0,total:0}]));
 for(const row of solved.roomRows){
  const i=(Date.parse(row.hourUTC)-start)/3600000;
  if(!Number.isInteger(i)||i<0||i>=expectedHours)throw new RangeError('dedicated energy hour outside period');
  for(const [use] of roles){
   const s=byRoom.get(JSON.stringify([row.spaceId,use])),id=row[use+'ObjectId'],v=row[use+'ElectricKWh'];
   if(id!==null&&(!s||id!==s.objectId))throw new RangeError('dedicated energy object differs from binding');
   if(s){if(s.seen.has(i))throw new RangeError('duplicate dedicated energy hour');s.seen.add(i);}
   if(v===null)continue;
   if(!Number.isFinite(v)||v<0)throw new RangeError('invalid dedicated energy value');
   const subtotal=byUse.get(use);subtotal.count++;subtotal.total+=v;
   if(!Number.isFinite(subtotal.total))throw new RangeError('nonfinite dedicated energy subtotal');
   if(id===null){if(v!==0||s)throw new RangeError('known energy without dedicated object');continue;}
   s.knownHours++;s.total+=v;knownSum+=v;
   if(!Number.isFinite(s.total)||!Number.isFinite(knownSum))throw new RangeError('nonfinite dedicated energy total');
  }
 }
 for(const [use,{count,total}] of byUse){
  const v=solved.summary.knownComponentElectricKWh[use+'ElectricKWh'];
  if(count===0?v!==null:!Number.isFinite(v)||v<0||Math.abs(total-v)>1e-9*Math.max(1,Math.abs(v)))throw new RangeError('dedicated energy totals do not reconcile: '+use);
 }
 const declared=Object.values(solved.summary.knownComponentElectricKWh).filter(v=>v!==null).reduce((a,b)=>a+b,0);
 if(!Number.isFinite(declared)||Math.abs(knownSum-declared)>1e-9*Math.max(1,Math.abs(declared)))throw new RangeError('dedicated energy totals do not reconcile');
 return [...byId.values()].map(s=>({objectId:s.objectId,membership:s.membership,use:s.use,source:s.source,expectedHours,knownHours:s.knownHours,knownElectricKWh:s.knownHours?s.total:null,completePeriodElectricKWh:s.knownHours===expectedHours?s.total:null}));
}
