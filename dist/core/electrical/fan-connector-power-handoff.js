/** WP-012/014: replayed connector fan shaft duty to a declared electrical load slot. */
import {verifyRoomConditionConnectorHandoff} from '../hvac/room-condition-connector-handoff.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,rows,text,finite,hashJSON,csv} from '../production-data.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function buildFanConnectorPowerHandoff(raw,receipt,evidence){
 checkJSON(raw);checkJSON(receipt);checkJSON(evidence);raw=structuredClone(raw);receipt=structuredClone(receipt);evidence=structuredClone(evidence);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),connectorReceiptSHA256=await hashJSON(y),projectSHA256=y.association.projectSHA256;
 exact(evidence,['projectSHA256','connectorReceiptSHA256','conditions'],'power evidence');
 if(evidence.projectSHA256!==projectSHA256||evidence.connectorReceiptSHA256!==connectorReceiptSHA256)throw new RangeError('stale power evidence');
 const by=new Map();for(const v of rows(evidence.conditions,'power conditions',50)){
  const k=id(v.conditionId);if(by.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown power condition');by.set(k,v);
 }
 const ledger=[];
 for(const c of y.conditions){
  const f=raw.connectorConditions.find(v=>v.conditionId===c.conditionId)?.request?.interfaceInput?.loopInput?.fan,v=by.get(c.conditionId),r=c.delivery?.results,op=r?.fan?.operatingPoint;
  const expectedRooms=c.coverage.expectedRooms,servicePassedRooms=c.servicePassedRooms;
  const roomServiceStatus=servicePassedRooms===null?'not-calculated':servicePassedRooms===expectedRooms?'all-declared-rooms-served':'requires-room-service-correction';
  const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,expectedRooms,servicePassedRooms,unservedRooms:servicePassedRooms===null?null:expectedRooms-servicePassedRooms,loadCalculatedRooms:c.coverage.loadCalculated,actualSupplyM3S:c.actualFlowM3S,roomServiceStatus,objectId:f?.objectId??null,objectSHA256:f?.objectSHA256??null,shaftPowerW:null,motorEfficiency:null,driveEfficiency:null,motorLossW:null,driveLossW:null,inputPowerW:null,fanCurrentAtNominalVoltageA:null,circuitId:null,loadId:null,source:null,electrical:null,status:'blocked',reason:null};
  if(c.actualFlowM3S===null||!r?.conserved||!f||!Number.isFinite(op?.shaftPowerW)||op.shaftPowerW<0){ledger.push({...base,reason:'No conserved numeric fan duty'});continue;}
  base.shaftPowerW=op.shaftPowerW;
  try{
   exact(v,['conditionId','requestSHA256','objectId','objectSHA256','motorEfficiency','driveEfficiency','source','circuitId','loadId','electricalInput'],'condition power evidence');
   if(v.requestSHA256!==c.requestSHA256||v.objectId!==f.objectId||v.objectSHA256!==f.objectSHA256)throw new RangeError('stale fan binding');
   const motorEfficiency=finite(v.motorEfficiency,'motor efficiency',.001,1),driveEfficiency=finite(v.driveEfficiency,'drive efficiency',.001,1),source=text(v.source,'efficiency and connection source');
   const circuitId=id(v.circuitId),loadId=id(v.loadId),input=structuredClone(v.electricalInput);
   const slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l}))).filter(x=>x.l.id===loadId);
   if(slots.length!==1||slots[0].c.id!==circuitId)throw new RangeError('unique dedicated load slot required');
   const l=slots[0].l;if(l.installedRealPowerW!==0||l.coincidentFactor!==1)throw new RangeError('zero placeholder and unity coincidence required');
   const powerFactor=finite(l.powerFactor,'running power factor',.001,1);text(l.source,'running PF source');
   const motorInputW=base.shaftPowerW/motorEfficiency,inputPowerW=motorInputW/driveEfficiency;
   l.installedRealPowerW=inputPowerW;
   const electrical=runMepSystemDesignTool('electrical.distribution-tree',input),factor=input.source.phase==='single-phase'?1:Math.sqrt(3);
   const fanCurrentAtNominalVoltageA=inputPowerW/(factor*input.source.voltageV*powerFactor);
   ledger.push({...base,motorEfficiency,driveEfficiency,motorLossW:motorInputW-base.shaftPowerW,driveLossW:inputPowerW-motorInputW,inputPowerW,fanCurrentAtNominalVoltageA,circuitId,loadId,source,electrical,status:electrical.status==='calculated'?'candidate-running-duty':'requires-electrical-correction',reason:null});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;ledger.push({...base,reason:e.message});}
 }
 const association={...y.association,connectorReceiptSHA256,powerEvidenceSHA256:await hashJSON(evidence)},keys=['conditionId','requestSHA256','expectedRooms','servicePassedRooms','unservedRooms','loadCalculatedRooms','actualSupplyM3S','roomServiceStatus','objectId','objectSHA256','shaftPowerW','motorEfficiency','driveEfficiency','motorLossW','driveLossW','inputPowerW','fanCurrentAtNominalVoltageA','circuitId','loadId','source','status','reason'];
 return {schema:'tensorarchitect.fan-connector-power-handoff/1',association,rows:ledger,coverage:{expectedConditions:y.conditions.length,calculatedConditions:ledger.filter(v=>v.electrical!==null).length},table:{rowCount:ledger.length,csv:csv([[ 'projectSHA256','connectorReceiptSHA256','powerEvidenceSHA256',...keys],...ledger.map(v=>[projectSHA256,connectorReceiptSHA256,association.powerEvidenceSHA256,...keys.map(k=>safe(v[k]))])])},engineeringApproved:false,readyForConstruction:false,limitations:['Each condition is independent, never sum alternatives. Steady running shaft duty only, supplied efficiencies and power factor. Logical circuit slot is not physical electrical BIM connection. Distribution tree uses nominal voltage and supplied protection values; no starting, harmonics, fault calculation, actual installation or full-building certification. Unmet room service still consumes power. Electrical status is independent of roomServiceStatus; neither constitutes installation or whole-building approval.']};
}
export async function verifyFanConnectorPowerHandoff(raw,receipt,evidence,report){
 checkJSON(report);report=structuredClone(report);const current=await buildFanConnectorPowerHandoff(raw,receipt,evidence);if(await hashJSON(current)!==await hashJSON(report))throw new RangeError('stale or altered fan power handoff');return current;
}
