import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStagedFireWaterStorage as solve} from '../../dist/core/fire/staged-water-storage.js';
const stage=(durationS,demandMlS,guaranteedRefillMlS=0)=>({durationS,demandMlS,guaranteedRefillMlS,demandSource:'synthetic required flow',refillSource:'synthetic guaranteed flow'});
const fixture=(stages,initialMl=100,capacityMl=100,maxDeliveryMlS=100)=>({basis:'usable-water-explicit-guaranteed-refill',capacityMl,initialMl,maxDeliveryMlS,storageSource:'synthetic usable storage',deliverySource:'synthetic delivery limit',stages});
let maxTimeError=0;
function timeNear(a,b){if(b===null){assert.equal(a,null);return;}assert.notEqual(a,null);const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxTimeError=Math.max(e,maxTimeError);assert.ok(e<=1e-10,`${a} vs ${b}`);}
function balance(r){assert.equal(r.balanced,true);assert.equal(r.residualMl,0);assert.equal(r.demandResidualMl,0);assert.ok(r.rows.every(s=>s.residualMl===0));}
test('synthetic staged fire demand, guaranteed refill and flow/storage limits are separate',()=>{
  // 20 m³ initially; 20 L/s demand and 5 L/s guaranteed refill for 1000 s.
  // Then 30 L/s demand with 25 L/s delivery limit, 5 L/s refill for 500 s.
  const r=solve(fixture([stage(1000,20000,5000),stage(500,30000,5000)],20e6,25e6,25000));
  assert.equal(r.rows[0].endMl,5e6);assert.equal(r.firstFlowShortfallS,1000);assert.equal(r.firstStorageShortfallS,1250);
  assert.equal(r.totalDemandMl,35e6);assert.equal(r.totalRefillMl,7.5e6);assert.equal(r.totalDeliveredMl,27.5e6);
  assert.equal(r.totalFlowShortfallMl,2.5e6);assert.equal(r.totalStorageShortfallMl,5e6);assert.equal(r.finalMl,0);
  assert.equal(r.serviceComplete,false);assert.equal(r.engineeringApproved,false);balance(r);
  console.log('synthetic mL ledger',JSON.stringify({demand:r.totalDemandMl,refill:r.totalRefillMl,delivered:r.totalDeliveredMl,flowShortfall:r.totalFlowShortfallMl,storageShortfall:r.totalStorageShortfallMl,firstFlowShortfallS:r.firstFlowShortfallS,firstStorageShortfallS:r.firstStorageShortfallS,residualMl:r.residualMl}));
});
test('exact depletion, fractional shortfall time, refill after exhaustion and overflow',()=>{
  const exact=solve(fixture([stage(10,11,1)],100));assert.equal(exact.finalMl,0);assert.equal(exact.serviceComplete,true);assert.equal(exact.firstShortfallS,null);balance(exact);
  const r=solve(fixture([stage(10,11,1),stage(2,7,4),stage(10,0,20),stage(1,10,0)],99));
  assert.equal(r.firstShortfallS,9.9);assert.equal(r.rows[0].storageShortfallMl,1);assert.equal(r.rows[1].storageShortfallMl,6);assert.equal(r.rows[2].spillMl,100);assert.equal(r.finalMl,90);balance(r);
  const noTank=solve(fixture([stage(5,7,7)],0,0));assert.equal(noTank.serviceComplete,true);balance(noTank);
  const idle=solve(fixture([stage(5,0,10)],0,0,0));assert.equal(idle.totalSpillMl,50);assert.equal(idle.serviceComplete,true);balance(idle);
});
test('300 independent one-second reference simulations',()=>{
  let seed=735194;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;};
  let complete=0,overflow=0,flowLimited=0,storageLimited=0;
  for(let k=0;k<300;k++){
    const capacity=rand(601),initial=rand(capacity+1),limit=rand(51),ss=Array.from({length:1+rand(10)},()=>stage(1+rand(30),rand(71),rand(71)));
    const r=solve(fixture(ss,initial,capacity,limit));let tank=initial,t=0,first=null,firstFlow=null,firstStorage=null;
    let demand=0,refill=0,delivered=0,spill=0,flow=0,empty=0;
    for(let j=0;j<ss.length;j++){
      const s=ss[j];let d=0,f=0,e=0,o=0;
      for(let step=0;step<s.durationS;step++,t++){
        // Independent discrete recurrence; every second account for limited outlet,
        // concurrent inlet, then excess. Constant interval flow makes this exact at integer endpoints.
        const permitted=s.demandMlS>limit?limit:s.demandMlS;
        const missingRate=s.demandMlS-permitted;
        if(missingRate>0&&firstFlow===null)firstFlow=t;
        const available=tank+s.guaranteedRefillMlS;
        const sent=available<permitted?available:permitted;
        if(sent<permitted&&firstStorage===null)firstStorage=t+tank/(permitted-s.guaranteedRefillMlS);
        if(first===null){if(missingRate>0)first=t;else if(sent<permitted)first=t+tank/(permitted-s.guaranteedRefillMlS);}
        tank=available-sent;const excess=tank>capacity?tank-capacity:0;tank-=excess;
        d+=sent;f+=missingRate;e+=permitted-sent;o+=excess;demand+=s.demandMlS;refill+=s.guaranteedRefillMlS;
      }
      delivered+=d;flow+=f;empty+=e;spill+=o;
      assert.deepEqual([r.rows[j].endMl,r.rows[j].deliveredMl,r.rows[j].flowShortfallMl,r.rows[j].storageShortfallMl,r.rows[j].spillMl],[tank,d,f,e,o]);
    }
    assert.deepEqual([r.finalMl,r.totalDemandMl,r.totalRefillMl,r.totalDeliveredMl,r.totalFlowShortfallMl,r.totalStorageShortfallMl,r.totalSpillMl],[tank,demand,refill,delivered,flow,empty,spill]);
    timeNear(r.firstShortfallS,first);timeNear(r.firstFlowShortfallS,firstFlow);timeNear(r.firstStorageShortfallS,firstStorage);balance(r);
    assert.equal(r.serviceComplete,flow+empty===0);if(r.serviceComplete)complete++;if(spill>0)overflow++;if(flow>0)flowLimited++;if(empty>0)storageLimited++;
  }
  console.log(`independent cases=300 complete=${complete} overflow=${overflow} flowLimited=${flowLimited} storageLimited=${storageLimited} maxTimeError=${maxTimeError}`);
});
test('maximum supported sequence retains exact integer ledger and one mL shortage',()=>{
  const ss=Array.from({length:10000},()=>stage(86400,1e6,1e6));ss[0]=stage(1,1e6,999999);
  const r=solve(fixture(ss,0,1e12,1e6));assert.equal(r.totalShortfallMl,1);assert.equal(r.totalStorageShortfallMl,1);assert.equal(r.totalFlowShortfallMl,0);assert.equal(r.firstShortfallS,0);assert.equal(r.serviceComplete,false);balance(r);assert.ok(Number.isSafeInteger(r.totalDemandMl));
});
test('reject implicit credit, missing provenance, fractional/unsafe input and accessors',()=>{
  const bad=[r=>r.basis='unknown',r=>r.capacityMl=-1,r=>r.capacityMl=1e12+1,r=>r.initialMl=101,r=>r.initialMl=.5,r=>r.maxDeliveryMlS=1e6+1,r=>r.maxDeliveryMlS=NaN,r=>r.storageSource='',r=>r.deliverySource='\n',r=>r.stages=[],r=>r.stages[0].durationS=0,r=>r.stages[0].durationS=86401,r=>r.stages[0].durationS=.5,r=>r.stages[0].demandMlS=-1,r=>r.stages[0].demandMlS='1',r=>r.stages[0].guaranteedRefillMlS=Infinity,r=>r.stages[0].guaranteedRefillMlS=.5,r=>delete r.stages[0].guaranteedRefillMlS,r=>delete r.stages[0].refillSource,r=>r.stages[0].demandSource=' ',r=>r.stages[0].extra=true,r=>delete r.stages[0],r=>Object.defineProperty(r.stages[0],'demandMlS',{get:()=>2}),r=>Object.defineProperty(r.stages,'0',{get:()=>stage(1,1)}),r=>r.extra=true];
  for(const mutate of bad){const r=fixture([stage(1,1)]);mutate(r);assert.throws(()=>solve(r));}console.log('invalid inputs rejected='+bad.length);
});
