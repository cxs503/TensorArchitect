/** Compose all current source-bound duct adapters without intermediate loop solves. */
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {prepareSupplyLoopAdapter} from './supply-loop-adapter.js';
import {prepareReturnLoopAdapter} from './return-loop-adapter.js';
import {prepareExternalLoopAdapter} from './external-loop-adapter.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
const withoutProject=({project,...rest})=>rest;
export async function prepareCombinedAirLoop(raw){
 checkJSON(raw);plain(raw,['returnPressureInput','externalPressureInput','loopInput','passivePathSource'],'combined loop');
 const ri=raw.returnPressureInput.returnInput,ei=raw.externalPressureInput.routeInput;
 if(await hashJSON(ri)!==await hashJSON(ei.returnInput))throw new RangeError('return and external route must share identical source input');
 const l=raw.loopInput;
 plain(l,['expectedProjectSHA256','topologySource','internal','recirculation','rooms'],'combined loop template');
 if(!Array.isArray(l.rooms))throw new TypeError('rooms required');
 for(const room of l.rooms)plain(room,['spaceId','minimumSupplyM3S','maximumSupplyM3S','minimumOutdoorDryAirKgS','source'],'combined room template');
 const supply=await prepareSupplyLoopAdapter({roomServiceInput:ri.roomServiceInput,loopInput:l});
 const ret=await prepareReturnLoopAdapter({returnPressureInput:raw.returnPressureInput,loopInput:withoutProject(supply.loopInput)});
 const ext=await prepareExternalLoopAdapter({externalPressureInput:raw.externalPressureInput,loopInput:withoutProject(ret.loopInput),passivePathSource:raw.passivePathSource});
 const inputSHA256=await hashJSON(raw);
 return {loopInput:ext.loopInput,async attach(solved){
 const a=solved.results.association;
 if((a.loopInputSHA256??a.inputSHA256)!==await hashJSON(ext.loopInput)||a.projectSHA256!==ext.loopInput.expectedProjectSHA256)throw new RangeError('prepared loop and solved result disagree');
 const s=supply.attach(solved),r=ret.attach(solved),e=ext.attach(solved);
 return {...solved,toolId:'hvac.combined-air-loop.bim',results:{...solved.results,association:{...solved.results.association,loopInputSHA256:solved.results.association.loopInputSHA256??solved.results.association.inputSHA256,inputSHA256},supplyAdapter:s.results.supplyAdapter,returnAdapter:r.results.returnAdapter,externalAdapter:e.results.externalAdapter},tables:[...solved.tables,s.tables.at(-1),r.tables.at(-1),e.tables.at(-1)],limitations:[...solved.limitations,'Supply K and coefficient ranges are declared, not derived from friction or independently qualified. Return and exterior coefficients are recomputed from current source geometry; reference suction, independent fan trials and prescribed exterior fraction do not drive the coupled point. Equal exterior pressure is declared, not verified. Internal and recirculation resistances remain explicit. No physical internal port verification, thermal feedback or whole-building acceptance.']};
 }};
}
export async function buildCombinedAirLoop(raw){
 const prepared=await prepareCombinedAirLoop(raw);return prepared.attach(await buildSingleFanAirLoop(prepared.loopInput));
}
