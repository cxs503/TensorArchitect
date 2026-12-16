import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeDrainageReview} from '../../dist/core/plumbing/drainage-review-package.js';
import {assessDrainageContinuity} from '../../dist/core/plumbing/drainage-flow-continuity.js';
import {assessCrossService} from '../../dist/core/hvac/cross-service-envelope.js';
const evidence=JSON.parse(readFileSync(new URL('../../docs/work-packages/WP-013/drainage-coordination-handoff-20261216.json',import.meta.url),'utf8')).integration;
function runChecks(compose,continuity,cross,evidence,check){
 const cuts=[{buildingId:'B',axis:'x',positionM:25},{buildingId:'B',axis:'x',positionM:100}];
 const source='public synthetic threshold; not code requirement';
 const receipts=(input,missing=false)=>{
  const association={projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-drain-not-a-hash'};
  const drain={association,...continuity(input.project,input.topology,input.conditions)};
  const allowances=input.project.bim.elements.filter(e=>!missing||e.id!=='D1').map(e=>({objectId:e.id,contextCurrent:true,radialAllowanceM:0,source}));
  const space={association:{...association,inputSHA256:'synthetic-space-not-a-hash'},...cross(input.project,allowances)};
  return {drain,space};
 };
 const run=(input,missing=false)=>{const {drain,space}=receipts(input,missing);return compose(input.project,drain,space,evidence.requirements,cuts)};
 const a=run(evidence.input),b=run(evidence.revisedInput),c=run(evidence.revisedInput,true);
 const row=v=>v.rows.find(r=>r.pipeId==='P3'&&r.conditionId==='peak');
 check(a.rows.length===8&&new Set(a.rows.map(r=>r.conditionId+':'+r.pipeId)).size===8,'four pipes two conditions, no duplicate demand');
 check(a.conditions.length===2&&a.conditions.every(r=>r.representedPipeCount===4),'all pipe condition coverage');
 check(row(a).potentialPairs===1&&row(a).hydraulicStatus==='capacity-exceeded','baseline hydraulic and spatial failure');
 check(row(b).declaredGapSatisfiedPairs===1&&row(b).hydraulicStatus==='capacity-exceeded','revised clearance does not clear hydraulics');
 check(Math.abs(row(b).demandM3s-.02)<1e-10&&Math.abs(row(b).capacityM3s-evidence.referenceCapacityM3s)<1e-10,'independent Manning reference retained');
 check(row(c).unresolvedPairs===1&&row(c).clearanceStatuses.includes('blocked-allowance'),'missing allowance explicit');
 check(a.files.filter(f=>f.name.endsWith('.dxf')).length===6,'four profiles plus two sections');
 check(row(a).profileFile.startsWith('profiles/')&&a.files.some(f=>f.name===row(a).profileFile),'profile reference resolves');
 check(row(a).sectionFiles.includes('sections/cross-service-section-1.dxf')&&!row(a).sectionFiles.includes('sections/cross-service-section-2.dxf'),'actual cut membership, not projection');
 check(a.files.some(f=>f.name==='clearance-pairs.csv'&&f.content.includes('capacity-exceeded')),'pair detail retained');
 check(a.files.some(f=>f.name==='pipe-review-register.csv'&&f.content.split('\r\n').length===10),'editable eight-row register');
 check(a.files.every(f=>f.name.endsWith('.csv')||f.content.includes('$INSUNITS')),'native mm DXF retained');
 check(!a.engineeringApproved&&!b.readyForConstruction&&!c.readyForConstruction,'no approval');
 const {drain,space}=receipts(evidence.input);
 let rejected=false;try{compose(evidence.input.project,drain,{...space,association:{...space.association,projectSHA256:'stale'}},evidence.requirements,cuts)}catch(e){rejected=/incompatible/.test(e.message)}check(rejected,'stale association rejected');
 rejected=false;try{compose(evidence.input.project,drain,space,evidence.requirements,[cuts[0],cuts[0]])}catch(e){rejected=/duplicate/.test(e.message)}check(rejected,'duplicate cuts rejected');
 return {a,b,c,cuts};
}
test('same-model drainage profile, mesh section and clearance review register',()=>runChecks(composeDrainageReview,assessDrainageContinuity,assessCrossService,evidence,(ok,label)=>assert.ok(ok,label)));
