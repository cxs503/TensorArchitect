import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review,measureAuthoredRoomWallFinishBudget as measure} from '../../dist/core/interiors/authored-room-finish-bridge.js';
const rate=value=>({value,source:'synthetic test rate',region:'synthetic',date:'2026-12-12'});
for(const name of ['orthogonal','rotated']){
 const fixture=JSON.parse(fs.readFileSync(new URL(`./fixtures/authored-room-finish/${name}.json`,import.meta.url),'utf8'));
 for(const spaceId of ['R0','R1']){
  async function setup(){const p=structuredClone(fixture);const o={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:'synthetic reviewed room'};const b=await review(p,o);const opt={...o,currency:'CNY',bottomM:0,topM:2.5,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:'synthetic reviewed selection',rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:.08,end:.08,head:.08,sill:0},source:'synthetic explicit 80mm reveal'}]:[]})))};return {p,o,opt};}
  test(`${name} ${spaceId}: geometry snapshot binds to original digest`,async()=>{const {p,opt}=await setup();const expected=await measure(p,opt);const pending=measure(p,opt);p.bim.types.find(t=>t.id==='DOOR').parameters.width=1.3;const result=await pending;assert.equal(result.openingDeductionM2,expected.openingDeductionM2);assert.deepEqual(result,expected);assert.notEqual(await hashJSON(p),opt.expectedProjectSHA256);await assert.rejects(measure(p,opt),/stale/);});
  test(`${name} ${spaceId}: nested rate and finish band snapshot`,async()=>{const {p,opt}=await setup();const expected=await measure(p,opt);const pending=measure(p,opt);opt.selections.find(s=>s.wallId==='SHARED').rates.wall.value=100;opt.topM=2.4;assert.deepEqual(await pending,expected);assert.notEqual((await measure(p,opt)).selectedRoomWallScopeTotal,expected.selectedRoomWallScopeTotal);});
  test(`${name} ${spaceId}: boundary provenance snapshot`,async()=>{const {p,o}=await setup();const expected=await review(p,o);const pending=review(p,o);o.selectionSource='changed after invocation';assert.deepEqual(await pending,expected);});
 }
}
