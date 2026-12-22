import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewProjectedCADRoomBatch as review} from '../../dist/core/source-adapters/multilevel-cad-evidence-index.js';

// Independently authored projected-interface fixtures, not receipts of native CAD replay.
const cases=[
 {name:'office',polygon:[[0,0],[5,0],[5,4],[0,4]],seed:[2.5,2],area:20,angle:0},
 {name:'workshop',polygon:[[0,0],[8,0],[6,5],[0,5]],seed:[3,2],area:35,angle:37}
];
function fixture(c,mark='',width=1){
 const rad=c.angle*Math.PI/180,uv=([x,y])=>({uvMetres:[100+x*Math.cos(rad)-y*Math.sin(rad),200+x*Math.sin(rad)+y*Math.cos(rad)],signedDistanceMetres:0});
 const [a,b,...rest]=c.polygon;
 // Explicitly split the wall at opening endpoints; do not infer a near-line junction.
 const vertices=[a,[1,0],[1+width,0],b,...rest];
 const segments=vertices.map((p,i)=>[p,vertices[(i+1)%vertices.length]]);
 const sourceSHA256=(width===1?'a':'c').repeat(64),projectionEvidenceSHA256='b'.repeat(64),unitEvidenceSHA256=null,frameId='F';
 const entities=segments.map((_,i)=>({id:'E'+i,kind:i===1?'window':'wall',handlePath:[(i+1).toString(16).toUpperCase()],segmentIndices:[0]}));
 const value=c.area+' m²'+mark;
 return {report:{sourceSHA256,projectionEvidenceSHA256,unitEvidenceSHA256,candidateOnly:true,engineeringApproved:false,projectionEvidence:{frameId,sourceSHA256,unitEvidenceSHA256},
 records:[...segments.map((s,i)=>({type:'LINE',handlePath:entities[i].handlePath,projection:{pointsMetres:s.map(uv)}})),
 {type:'TEXT',handlePath:['FF'],text:value,projection:{anchorMetres:uv(c.seed)}}],omissions:[]},
 selection:{sourceSHA256,projectionEvidenceSHA256,unitEvidenceSHA256,frameId,levelId:'L',elevationM:0,selectionSource:'synthetic projected source interface',entities,rooms:[{id:'R',name:c.name,labelId:'T',labelPath:['FF'],sourceEntityIds:entities.map(e=>e.id)}]}};
}
for(const c of cases){
 test(c.name+': uncertain annotation cannot confirm opening association, geometry retained',()=>{
  for(const width of [1,1.5]){
   const clear=review([fixture(c,'',width)]);
   assert.equal(clear.labels[0].status,'reviewable-source-match');
   assert.equal(clear.openingRoomAssociations[0].status,'single-side-observed');
   for(const mark of ['?','？']){
    const input=fixture(c,mark,width),original=JSON.stringify(input),out=review([input]);
    assert.equal(out.labels[0].text,c.area+' m²'+mark);
    assert.equal(out.labels[0].candidateRoomId,'R');
    assert.equal(out.labels[0].status,'isolated-conflict');
    assert.ok(out.labels[0].conflicts.some(x=>x.code==='area-label-question-mark'));
    assert.equal(out.summary.reviewable,0);
    assert.equal(out.rooms[0].boundaryValid,true);
    assert.ok(Math.abs(out.rooms[0].boundaryAreaM2-c.area)<1e-8);
    assert.deepEqual(out.rooms[0].boundaryRecovery,clear.rooms[0].boundaryRecovery);
    assert.equal(out.openingRoomAssociations[0].status,'isolated-conflict');
    assert.ok(out.openingRoomAssociations[0].reasons.includes('selected-floor-room-evidence-incomplete'));
    assert.ok(Math.abs(out.openingRoomAssociations[0].finiteSourceLengthM-width)<1e-8);
    assert.equal(out.quantityEligible,false);
    assert.equal(out.engineeringApproved,false);
    assert.equal(JSON.stringify(input),original);
   }
  }
 });
 test(c.name+': source mismatch and missing boundary remain isolated',()=>{
  const stale=fixture(c);
  stale.selection.sourceSHA256='d'.repeat(64);
  assert.throws(()=>review([stale]),/source\/frame binding mismatch/);
  const missing=fixture(c,'?');
  missing.report.records.shift();
  const out=review([missing]);
  assert.equal(out.rooms[0].boundaryValid,false);
  assert.equal(out.rooms[0].boundaryAreaM2,null);
  assert.equal(out.labels[0].status,'isolated-conflict');
  assert.equal(out.quantityEligible,false);
 });
}

for(const c of cases){
 test(c.name+': name-only and conflicting area text retain independent geometry',()=>{
  for(const width of [1,1.5]){
   const clear=review([fixture(c,'',width)]);
   for(const [label,code] of [[c.name,'area-text-value-missing'],[c.area+' m² / '+(c.area+1)+' m²','area-text-value-ambiguous'],['0 m²','area-text-field-disagreement']]){
    const input=fixture(c,'',width);
    input.report.records.at(-1).text=label;
    const original=JSON.stringify(input),out=review([input]);
    assert.equal(out.rooms.length,1);
    assert.equal(out.rooms[0].boundaryValid,true);
    assert.ok(Math.abs(out.rooms[0].boundaryAreaM2-c.area)<1e-8);
    assert.deepEqual(out.rooms[0].boundaryRecovery,clear.rooms[0].boundaryRecovery);
    assert.equal(out.labels[0].text,label);
    assert.equal(out.labels[0].candidateRoomId,'R');
    assert.equal(out.labels[0].status,'isolated-conflict');
    assert.ok(out.labels[0].conflicts.some(x=>x.code===code));
    assert.equal(out.summary.reviewable,0);
    assert.equal(out.openingRoomAssociations[0].status,'isolated-conflict');
    assert.ok(Math.abs(out.openingRoomAssociations[0].finiteSourceLengthM-width)<1e-8);
    assert.equal(out.quantityEligible,false);
    assert.equal(out.engineeringApproved,false);
    assert.equal(JSON.stringify(input),original);
   }
  }
 });
 test(c.name+': missing or hidden anchor and invalid wall still fail closed',()=>{
  for(const hidden of [false,true]){
   const input=fixture(c);
   if(hidden)input.report.records.at(-1).invisible=true;else input.report.records.pop();
   const out=review([input]);
   assert.equal(out.rooms.length,0);
   assert.equal(out.excluded.some(e=>e.roomId==='R'),true);
   assert.equal(out.openingRoomAssociations[0].status,'isolated-conflict');
  }
  const input=fixture(c);input.report.records.at(-1).text=c.name;input.report.records.shift();
  const out=review([input]);assert.equal(out.rooms[0].boundaryValid,false);
  assert.equal(out.labels[0].status,'isolated-conflict');assert.equal(out.quantityEligible,false);
 });
}
