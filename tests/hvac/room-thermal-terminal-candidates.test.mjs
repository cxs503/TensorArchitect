import test from 'node:test';
import assert from 'node:assert/strict';
import {assessThermalTerminal} from '../../dist/core/hvac/room-thermal-terminal-service.js';
const condition={conditionId:'summer',period:'design-hour',outdoorC:35};
const design={temperatureC:25,relativeHumidity:.5};
const identity={projectId:'synthetic',spaceId:'room-a'};
const placement={objectId:'terminal-a',systemId:'system-a'};
const at={conditionId:condition.conditionId,period:condition.period,indoorC:design.temperatureC,outdoorC:condition.outdoorC,relativeHumidity:design.relativeHumidity};
const candidate=(id,sensibleCapacityW,moistureCapacityKgS)=>({id,confirmed:true,source:'synthetic capacity sheet '+id,...at,sensibleCapacityW,moistureCapacityKgS});
const raw=(capacityCandidates)=>({confirmed:true,source:'synthetic declared catalogue',objectId:placement.objectId,kind:'vrf-cooling',...at,capacityCandidates});
const assess=(row,t,p=placement,i=identity)=>assessThermalTerminal(row,condition,design,t,p,i);
const point=(t,candidateId,currentA)=>({confirmed:true,source:'synthetic measured electrical point',scope:'vrf-indoor-terminal-only',...identity,...placement,...at,loadScope:t.loadScope,sensibleDemandW:t.sensibleDemandW,moistureDemandKgS:t.moistureDemandKgS,sensibleCapacityW:t.sensibleCapacityW,moistureCapacityKgS:t.moistureCapacityKgS,equipmentSource:t.source,candidateId,phase:'single-phase',voltageV:230,currentA,powerFactor:.8});
for(const [name,opaqueArea,windowArea,uWall,uWindow,people,otherW,solar,moisturePerPerson] of [
 ['residential',20,2,1,2,2,100,100,.00002],
 ['office',32,3,1.5,3,5,350,300,.00003]
])test(name+' independent window revision selects adequate declared capacity, not inferred power',()=>{
 // Synthetic steady sensible heat calculation, with separate explicit moisture generation.
 const room=(area)=>({spaceId:identity.spaceId,sensibleW:((opaqueArea+windowArea-area)*uWall+area*uWindow)*10+people*70+otherW+solar,moistureKgS:people*moisturePerPerson});
 const before=room(windowArea),after=room(windowArea+4),delta=4*(uWindow-uWall)*10;
 const a=before.sensibleW,b=after.sensibleW;
 assert.equal(b-a,delta);
 const lo=candidate('small',a,before.moistureKgS),hi=candidate('large',b+10,before.moistureKgS*2);
 const t=raw([hi,lo,candidate('dry-only',a-1,1),candidate('wet-short',b+100,0)]);
 const unrelated={spaceId:'room-b',sensibleW:100,moistureKgS:0};const p={objectId:'terminal-b',systemId:'system-b'},i={projectId:'synthetic',spaceId:'room-b'};
 const u={...raw([candidate('other',150,0)]),objectId:p.objectId};
 const otherBefore=assess(unrelated,u,p,i),snapshot=JSON.stringify(t),r=assess(before,t),s=assess(after,t);
 assert.equal(r.status,'candidate-room-duty');assert.equal(r.capacitySelection.selectedId,'small');assert.equal(r.sensibleCapacityW,a);assert.equal(r.moistureShortfallKgS,0);assert.equal(r.source,lo.source);
 assert.equal(s.status,'candidate-room-duty');assert.equal(s.capacitySelection.selectedId,'large');assert.equal(s.sensibleDemandW,b);assert.equal(s.sensibleCapacityW,b+10);assert.ok(!Object.hasOwn(s,'electricalPoint'));assert.equal(s.installedServiceVerified,false);assert.equal(s.wholeSystemVerified,false);
 assert.equal(s.capacitySelection.trials.find(x=>x.id==='small').status,'insufficient-capacity');
 const oldPoint=point(r,'small',.7),fresh=point(s,'large',.9);
 assert.equal(assess(before,{...t,electricalPoint:oldPoint}).electricalPoint.activeW,230*.7*.8);
 assert.equal(assess(after,{...t,electricalPoint:oldPoint}).electricalPoint.status,'blocked');
 assert.equal(assess(after,{...t,electricalPoint:{...fresh,candidateId:'small'}}).electricalPoint.issue,'stale-or-mismatched-candidate');
 assert.equal(assess(after,{...t,electricalPoint:fresh}).electricalPoint.activeW,230*.9*.8);
 assert.equal(JSON.stringify(t),snapshot);
 assert.deepEqual(assess(unrelated,u,p,i),otherBefore);
 console.log(JSON.stringify({name,beforeW:a,afterW:b,deltaW:delta,moistureKgS:before.moistureKgS,selectedBefore:r.capacitySelection.selectedId,selectedAfter:s.capacitySelection.selectedId,explicitPowerBeforeW:230*.7*.8,explicitPowerAfterW:230*.9*.8}));
});
test('explicit basis, missing load, insufficient/duplicate candidates, mixed modes and old electrical points fail closed',()=>{
 const row={spaceId:'room-a',sensibleW:800,moistureKgS:.0001},ok=candidate('ok',900,.0002),t=raw([ok]);
 const invalid=[raw([]),raw([{...ok,confirmed:false}]),raw([{...ok,outdoorC:34}]),raw([{...ok,moistureCapacityKgS:null}]),raw([candidate('small',799,.0001)]),raw([candidate('dry',900,.00009)]),raw([ok,{...ok,source:'different'}]),{...t,sensibleCapacityW:999}, {...t,kind:'radiant-heating'}, {...t,confirmed:false}];
 for(const x of invalid){const r=assess(row,x);assert.equal(r.status,'incomplete');assert.equal(r.capacitySelection.selectedId,null);assert.equal(r.availableW,null);}
 for(const r of [{...row,sensibleW:null},{...row,moistureKgS:null},{...row,sensibleW:-1},{...row,ventilation:{directExchange:{status:'blocked'}}}])assert.equal(assess(r,t).capacitySelection.selectedId,null);
 assert.equal(assess(row,t,null).capacitySelection.selectedId,null);
 const equal=[candidate('b',900,.0002),candidate('a',900,.0002),candidate('c',900,.0003)];
 assert.equal(assess(row,raw(equal)).capacitySelection.selectedId,'a');
 assert.equal(assess(row,raw(equal.reverse())).capacitySelection.selectedId,'a');
 const partial=assess(row,raw([{...ok,id:'stale',outdoorC:34},ok]));assert.equal(partial.capacitySelection.selectedId,'ok');assert.equal(partial.capacitySelection.trials.find(x=>x.id==='stale').status,'invalid-candidate');
 const legacy={...t,sensibleCapacityW:900,moistureCapacityKgS:.0002};delete legacy.capacityCandidates;
 const result=assess(row,legacy);assert.equal(result.status,'candidate-room-duty');assert.ok(!Object.hasOwn(result,'capacitySelection'));
});
