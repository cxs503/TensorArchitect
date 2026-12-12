/** One pressure/thermal run with the existing BIM adapter receipts. Fixed-state quadratic topology only. */
import {checkJSON,plain,hashJSON,text,finite} from '../production-data.js';
import {prepareCombinedAirLoop} from './combined-air-loop.js';
import {buildAirLoopThermalDuty} from './air-loop-thermal-duty.js';
import {psychrometricState,mixMoistAir} from './psychrometrics.js';
const massK=xs=>xs.reduce((s,x)=>s+x.lossK*x.specificVolumeM3PerKgDryAir**2,0);
export async function buildCombinedAirThermal(raw){
 checkJSON(raw);plain(raw,['combinedInput','coil'],'combined thermal');
 const input=structuredClone(raw.combinedInput),service=input.returnPressureInput.returnInput.roomServiceInput;
 const {pressurePa,sources}=service.supply,pressureSource=text(sources.pressurePa,'pressure source');
 const supply={temperatureC:service.supply.temperatureC,relativeHumidity:service.supply.relativeHumidity,source:[text(sources.temperatureC,'supply temperature source'),text(sources.relativeHumidity,'supply RH source')].join(' / ')};
 const room=service.rooms[0];if(!room||service.rooms.some(r=>r.temperatureC!==room.temperatureC||r.relativeHumidity!==room.relativeHumidity))throw new RangeError('uniform source return air required');
 const returnAir={temperatureC:room.temperatureC,relativeHumidity:room.relativeHumidity,source:text(room.stateSource,'return source')};
 const outdoor=input.externalPressureInput.routeInput.coilInput.outdoor;
 if(input.loopInput.internal.length!==1)throw new RangeError('one lumped internal coil required');
 const internal=input.loopInput.internal[0];plain(internal,['objectId','objectSHA256','lossK','minFlowM3S','maxFlowM3S','source'],'coil resistance without manual mixed volume');
 const air=psychrometricState(service.supply);
 // Preparation validates existing BIM sources. The temporary volume is not used in any loop solve.
 internal.specificVolumeM3PerKgDryAir=air.specificVolumeM3PerKgDryAir;
 const prepared=await prepareCombinedAirLoop(input),x=prepared.loopInput;
 // For passive equal-pressure quadratic parallel paths, the dry-mass split is independent of total flow.
 const ke=massK(x.outdoor)+massK(x.exhaust),kr=massK(x.recirculation);
 if(!(Number.isFinite(ke)&&Number.isFinite(kr)&&ke>0&&kr>0))throw new RangeError('positive passive resistance required');
 const fraction=Math.sqrt(kr)/(Math.sqrt(kr)+Math.sqrt(ke));
 const stream=(a,m)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,dryAirKgS:m,sources:{temperatureC:a.source,relativeHumidity:a.source,dryAirKgS:'normalized passive quadratic dry-air split'}});
 const mixed=mixMoistAir({pressurePa,sources:{pressurePa:pressureSource},streams:[stream(outdoor,fraction),stream(returnAir,1-fraction)]});
 x.internal[0].specificVolumeM3PerKgDryAir=finite(mixed.outlet.specificVolumeM3PerKgDryAir,'mixed specific volume',.3,2);
 const thermal=await buildAirLoopThermalDuty({loopInput:x,pressurePa,pressureSource,supply,returnAir,outdoor,coil:raw.coil});
 const result=await prepared.attach(thermal),a=result.results.association;
 if(thermal.results.conserved&&Math.abs(thermal.results.outdoorFraction-fraction)>1e-10)throw new RangeError('passive split does not match solved point');
 return {...result,toolId:'hvac.combined-air-thermal.bim',results:{...result.results,association:{...a,preparationTemplateSHA256:a.inputSHA256,thermalInputSHA256:thermal.results.association.inputSHA256,inputSHA256:await hashJSON(raw)},mixedInlet:{outdoorFraction:fraction,specificVolumeM3PerKgDryAir:x.internal[0].specificVolumeM3PerKgDryAir,externalMassK:ke,recirculationMassK:kr,basis:'equal exterior pressure, fixed quadratic passive split'}},limitations:[...result.limitations,'Mixed inlet specific volume derived from passive split, not an iterative fan/coil thermal model. No physical ports, manufacturer selection, annual operation or whole-building approval.']};
}
