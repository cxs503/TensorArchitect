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

const bound=(levelId,spaceId,role,areaM2,amount,wallId,side='left')=>({...line(levelId,spaceId,role,areaM2,amount),...(wallId?{wallId,side}:{}),measurementSource:'synthetic-measurement-'+spaceId,rate:amount===null?null:{value:areaM2?amount/areaM2:0,source:'synthetic-quote',region:'synthetic',date:'2027-01-01'}});
const obj=(p,id,role,spaceId)=>p.objectComparison.rows.find(r=>r.objectId===id&&r.role===role&&r.spaceId===spaceId);
test('native identity separates replacement from equal aggregate; independent floor unchanged',()=>{
 const a=stage('G',[bound('G','A','floor',20,200),bound('G','A','wall',9,90,'W1'),bound('G','A','wall',8,80,'W2')]);
 const b=stage('G',[bound('G','A','wall',8,80,'W3'),bound('G','A','wall',9,90,'W1'),bound('G','A','floor',20,200)]);
 const c=stage('U',[bound('U','B','floor',32,320),bound('U','B','ceiling',32,null)]);
 const groups=[{kind:'room',levelId:'G',roomIds:['A'],previous:a,current:b},{kind:'room',levelId:'U',roomIds:['B'],previous:c,current:c}];
 const original=JSON.stringify(groups),p=review(groups);
 assert.equal(p.comparison.fullyPricedRowsDelta,0);
 assert.equal(obj(p,'W2','wall','A').after.status,'absent');assert.equal(obj(p,'W3','wall','A').before.status,'absent');
 assert.equal(obj(p,'W2','wall','A').fullyPricedDelta,null);assert.equal(obj(p,'W3','wall','A').fullyPricedDelta,null);
 assert.equal(obj(p,'W1','wall','A').fullyPricedDelta,0);
 assert.equal(obj(p,'W1','wall','A').before.lines[0].rate.source,'synthetic-quote');
 assert.equal(obj(p,'B','ceiling','B').after.status,'missing-price');
 assert.equal(p.levels[1].objectComparison.fullyPricedObjectsDelta,0);
 assert.equal(p.objectComparison.fullyPricedObjectCount,3);assert.equal(p.objectComparison.excludedObjectCount,3);
 assert.equal(JSON.stringify(groups),original);
});
test('three-floor joint and independent comparison keeps native side, missing identity, duplicate and coverage separate',()=>{
 const a=stage('L0',[bound('L0','X','wall',12,120,'SH','left'),bound('L0','Y','wall',12,120,'SH','right')],false);
 const b=stage('L0',[bound('L0','Y','wall',12,120,'SH','right'),bound('L0','X','wall',14,140,'SH','left')]);
 const c=stage('L1',[bound('L1','Z','wall',6,60,'K'),bound('L1','Z','wall',6,60,'K'),line('L1','Z','wall',2,20),bound('L1','Z','floor',14,140)]);
 const d=stage('L1',[bound('L1','Z','wall',12,120,'K'),line('L1','Z','wall',2,20),bound('L1','Z','floor',16,160)]);
 const e=stage('L2',[bound('L2','T','floor',40,400)]);
 const p=review([{kind:'joint',levelId:'L0',roomIds:['X','Y'],previous:a,current:b},{kind:'room',levelId:'L1',roomIds:['Z'],previous:c,current:d},{kind:'room',levelId:'L2',roomIds:['T'],previous:e,current:e}]);
 assert.equal(obj(p,'SH','wall','X').side,'left');assert.equal(obj(p,'SH','wall','Y').side,'right');
 assert.equal(obj(p,'SH','wall','X').before.status,'excluded-coverage');assert.equal(obj(p,'SH','wall','X').fullyPricedDelta,null);
 assert.equal(obj(p,'K','wall','Z').before.status,'ambiguous-identity');assert.equal(obj(p,'K','wall','Z').before.lines.length,2);
 assert.equal(obj(p,'K','wall','Z').fullyPricedDelta,null);assert.equal(p.objectComparison.unboundRows.length,2);
 assert.equal(obj(p,'Z','floor','Z').fullyPricedDelta,20);assert.equal(p.objectComparison.fullyPricedObjectsDelta,20);
 assert.equal(p.levels[2].objectComparison.fullyPricedObjectsDelta,0);
});
test('unknown measurement role is rejected rather than omitted from comparison',()=>{
 const a=stage('L',[bound('L','A','unsupported',3,30,'W')]);
 assert.throws(()=>review([{kind:'room',levelId:'L',roomIds:['A'],previous:a,current:a}]),/Invalid grouped price review line/);
});
