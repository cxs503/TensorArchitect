import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './room-fan-service-delivery.test.mjs';
import {buildRoomFanCoilDelivery as solve} from '../../dist/core/hvac/room-fan-coil-delivery.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
const S='Public synthetic condition and capacity envelopes, not manufacturer data';
const candidate=(id,c,r,w)=>({id,fanObjectId:'fan',maximumCoolingW:c,maximumReheatW:r,maximumCondensateKgS:w,source:S});
export async function input(){
 const roomServiceInput=await fixture(),f=roomServiceInput.fanInput,q=[.105,.11],common=5*(q[0]+q[1])**2;
 // Independently constructed balanced condition: fixed 1 Pa and known branch flows.
 f.fan.curve=[{flowM3S:0,totalPressurePa:1,totalEfficiency:.5},{flowM3S:1,totalPressurePa:1,totalEfficiency:.5}];
 for(let i=0;i<2;i++)f.terminals[i].lossK=(1-common)/q[i]**2-f.ducts[i+1].lossK;
 return {roomServiceInput,outdoor:{temperatureC:32,relativeHumidity:.65,source:S},outdoorFraction:.35,outdoorFractionSource:S,roomOutdoorLimits:roomServiceInput.rooms.map(r=>({spaceId:r.spaceId,minimumOutdoorDryAirKgS:.025,source:S})),minimumCoilTemperatureC:0,minimumCoilTemperatureSource:S,capacityCandidates:[candidate('ample',100000,100000,1),candidate('small',100,100,.00001)]};
}
const pressure=101325,eps=.621945,cp=1006,cv=1860,hfg=2501000,cl=4180;
const sat=t=>610.94*Math.exp(17.625*t/(243.04+t));
const state=(t,rh)=>{const pv=rh*sat(t),w=eps*pv/(pressure-pv);return {w,h:cp*t+w*(hfg+cv*t),v:287.055*(t+273.15)/(pressure-pv)};};
let maxRelativeError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1e-8,Math.abs(b));maxRelativeError=Math.max(maxRelativeError,e);assert.ok(e<=1e-7,a+' != '+b);}
test('independent mass, moisture, enthalpy, dewpoint and condensate balances',async()=>{
 for(let i=0;i<16;i++){
  const x=await input();x.outdoorFraction=i===0?0:i===15?1:.1+i*.05;x.outdoor.temperatureC=30+i*.2;x.outdoor.relativeHumidity=.55+i*.008;x.roomOutdoorLimits.forEach(v=>v.minimumOutdoorDryAirKgS=0);
  x.roomServiceInput.rooms[1].temperatureC=27;
  const y=await solve(x),d=y.results.duty;assert.equal(y.status,'calculated');assert.equal(d.stateMatches,true);assert.equal(d.balanced,true);
  const s=state(14,.65),a=state(26,.55),b=state(27,.55),o=state(x.outdoor.temperatureC,x.outdoor.relativeHumidity),f=x.outdoorFraction,m=.215/s.v,wr=(.105*a.w+.11*b.w)/.215,hr=(.105*a.h+.11*b.h)/.215,w=f*o.w+(1-f)*wr,h=f*o.h+(1-f)*hr,pv=pressure*s.w/(eps+s.w),l=Math.log(pv/610.94),tc=243.04*l/(17.625-l),cond=m*(w-s.w),hc=cp*tc+s.w*(hfg+cv*tc),cool=m*(h-hc)-cond*cl*tc,reheat=m*(cp+cv*s.w)*(14-tc);
  near(d.m,m);near(d.outdoorDryAirKgS,m*f);near(d.returnAir.humidityRatio,wr);near(d.mixedAir.humidityRatio,w);near(d.mixedAir.enthalpyJPerKgDryAir,h);near(d.coil.coilTemperatureC,tc);near(d.coil.condensateKgS,cond);near(d.coil.coolingW,cool);near(d.coil.reheatW,reheat);assert.equal(y.results.trials[0].status,'pass-given-inputs');assert.equal(y.results.trials[1].status,'not-demonstrated');
 }
 console.log('independent coil',JSON.stringify({cases:16,maxRelativeError}));
});
test('insufficient outdoor air, capacity and unreachable coil state cannot pass',async()=>{
 let x=await input();x.outdoorFraction=.01;let y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.roomRows[0].status,'not-demonstrated');
 x=await input();x.capacityCandidates.shift();y=await solve(x);assert.equal(y.status,'requires-correction');
 x=await input();x.minimumCoilTemperatureC=13;y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.duty.stateMatches,false);
 x=await input();x.outdoorFraction=1;x.outdoor.relativeHumidity=.01;y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.duty.coil.reason,'humidification-required');
 x=await input();x.minimumCoilTemperatureC=60;y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.duty,null);
});
test('explicit sources, room limits, current BIM identity and candidate identity gates',async()=>{
 const bad=[x=>x.outdoor.source='',x=>x.outdoorFractionSource='',x=>x.outdoorFraction=1.1,x=>x.outdoor.relativeHumidity=-1,x=>x.roomOutdoorLimits.pop(),x=>x.roomOutdoorLimits[0].spaceId='unknown',x=>x.roomOutdoorLimits[0].spaceId=x.roomOutdoorLimits[1].spaceId,x=>x.roomOutdoorLimits[0].source='',x=>x.capacityCandidates=[],x=>x.capacityCandidates[0].fanObjectId='other',x=>x.capacityCandidates[1].id='ample',x=>x.capacityCandidates[0].maximumCoolingW=-1,x=>x.minimumCoilTemperatureSource='',x=>x.roomServiceInput.fanInput.expectedProjectSHA256='0'.repeat(64)];for(const m of bad){const x=await input();m(x);await assert.rejects(()=>solve(x));}console.log('invalid coil',bad.length);
});
test('same-model output, reference sheets, incomplete coverage and changed outdoor condition',async()=>{
 const x=await input(),y=await solve(x);assert.equal(y.status,'calculated');assert.equal(y.results.association.inputSHA256,await hashJSON(x));assert.equal(y.results.association.roomServiceInputSHA256,await hashJSON(x.roomServiceInput));assert.equal(y.results.uncoveredSpaceIds.length,20);assert.equal(y.results.allProjectRoomObjectsMapped,false);assert.equal(y.readyForConstruction,false);
 const sheets=createProductionSheets(y,{projectName:'Synthetic coil delivery',discipline:'hvac',taskId:'room-coil',revision:1,inputSHA256:y.results.association.inputSHA256}),files=productionSheetFiles(sheets);assert.ok(files.some(v=>v.name.endsWith('.dxf')&&v.content.includes('LINE')));assert.ok(csv(y.tables.at(-1).rows.map(r=>[r.id,r.requiredCoolingW])).includes('ample'));
 console.log('nominal coil',JSON.stringify({rows:y.results.roomRows,duty:y.results.duty,trials:y.results.trials,sheets:sheets.length,files:files.length}));
 x.outdoor.temperatureC+=1;assert.notEqual((await solve(x)).results.association.inputSHA256,y.results.association.inputSHA256);
});
