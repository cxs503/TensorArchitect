/** WP-014: declared room lighting groups into the existing distribution tree.
 * No installed connection, circuit routing, mixed phase or regulatory approval. */
import {verifyRoomDirectLighting} from './room-direct-lighting.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv,clone} from '../production-data.js';

export async function buildRoomLightingCircuitHandoff(raw){
 checkJSON(raw);plain(raw,['lightingInput','lightingReceipt','distributionInput','distributionProjectSHA256','backgroundSource','bindings'],'lighting circuit input');
 const x=clone(raw),inputSHA256=await hashJSON(x),lighting=await verifyRoomDirectLighting(x.lightingInput,x.lightingReceipt);
 if(x.distributionProjectSHA256!==lighting.association.projectSHA256)throw new RangeError('mixed lighting and distribution project versions');
 const backgroundSource=text(x.backgroundSource,'non-lighting background load declaration');
 const input=x.distributionInput;
 // Validate the full supplied topology and ratings before augmenting its loads.
 runMepSystemDesignTool('electrical.distribution-tree',input);
 const circuits=new Map(input.circuits.map(c=>[c.id,c])),loadIds=new Set(input.circuits.flatMap(c=>c.loads.map(l=>l.id)));
 const roomMap=new Map(lighting.roomRows.map(r=>[r.spaceId,r])),bindings=new Map();
 for(const b of rows(x.bindings,'room circuit bindings',500)){
  plain(b,['spaceId','circuitId','loadId','coincidentFactor','powerFactor','reactiveMode','source'],'room circuit binding');
  const spaceId=id(b.spaceId),circuitId=id(b.circuitId),loadId=id(b.loadId);
  if(!roomMap.has(spaceId)||roomMap.get(spaceId).applicability==='not-applicable'||bindings.has(spaceId))throw new RangeError('invalid or duplicate room circuit binding');
  if(!circuits.has(circuitId))throw new RangeError('unknown lighting circuit');
  if(loadIds.has(loadId))throw new RangeError('duplicate lighting or background load ID');
  loadIds.add(loadId);bindings.set(spaceId,b);
 }
 const roomRows=[];
 for(const r of lighting.roomRows){
  const b=bindings.get(r.spaceId),base={spaceId:r.spaceId,levelId:r.levelId,fixtureIds:r.fixtureIds,lightingStatus:r.status,circuitId:b?.circuitId??null,loadId:b?.loadId??null,connectedPowerW:r.connectedPowerW,realPowerW:null,reactivePowerVar:null,source:null,status:'blocked',issue:null};
  if(r.status==='declared-not-applicable'){roomRows.push({...base,status:'declared-not-applicable'});continue;}
  try{
   if(!b)throw new RangeError('missing room circuit binding');
   if(r.connectedPowerW===null||!r.fixtureIds.length)throw new RangeError('unresolved lighting connected power');
   const f=finite(b.coincidentFactor,'coincident factor',0,1),pf=finite(b.powerFactor,'power factor',Number.MIN_VALUE,1),source=text(b.source,'declared circuit and load source');
   if(!['lagging','leading'].includes(b.reactiveMode))throw new RangeError('reactive mode must be declared');
   const P=r.connectedPowerW*f,Q=P*Math.sqrt(1-pf*pf)/pf*(b.reactiveMode==='leading'?-1:1);
   if(!Number.isFinite(Q))throw new RangeError('nonfinite reactive load');
   circuits.get(b.circuitId).loads.push({id:b.loadId,name:'Lighting '+r.spaceId,installedRealPowerW:r.connectedPowerW,coincidentFactor:f,powerFactor:pf,reactiveMode:b.reactiveMode,source});
   roomRows.push({...base,realPowerW:P,reactivePowerVar:Q,source,status:'mapped-given-inputs'});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;roomRows.push({...base,issue:e.message});}
 }
 const distribution=runMepSystemDesignTool('electrical.distribution-tree',input),mapped=roomRows.filter(r=>r.status==='mapped-given-inputs');
 const blockedRoomIds=roomRows.filter(r=>r.status==='blocked').map(r=>r.spaceId);
 const complete=lighting.declaredCoverageComplete&&mapped.length>0&&!blockedRoomIds.length;
 const association={projectId:lighting.association.projectId,projectSHA256:lighting.association.projectSHA256,lightingInputSHA256:lighting.association.inputSHA256,lightingReceiptSHA256:await hashJSON(lighting),inputSHA256,backgroundSource};
 const summary={mappedRooms:mapped.length,blockedRoomIds,unsupportedSpaceIds:lighting.coverage.unsupportedSpaceIds,unassignedFixtureIds:lighting.coverage.unassignedFixtureIds,mappedConnectedPowerW:mapped.reduce((s,r)=>s+r.connectedPowerW,0),mappedRealPowerW:mapped.reduce((s,r)=>s+r.realPowerW,0),mappedReactivePowerVar:mapped.reduce((s,r)=>s+r.reactivePowerVar,0)};
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','spaceId','levelId','fixtureIds','circuitId','loadId','status','connectedPowerW','realPowerW','reactivePowerVar','source','issue'],...roomRows.map(r=>[association.projectSHA256,association.inputSHA256,r.spaceId,r.levelId,r.fixtureIds.join(';'),r.circuitId,r.loadId,r.status,r.connectedPowerW,r.realPowerW,r.reactivePowerVar,safe(r.source),safe(r.issue)])]);
 return {schema:'tensorarchitect.room-lighting-circuit-handoff/1',association,roomRows,summary,distribution,declaredCircuitCoverageComplete:complete,conditionalChecksPassed:complete&&distribution.status==='calculated',diagnosticSubsetOnly:!complete,wholeBuildingElectricalVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,files:[{name:'room-lighting-circuits.csv',mime:'text/csv',content}],limitations:['One declared lighting group per room on one circuit; background loads explicitly declared disjoint, not independently verified. All circuits use one supplied single-phase or balanced three-phase voltage basis. Provided factors, ratings and prospective short-circuit current are not independently qualified. No installed cable mapping, exact load flow, mixed phase, harmonics, selectivity, energy metering or regulatory approval. Incomplete coverage produces a diagnostic subset only.']};
}
export async function verifyRoomLightingCircuitHandoff(raw,receipt){checkJSON(receipt);const current=await buildRoomLightingCircuitHandoff(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered lighting circuit receipt');return current;}
