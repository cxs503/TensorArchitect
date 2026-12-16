import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {drainageCoordinationCSV} from '../../dist/core/plumbing/drainage-coordination-handoff.js';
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

function parseReceivingCSV(s){
 if(!s.startsWith('\ufeff'))throw Error('BOM missing');
 const rows=[];let p=1;
 while(p<s.length){
  const row=[];
  while(true){
   if(s[p++]!=='"')throw Error('opening quote missing');
   let cell='';
   for(;;){
    if(p>=s.length)throw Error('unterminated cell');
    const c=s[p++];
    if(c!=='"'){cell+=c;continue}
    if(s[p]==='"'){cell+='"';p++;continue}
    break;
   }
   row.push(cell);
   if(s[p]===','){p++;continue}
   if(s.slice(p,p+2)!=='\r\n')throw Error('invalid row ending');
   p+=2;break;
  }
  rows.push(row);
 }
 return rows;
}
function checkReceivingArchive(before,after,receipt,make,check){
 check(before.syntheticOnly===true&&before.referenceDigestsOnly===true&&after.syntheticOnly===true&&after.referenceDigestsOnly===true,'reference-only status retained');
 check(before.files.length===10&&after.files.length===10,'complete ten-file archive');
 check(before.files.every((f,i)=>f.name===after.files[i].name&&f.mime===after.files[i].mime),'file identity and order retained');
 const old=before.files.find(f=>f.name==='clearance-pairs.csv'),fixed=after.files.find(f=>f.name===old.name);
 check(after.files.filter(f=>f.name!==old.name).every(f=>f.content===before.files.find(g=>g.name===f.name).content),'nine unaffected files byte-identical');
 check(fixed.content===make(receipt),'actual fixed producer regeneration');
 const b=parseReceivingCSV(old.content),c=parseReceivingCSV(fixed.content);
 check(b.length===9&&c.length===9&&b.every(row=>row.length===18)&&c.every(row=>row.length===18),'eight rows and 18 columns retained');
 const col=b[0].indexOf('conditionId'),pipe=b[0].indexOf('pipeId');
 check(col===4&&pipe===5,'identity columns');
 let changed=0;
 for(let i=0;i<b.length;i++)for(let j=0;j<b[i].length;j++){
  if(b[i][j]===c[i][j])continue;
  if(i===0||j!==col||b[i][j]!=="'normal"||c[i][j]!=='normal')throw Error('unexpected cell change '+i+':'+j);
  changed++;
 }
 check(changed===4,'exactly four historic condition IDs corrected');
 check(c.slice(1).every((row,i)=>row[col]===receipt.rows[i].conditionId&&row[pipe]===receipt.rows[i].pipeId),'raw receipt IDs round-trip');
 const register=parseReceivingCSV(after.files.find(f=>f.name==='pipe-review-register.csv').content),condition=register[0].indexOf('conditionId'),pipeId=register[0].indexOf('pipeId');
 const keys=new Set(register.slice(1).map(row=>JSON.stringify([row[condition],row[pipeId]])));
 check(keys.size===8&&c.slice(1).every(row=>keys.has(JSON.stringify([row[col],row[pipe]]))),'all eight corrected identities join actual pipe register');
 return changed;
}

test('versioned corrected receiving archives preserve all other artifacts and raw join identities',()=>{
 for(const variant of ['baseline','revised','missing']){
  const read=stem=>JSON.parse(readFileSync(new URL('../../docs/work-packages/WP-013/'+stem+'.'+variant+'.files.json',import.meta.url),'utf8'));
  checkReceivingArchive(read('drainage-review-package-20261216'),read('drainage-review-package-receiving-20261217'),evidence[variant],drainageCoordinationCSV,(ok,label)=>assert.ok(ok,variant+': '+label));
 }
});
