import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeGroupedFinishPriceReview as review} from '../../dist/core/cost/grouped-finish-revision.js';
const line=(levelId,spaceId,role,areaM2,amount)=>({levelId,spaceId,role,unit:'m2',areaM2,amount});
const stage=(levelId,lines,coverageComplete=true)=>({levelId,lines,coverageComplete,heightComplete:true,heightStatus:'above-target',knownSubtotal:lines.reduce((n,l)=>n+(l.amount??0),0),heightAndPriceGatedSelectedScopeTotal:null,coordinatedSelectedScopeTotal:null});
const row=(p,spaceId,role)=>p.comparison.rows.find(r=>r.spaceId===spaceId&&r.role===role);
test('two-level partial subtotal distinguishes missing price and unaffected scope',()=>{
 const a=stage('L0',[line('L0','A','floor',24,960),line('L0','A','wall',10,100)]),b=stage('L0',[line('L0','A','floor',28,1120),line('L0','A','wall',12,120)]);
 const c=stage('L1',[line('L1','B','floor',15,600),line('L1','B','ceiling',15,null)]);
 const p=review([{kind:'room',levelId:'L0',roomIds:['A'],previous:a,current:b},{kind:'room',levelId:'L1',roomIds:['B'],previous:c,current:c}]);
 assert.equal(p.knownSubtotalDelta,180);assert.equal(p.comparison.fullyPricedRowsDelta,180);assert.equal(p.comparison.fullyPricedRowCount,3);assert.equal(p.comparison.excludedRowCount,1);
 assert.equal(row(p,'B','ceiling').before.unpricedAreaM2,15);assert.equal(row(p,'B','ceiling').fullyPricedDelta,null);assert.equal(p.levels[1].comparison.fullyPricedRowsDelta,0);
});
test('joint overlap and newly priceable rows are never treated as fully priced deltas',()=>{
 const a=stage('L0',[line('L0','A','reveal',1,null),line('L0','B','wall',8,80)],false),b=stage('L0',[line('L0','A','reveal',2,20),line('L0','B','wall',8,80)]);
 const c=stage('L2',[line('L2','C','ceiling',20,null),line('L2','C','floor',20,200)]),d=stage('L2',[line('L2','C','ceiling',20,100),line('L2','C','floor',22,220)]);
 const p=review([{kind:'joint',levelId:'L0',roomIds:['A','B'],previous:a,current:b},{kind:'room',levelId:'L2',roomIds:['C'],previous:c,current:d}]);
 assert.equal(p.knownSubtotalDelta,null);assert.equal(p.comparison.fullyPricedRowsDelta,20);assert.equal(p.comparison.excludedRowCount,3);
 assert.equal(row(p,'A','reveal').before.status,'excluded-coverage');assert.equal(row(p,'A','reveal').before.knownSubtotal,null);assert.equal(row(p,'B','wall').fullyPricedDelta,null);
 assert.equal(row(p,'C','ceiling').before.status,'missing-price');assert.equal(row(p,'C','ceiling').after.status,'priced');assert.equal(row(p,'C','ceiling').fullyPricedDelta,null);
});
test('absent roles are not silently converted to zero; valid zero price is retained',()=>{
 const a=stage('L',[line('L','A','floor',3,0)]),b=stage('L',[line('L','A','floor',4,0),line('L','A','wall',5,50)]);
 const p=review([{kind:'room',levelId:'L',roomIds:['A'],previous:a,current:b}]);
 assert.equal(row(p,'A','floor').fullyPricedDelta,0);assert.equal(row(p,'A','wall').before.status,'absent');assert.equal(row(p,'A','wall').fullyPricedDelta,null);assert.equal(p.comparison.fullyPricedRowsDelta,0);
});
