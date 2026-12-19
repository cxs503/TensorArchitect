import test from 'node:test';import assert from 'node:assert/strict';import {indexMultilevelCADEvidence as run,reviewAdmittedCADRoomFaces,reviewProjectedCADRoomBatch} from '../../dist/core/source-adapters/multilevel-cad-evidence-index.js';
const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const fixture=()=>({levels:[{id:'L1',frameId:'F1',elevationM:0},{id:'L2',frameId:'F2',elevationM:3.2}],entities:[{id:'w1',kind:'wall',levelId:'L1',frameId:'F1'},{id:'c1',kind:'column',levelId:'L1',frameId:'F1'},{id:'d1',kind:'door',levelId:'L1',frameId:'F1'},{id:'w2',kind:'wall',levelId:'L2',frameId:'F2'}],rooms:[{id:'r1',name:'Office 01',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(0,0,5,4)},sourceEntityIds:['w1','c1','d1']},{id:'r2',name:'Office 02',levelId:'L2',frameId:'F2',boundary:{closed:true,vertices:rect(0,0,5,4)},sourceEntityIds:['w2']}],labels:[{id:'a1',text:'Office 01 20m2',areaM2:20,levelId:'L1',frameId:'F1',point:[2,2],sourceEntityIds:['w1']}]});
test('two-level provenance includes wall, column and hosted door source IDs',()=>{const r=run(fixture());assert.equal(r.summary.reviewable,1);assert.deepEqual(r.labels[0].roomSourceEntityIds,['c1','d1','w1']);assert.equal(r.quantityEligible,false)});
test('duplicate room names and changed area are isolated',()=>{const x=fixture();x.rooms.push({id:'r3',name:'Office 01',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(5,0,5,4)},sourceEntityIds:['w1']});x.labels.push({id:'a2',text:'Office 01 23m2',areaM2:23,levelId:'L1',frameId:'F1',point:[7,2],sourceEntityIds:['w1']});const r=run(x);assert.equal(r.labels[1].candidateRoomId,'r3');assert.ok(r.labels[1].conflicts.some(c=>c.code==='duplicate-room-name'));assert.ok(r.labels[1].conflicts.some(c=>c.code==='area-disagreement'));assert.equal(r.summary.reviewable,0)});
test('unclosed and out-of-bounds labels are not admitted',()=>{const x=fixture();x.rooms[0].boundary={closed:false,vertices:[[0,0],[5,0],[5,4]]};x.labels[0].point=[9,9];const r=run(x);assert.equal(r.labels[0].candidateRoomId,null);assert.equal(r.rooms[0].boundaryValid,false)});
test('edit then recompute changes conflict state deterministically',()=>{const x=fixture(),a=run(x);x.labels[0].areaM2=21;const b=run(x);assert.ok(b.labels[0].conflicts.some(c=>c.code==='area-disagreement'));assert.deepEqual(run(x),b);assert.notDeepEqual(a,b)});
test('cross-level room source is isolated locally while label frame mismatch still rejects',()=>{const x=fixture();x.rooms[0].sourceEntityIds=['w2'];const r=run(x);assert.equal(r.rooms[0].sourceEvidenceStatus,'isolated-conflict');assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='room-source-level-frame-mismatch'));assert.ok(r.labels[0].conflicts.some(i=>i.code==='room-source-level-frame-mismatch'));const y=fixture();y.labels[0].frameId='F2';assert.throws(()=>run(y),/level\/frame mismatch/)});
test('coincident coordinates in another floor frame do not create false overlap',()=>{const x=fixture();const r=run(x);assert.equal(r.labels[0].conflicts.some(c=>c.code==='wrong-level-spatial-overlap'),false)});
test('label provenance cannot cite an entity from another floor frame',()=>{const x=fixture();x.labels[0].sourceEntityIds=['w2'];assert.throws(()=>run(x),/label source entity not on explicit level/)});
test('self-intersecting and zero-area closed boundaries are isolated, never matched',()=>{const x=fixture();x.rooms[0].boundary={closed:true,vertices:[[0,0],[5,4],[0,4],[5,0],[0,0]]};const r=run(x);assert.equal(r.rooms[0].boundaryValid,false);assert.ok(r.rooms[0].boundaryIssues.includes('self-intersecting-boundary'));assert.equal(r.labels[0].candidateRoomId,null);assert.equal(r.labels[0].status,'isolated-conflict')});
test('duplicate area text in one level is isolated rather than arbitrarily paired',()=>{const x=fixture();x.labels.push({...x.labels[0],id:'a2'});const r=run(x);assert.ok(r.labels.every(a=>a.conflicts.some(c=>c.code==='duplicate-area-label-text')));assert.equal(r.summary.reviewable,0)});

test('area annotation text must contain exactly one value matching its structured area field',()=>{const x=fixture();x.labels[0].text='Office 01 20,00 m²';assert.equal(run(x).labels[0].status,'reviewable-source-match');x.labels[0].text='Office 01';let r=run(x);assert.ok(r.labels[0].conflicts.some(c=>c.code==='area-text-value-missing'));x.labels[0].text='Office 01 20m2 21m2';r=run(x);assert.ok(r.labels[0].conflicts.some(c=>c.code==='area-text-value-ambiguous'));x.labels[0].text='Office 01 21m2';r=run(x);assert.ok(r.labels[0].conflicts.some(c=>c.code==='area-text-field-disagreement'))});

test('room source evidence is classified and unsupported or duplicate references stay local',()=>{const x=fixture();x.entities.push({id:'dim1',kind:'dimension',levelId:'L1',frameId:'F1'});x.rooms[0].sourceEntityIds=['w1','c1','d1','dim1','dim1'];const r=run(x);assert.deepEqual(r.rooms[0].sourceEntityCounts,{wall:1,column:1,door:1,window:0});assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='unsupported-room-source-kind'));assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='duplicate-room-source-entity'));assert.equal(r.labels[0].status,'isolated-conflict')});
test('room without an explicit wall source is not marked as reviewable evidence',()=>{const x=fixture();x.rooms[0].sourceEntityIds=['c1','d1'];const r=run(x);assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='room-wall-source-missing'));assert.equal(r.labels[0].status,'isolated-conflict')});

test('same room name on different explicit floors is not a same-floor duplicate',()=>{const x=fixture();x.rooms[1].name='Office 01';x.labels.push({id:'a2',text:'Office 01 20m2',areaM2:20,levelId:'L2',frameId:'F2',point:[2,2],sourceEntityIds:['w2']});const r=run(x);assert.equal(r.summary.reviewable,2);assert.equal(r.labels[1].candidateRoomId,'r2');assert.ok(r.rooms.every(a=>!a.duplicateName))});
test('negative and malformed area tokens never admit a matching room',()=>{for(const raw of ['-20m2','− 20m2','1e20m2','1.20.20m2','20m20','20m2extra']){const x=fixture();x.labels[0].text=raw;assert.equal(run(x).labels[0].status,'isolated-conflict',raw)}const x=fixture();x.labels[0].text='面积２０㎡';assert.equal(run(x).labels[0].status,'reviewable-source-match')});

test('large CAD offsets preserve exact rectangle area, source IDs and edit recomputation',()=>{
 for(const offset of [1e8,1e9,-1e9]){
  const x=fixture();const shift=p=>[p[0]+offset,p[1]+offset];
  for(const r of x.rooms)r.boundary.vertices=r.boundary.vertices.map(shift);
  for(const a of x.labels)a.point=shift(a.point);
  const before=JSON.stringify(x),initial=run(x);
  assert.equal(initial.rooms[0].boundaryAreaM2,20);assert.equal(initial.labels[0].status,'reviewable-source-match');
  assert.deepEqual(initial.labels[0].roomSourceEntityIds,['c1','d1','w1']);assert.equal(JSON.stringify(x),before);
  x.rooms[0].boundary.vertices=rect(0,0,6,4).map(shift);
  const stale=run(x);assert.equal(stale.rooms[0].boundaryAreaM2,24);assert.ok(stale.labels[0].conflicts.some(c=>c.code==='area-disagreement'));
  x.labels[0].areaM2=24;x.labels[0].text='Office 01 24m2';
  const revised=run(x);assert.equal(revised.labels[0].status,'reviewable-source-match');assert.deepEqual(run(x),revised);
  assert.equal(revised.quantityEligible,false);
 }
});
test('translated concave room area agrees with rectangle decomposition in both orientations',()=>{
 const x=fixture(),offset=1e9;const shift=p=>[p[0]+offset,p[1]-offset];
 const polygon=[[0,0],[6,0],[6,2],[2,2],[2,5],[0,5],[0,0]];
 x.labels[0].point=shift([1,3]);x.labels[0].areaM2=18;x.labels[0].text='Office 01 18m2';
 for(const vertices of [polygon,[...polygon].reverse()]){
  x.rooms[0].boundary.vertices=vertices.map(shift);const r=run(x);
  assert.equal(r.rooms[0].boundaryAreaM2,6*2+2*3);assert.equal(r.labels[0].status,'reviewable-source-match');
 }
});
test('large-offset shared-edge label remains ambiguous rather than assigned to either room',()=>{
 const x=fixture(),o=1e9;x.rooms[0].boundary.vertices=rect(o,o,5,4);
 x.rooms.push({id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(o+5,o,5,4)},sourceEntityIds:['w1']});
 x.labels[0].point=[o+5,o+2];const r=run(x);
 assert.equal(r.rooms[0].boundaryAreaM2,20);assert.equal(r.rooms[2].boundaryAreaM2,20);
 assert.equal(r.labels[0].candidateRoomId,null);assert.ok(r.labels[0].conflicts.some(c=>c.code==='ambiguous-room-containment'));
});
test('unrepresentable finite-coordinate polygon area is not accepted as valid geometry',()=>{
 const x=fixture();x.rooms[0].boundary.vertices=rect(0,0,1e155,1e155);const r=run(x);
 assert.equal(r.rooms[0].boundaryValid,false);assert.ok(r.rooms[0].boundaryIssues.includes('non-finite-boundary-area'));assert.equal(r.rooms[0].boundaryAreaM2,null);
});


test('same-floor overlapping rooms isolate both labels even outside shared area, then clear on boundary revision',()=>{
 const x=fixture();x.rooms.push({id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(4,0,5,4)},sourceEntityIds:['w1']});
 x.labels.push({id:'a3',text:'Office 03 20m2',areaM2:20,levelId:'L1',frameId:'F1',point:[7,2],sourceEntityIds:['w1']});
 const before=JSON.stringify(x),r=run(x);
 for(const [id,other] of [['r1','r3'],['r3','r1']]){
  const room=r.rooms.find(a=>a.roomId===id),label=r.labels.find(a=>a.candidateRoomId===id);
  assert.equal(room.sourceEvidenceStatus,'isolated-conflict');assert.ok(room.sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'&&a.otherRoomId===other));assert.equal(label.status,'isolated-conflict');assert.ok(label.conflicts.some(a=>a.code==='same-level-room-interior-overlap'&&a.otherRoomId===other));
 }
 assert.equal(JSON.stringify(x),before);
 x.rooms[2].boundary.vertices=rect(5,0,5,4);const after=run(x);assert.equal(after.summary.reviewable,2);assert.equal(after.rooms[2].boundaryAreaM2,20);assert.deepEqual(run(x),after);assert.equal(after.quantityEligible,false);
});
test('coincident same-floor interiors are conflicts with either polygon winding at large offsets',()=>{
 const x=fixture(),o=1e9;x.rooms[0].boundary.vertices=rect(o,o,5,4);x.labels[0].point=[o+2,o+2];
 for(const reverse of [false,true]){
  x.rooms[2]={id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:reverse?[...x.rooms[0].boundary.vertices].reverse():x.rooms[0].boundary.vertices},sourceEntityIds:['w1']};
  const r=run(x);assert.ok(r.rooms[0].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'));assert.ok(r.rooms[2].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'));assert.equal(r.summary.reviewable,0);
 }
});
test('strict containment and inscribed boundary vertices are isolated even without crossing edges',()=>{
 const x=fixture();
 for(const vertices of [rect(1,1,2,2),[[2.5,0],[5,2],[2.5,4],[0,2],[2.5,0]]]){
  x.rooms[2]={id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices},sourceEntityIds:['w1']};
  const r=run(x);assert.ok(r.rooms[0].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'));assert.ok(r.rooms[2].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'));
 }
});
test('proper crossing of interiors is isolated when no vertices lie strictly inside',()=>{
 const x=fixture();x.rooms[0].boundary.vertices=rect(0,1,5,2);x.labels[0].text='Office 01 10m2';x.labels[0].areaM2=10;x.labels[0].point=[1,2];
 x.rooms.push({id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(2,0,1,4)},sourceEntityIds:['w1']});
 const r=run(x);assert.ok(r.labels[0].conflicts.some(a=>a.code==='same-level-room-interior-overlap'));assert.equal(r.rooms[0].boundaryAreaM2,10);assert.equal(r.rooms[2].boundaryAreaM2,4);
});
test('adjacent edge, corner contact, concave notch and different floor do not create interior conflict',()=>{
 const x=fixture();x.levels[1].frameId='F1';x.rooms[1].frameId='F1';x.entities[3].frameId='F1';
 for(const vertices of [rect(5,0,5,4),rect(5,4,5,4),[...rect(5,0,5,4)].reverse()]){
  x.rooms[2]={id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices},sourceEntityIds:['w1']};
  const r=run(x);assert.ok(r.rooms.every(a=>!a.sourceEvidenceIssues.some(b=>b.code==='same-level-room-interior-overlap')));
 }
 x.rooms[0].boundary.vertices=[[0,0],[5,0],[5,1],[1,1],[1,4],[0,4],[0,0]];x.rooms[2].boundary.vertices=rect(1,1,4,3);
 const r=run(x);assert.ok(r.rooms.every(a=>!a.sourceEvidenceIssues.some(b=>b.code==='same-level-room-interior-overlap')));
});


test('closed void rings produce net area, preserve geometry and recompute after JSON save and reopen',()=>{
 const x=fixture();x.rooms[0].boundary.vertices=rect(0,0,6,5);
 x.rooms[0].boundary.holes=[rect(2,2,2,2)];x.labels[0].point=[1,1];
 x.labels[0].text='Office 01 26m2';x.labels[0].areaM2=26;
 const saved=JSON.stringify(x),r=run(JSON.parse(saved));
 assert.equal(r.rooms[0].grossBoundaryAreaM2,30);assert.equal(r.rooms[0].holeAreaM2,4);
 assert.equal(r.rooms[0].boundaryAreaM2,26);assert.equal(r.rooms[0].holeCount,1);
 assert.equal(r.labels[0].status,'reviewable-source-match');assert.equal(JSON.stringify(x),saved);
 const reopened=JSON.parse(saved);reopened.rooms[0].boundary.holes=[rect(2,2,3,2)];
 const stale=run(reopened);assert.equal(stale.rooms[0].boundaryAreaM2,24);
 assert.ok(stale.labels[0].conflicts.some(a=>a.code==='area-disagreement'));
 reopened.labels[0].areaM2=24;reopened.labels[0].text='Office 01 24m2';
 const revised=run(reopened);assert.equal(revised.labels[0].status,'reviewable-source-match');
 assert.deepEqual(run(JSON.parse(JSON.stringify(reopened))),revised);assert.equal(revised.quantityEligible,false);
});
test('labels in a void or on its edge cannot silently match the surrounding room',()=>{
 const x=fixture();x.rooms[0].boundary.holes=[rect(1,1,2,2)];x.labels[0].areaM2=16;x.labels[0].text='Office 01 16m2';
 x.labels[0].point=[2,2];const inside=run(x);assert.equal(inside.labels[0].candidateRoomId,null);
 assert.equal(inside.labels[0].status,'isolated-conflict');
 x.labels[0].point=[1,2];const edge=run(x);assert.equal(edge.labels[0].status,'isolated-conflict');
 assert.ok(edge.labels[0].conflicts.some(a=>a.code==='area-label-on-hole-boundary'));
});
test('void ring order and winding do not change net area, including large coordinates',()=>{
 const x=fixture(),o=1e9;const shift=p=>[p[0]+o,p[1]-o];
 const outer=rect(0,0,10,5),holes=[rect(1,1,2,2),rect(6,1,3,2)];
 x.labels[0].point=shift([.5,.5]);x.labels[0].areaM2=40;x.labels[0].text='Office 01 40m2';
 for(const reverse of [false,true]){
  const ring=a=>(reverse?[...a].reverse():a).map(shift);
  x.rooms[0].boundary.vertices=ring(outer);x.rooms[0].boundary.holes=(reverse?[...holes].reverse():holes).map(ring);
  const r=run(x);assert.equal(r.rooms[0].boundaryAreaM2,50-4-6);assert.equal(r.labels[0].status,'reviewable-source-match');
 }
});
test('invalid void topology isolates only affected room, including malformed, open, touching and nested rings',()=>{
 for(const holes of [null,[rect(4,1,2,2)],[rect(0,1,1,2)],[[[1,1],[2,1],[2,2]]],
  [rect(1,1,2,2),rect(2,1,2,2)],[rect(1,1,2,2),rect(1.5,1.5,.5,.5)],
  [rect(1,1,1,1),rect(2,1,1,1)],[[[1,1],[3,3],[1,3],[3,1],[1,1]]]]){
  const x=fixture();x.rooms[0].boundary.holes=holes;
  x.labels.push({id:'a2',text:'Office 02 20m2',areaM2:20,levelId:'L2',frameId:'F2',point:[2,2],sourceEntityIds:['w2']});
  const r=run(x);assert.equal(r.rooms[0].boundaryValid,false);assert.equal(r.rooms[0].boundaryAreaM2,null);
  assert.equal(r.rooms[0].sourceEvidenceStatus,'isolated-conflict');
  assert.equal(r.labels[0].status,'isolated-conflict');assert.equal(r.labels[1].status,'reviewable-source-match');
 }
});
test('a room occupying the void does not overlap the surrounding solid, but extending through the void edge does',()=>{
 const x=fixture();x.rooms[0].boundary.vertices=rect(0,0,6,6);x.rooms[0].boundary.holes=[rect(2,2,2,2)];
 x.labels[0].point=[1,1];x.labels[0].text='Office 01 32m2';x.labels[0].areaM2=32;
 const room={id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(2,2,2,2)},sourceEntityIds:['w1']};
 x.rooms.push(room);x.labels.push({id:'a3',text:'Office 03 4m2',areaM2:4,levelId:'L1',frameId:'F1',point:[3,3],sourceEntityIds:['w1']});
 for(const reverse of [false,true]){
  room.boundary.vertices=reverse?[...rect(2,2,2,2)].reverse():rect(2,2,2,2);
  const r=run(x);assert.equal(r.summary.reviewable,2);
  assert.equal(r.labels[1].candidateRoomId,'r3');assert.ok(r.rooms.every(a=>!a.sourceEvidenceIssues.some(b=>b.code==='same-level-room-interior-overlap')));
 }
 room.boundary.vertices=rect(2,2,3,2);x.labels[1].text='Office 03 6m2';x.labels[1].areaM2=6;
 const r=run(x);assert.ok(r.rooms[0].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'&&a.otherRoomId==='r3'));
 assert.ok(r.rooms[2].sourceEvidenceIssues.some(a=>a.code==='same-level-room-interior-overlap'&&a.otherRoomId==='r1'));
 assert.equal(r.summary.reviewable,0);
});
test('unclosed outer ring cannot be reviewable even if all source entity references are correct',()=>{
 const x=fixture();x.rooms[0].boundary.closed=false;
 const r=run(x);assert.equal(r.rooms[0].sourceEvidenceStatus,'isolated-conflict');
 assert.ok(r.rooms[0].sourceEvidenceIssues.some(a=>a.code==='room-boundary-invalid'));
});

test('single exterior boundary label cannot authorize a room match, move inside after save/reopen',()=>{
 const x=fixture();x.labels[0].point=[0,2];const a=run(x);
 assert.equal(a.labels[0].status,'isolated-conflict');assert.ok(a.labels[0].conflicts.some(c=>c.code==='area-label-on-outer-boundary'));
 const revised=JSON.parse(JSON.stringify(x));revised.labels[0].point=[1,2];
 assert.equal(run(revised).labels[0].status,'reviewable-source-match');assert.equal(run(revised).quantityEligible,false);
});
test('same floor duplicate room name blocks both room source records without relying on any label',()=>{
 const x=fixture();x.labels=[];x.rooms.push({id:'r3',name:'  OFFICE 01 ',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(6,0,5,4)},sourceEntityIds:['w1']});
 const a=run(x);for(const i of [0,2]){assert.equal(a.rooms[i].sourceEvidenceStatus,'isolated-conflict');assert.ok(a.rooms[i].sourceEvidenceIssues.some(c=>c.code==='duplicate-room-name'))}
 assert.equal(a.rooms[1].sourceEvidenceStatus,'reviewable-source-evidence');
 x.rooms[2].name='Office 03';assert.ok(run(x).rooms.every(y=>y.sourceEvidenceStatus==='reviewable-source-evidence'));
});
test('different visible labels claiming one room block both and room evidence, revision clears only after removing extra label',()=>{
 const x=fixture();x.labels.push({...x.labels[0],id:'a3',text:'Area 20m2',point:[3,2]});
 const a=run(x);assert.equal(a.summary.reviewable,0);assert.ok(a.labels.every(y=>y.conflicts.some(c=>c.code==='multiple-area-labels-for-room')));
 assert.equal(a.rooms[0].sourceEvidenceStatus,'isolated-conflict');assert.equal(a.rooms[1].sourceEvidenceStatus,'reviewable-source-evidence');
 const z=JSON.parse(JSON.stringify(x));z.labels.pop();assert.equal(run(z).summary.reviewable,1);
 assert.equal(run(z).rooms[0].sourceEvidenceStatus,'reviewable-source-evidence');
});
test('duplicate label source IDs are localized while other floor remains reviewable',()=>{
 const x=fixture();x.labels[0].sourceEntityIds=['w1','w1'];x.labels.push({id:'a2',text:'Office 02 20m2',areaM2:20,levelId:'L2',frameId:'F2',point:[2,2],sourceEntityIds:['w2']});
 const a=run(x);assert.equal(a.labels[0].status,'isolated-conflict');assert.ok(a.labels[0].conflicts.some(c=>c.code==='duplicate-label-source-entity'&&c.entityId==='w1'));assert.equal(a.labels[1].status,'reviewable-source-match');
 x.labels[0].sourceEntityIds=['w1'];assert.equal(run(x).summary.reviewable,2);
});

const bindWitnesses=(x,room,sourceId,ringIndex,ring)=>{
 const e=x.entities.find(e=>e.id===sourceId),segments=e.boundaryFaceSegmentsM??(e.boundaryFaceSegmentsM=[]);
 room.boundaryWitnesses??=[];
 for(let i=0;i<ring.length-1;i++){
  const segmentIndex=segments.length;segments.push([ring[i],ring[i+1]]);
  room.boundaryWitnesses.push({entityId:sourceId,segmentIndex,ringIndex,edgeIndex:i});
 }
};
test('legacy evidence never claims actual boundary face coverage',()=>{
 const r=run(fixture());assert.equal(r.rooms[0].boundaryWitness.status,'not-supplied');assert.equal(r.quantityEligible,false);
});
test('four synthetic floors explicitly bind outer faces and a hole without changing coordinates',()=>{
 const x=fixture();for(const i of [3,4]){
  x.levels.push({id:'L'+i,frameId:'F'+i,elevationM:(i-1)*3.2});
  x.entities.push({id:'w'+i,kind:'wall',levelId:'L'+i,frameId:'F'+i});
  x.rooms.push({id:'r'+i,name:'Office '+i,levelId:'L'+i,frameId:'F'+i,boundary:{closed:true,vertices:rect(0,0,5,4)},sourceEntityIds:['w'+i]});
 }
 x.rooms[0].boundary.holes=[rect(1,1,1,1)];x.labels[0].point=[3,2];x.labels[0].areaM2=19;x.labels[0].text='Office 01 19m2';
 for(const room of x.rooms){bindWitnesses(x,room,'w'+room.levelId.slice(1),0,room.boundary.vertices);for(const [j,hole] of (room.boundary.holes??[]).entries())bindWitnesses(x,room,'w'+room.levelId.slice(1),j+1,hole)}
 const before=JSON.stringify(x),r=run(x);assert.equal(JSON.stringify(x),before);
 assert.ok(r.rooms.every(z=>z.boundaryWitness.status==='complete-reviewable-geometry'));
 assert.equal(r.rooms[0].boundaryWitness.edges.length,8);assert.equal(r.rooms[0].boundaryAreaM2,19);
 assert.equal(r.rooms[0].boundaryWitness.edges.reduce((n,e)=>n+e.coveredLengthM,0),22);
 assert.equal(r.labels[0].status,'reviewable-source-match');assert.equal(r.engineeringApproved,false);
});
test('adjacent rooms share opposite-oriented face witnesses and finite door span completes an edge',()=>{
 const x=fixture(),a=x.rooms[0],b={id:'r3',name:'Office 03',levelId:'L1',frameId:'F1',boundary:{closed:true,vertices:rect(5,0,5,4)},sourceEntityIds:['w1','d1']};x.rooms.push(b);
 bindWitnesses(x,a,'w1',0,a.boundary.vertices);bindWitnesses(x,b,'w1',0,b.boundary.vertices);
 const w=x.entities[0],d=x.entities[2];
 w.boundaryFaceSegmentsM[1]=[[5,0],[5,1]];w.boundaryFaceSegmentsM[7]=[[5,4],[5,2]];
 d.boundaryFaceSegmentsM=[[[5,1],[5,2]]];
 for(const [room,edge] of [[a,1],[b,3]]){
  room.boundaryWitnesses=room.boundaryWitnesses.filter(q=>q.edgeIndex!==edge);
  room.boundaryWitnesses.push(...[1,7].map(segmentIndex=>({entityId:'w1',ringIndex:0,edgeIndex:edge,segmentIndex})),{entityId:'d1',ringIndex:0,edgeIndex:edge,segmentIndex:0});
 }
 const r=run(x);for(const i of [0,2]){
  assert.equal(r.rooms[i].boundaryWitness.status,'complete-reviewable-geometry');
  assert.equal(r.rooms[i].boundaryWitness.edges[i===0?1:3].coveredLengthM,4);
  assert.equal(r.rooms[i].sourceEvidenceStatus,'reviewable-source-evidence');
 }
 d.boundaryFaceSegmentsM[0]=[[5,1],[5,1.5]];
 const gap=run(x);for(const i of [0,2])assert.ok(gap.rooms[i].sourceEvidenceIssues.some(e=>e.code==='boundary-witness-uncovered-edge'));
 assert.equal(gap.rooms[1].sourceEvidenceStatus,'reviewable-source-evidence');
 const revised=JSON.parse(JSON.stringify(x));revised.entities[2].boundaryFaceSegmentsM[0]=[[5,1],[5,2]];
 assert.ok([0,2].every(i=>run(revised).rooms[i].boundaryWitness.status==='complete-reviewable-geometry'));
});
test('displaced source face, duplicate witness and wrong floor are isolated with edge and entity IDs',()=>{
 const x=fixture(),room=x.rooms[0];bindWitnesses(x,room,'w1',0,room.boundary.vertices);
 x.entities[0].boundaryFaceSegmentsM[0]=[[0,0.5],[5,0.5]];
 room.boundaryWitnesses.push({...room.boundaryWitnesses[1]},{entityId:'w2',ringIndex:0,edgeIndex:0,segmentIndex:0});
 const r=run(x),issues=r.rooms[0].sourceEvidenceIssues;
 assert.ok(issues.some(e=>e.code==='boundary-witness-segment-off-edge'&&e.entityId==='w1'&&e.edgeIndex===0));
 assert.ok(issues.some(e=>e.code==='duplicate-boundary-witness'));assert.ok(issues.some(e=>e.code==='boundary-witness-source-mismatch'&&e.entityId==='w2'));
 assert.equal(r.labels[0].status,'isolated-conflict');assert.equal(r.rooms[1].sourceEvidenceStatus,'reviewable-source-evidence');
});
test('moving a room edge invalidates stale source witnesses until the actual source geometry is revised',()=>{
 const x=fixture(),room=x.rooms[0];bindWitnesses(x,room,'w1',0,room.boundary.vertices);
 const revised=JSON.parse(JSON.stringify(x));revised.rooms[0].boundary.vertices=rect(0,0,6,4);revised.labels[0].text='Office 01 24m2';revised.labels[0].areaM2=24;
 const stale=run(revised);assert.equal(stale.rooms[0].boundaryAreaM2,24);assert.equal(stale.rooms[0].boundaryWitness.status,'isolated-conflict');
 revised.rooms[0].boundaryWitnesses=[];revised.entities[0].boundaryFaceSegmentsM=[];bindWitnesses(revised,revised.rooms[0],'w1',0,revised.rooms[0].boundary.vertices);
 const current=run(JSON.parse(JSON.stringify(revised)));assert.equal(current.rooms[0].boundaryWitness.status,'complete-reviewable-geometry');assert.equal(current.labels[0].status,'reviewable-source-match');assert.equal(current.quantityEligible,false);
});

const admittedFixture=()=>{
 const profile=rect(0,0,5,4).slice(0,-1),floor={levelId:'L1',elevation:0,translation:[6,5],room:{id:'R1',name:'Office'},sourceSHA256:'a'.repeat(64),reportSHA256:'b'.repeat(64),walls:[]};
 const report={projectionEvidenceSHA256:'c'.repeat(64),roomWallReview:{roomBoundary:{profile,holes:[]},wallRecords:[]}};
 for(let i=0;i<4;i++){
  const paths=[['A',String(i)],['B',String(i)]],line=[profile[i],profile[(i+1)%4]];
  floor.walls.push({id:'W'+i,linePaths:paths});
  report.roomWallReview.wallRecords.push({linePaths:paths,sourceLines:[{projection:{pointsMetres:line.map(uvMetres=>({uvMetres}))}}],matches:[{localSide:'outside-room-side',ringIndex:0,edgeIndex:i}]});
 }
 return {floor,report};
};
test('admitted report adapter preserves actual face path, placement and candidate-only area',()=>{
 const {floor,report}=admittedFixture(),before=JSON.stringify({floor,report});
 const q=reviewAdmittedCADRoomFaces(floor,report);
 assert.equal(q.evidence.boundaryWitness.status,'complete-reviewable-geometry');assert.equal(q.evidence.boundaryAreaM2,20);
 assert.deepEqual(q.sourceBindings[0].segmentM,[[6,5],[11,5]]);assert.deepEqual(q.sourceBindings[0].handlePath,['A','0']);
 assert.equal(q.areaLabelEvidence,'not-supplied');assert.equal(q.quantityEligible,false);assert.equal(JSON.stringify({floor,report}),before);
});
test('admitted report adapter does not invent a hole face or fill missing wall evidence',()=>{
 const {floor,report}=admittedFixture();report.roomWallReview.roomBoundary.holes=[rect(1,1,1,1).slice(0,-1)];floor.walls.pop();
 const q=reviewAdmittedCADRoomFaces(floor,report);
 assert.equal(q.evidence.boundaryAreaM2,19);assert.equal(q.evidence.boundaryWitness.status,'isolated-conflict');
 assert.ok(q.evidence.sourceEvidenceIssues.some(x=>x.code==='boundary-witness-uncovered-edge'&&x.ringIndex===1));
 assert.equal(q.sourceBindings.length,3);
});
test('reopened revised room report detects stale actual wall face instead of fitting it to room',()=>{
 const {floor,report}=JSON.parse(JSON.stringify(admittedFixture()));
 report.roomWallReview.roomBoundary.profile=rect(0,0,6,4).slice(0,-1);
 const q=reviewAdmittedCADRoomFaces(floor,report);
 assert.equal(q.evidence.boundaryAreaM2,24);assert.equal(q.evidence.boundaryWitness.status,'isolated-conflict');
 const p=report.roomWallReview.roomBoundary.profile;
 report.roomWallReview.wallRecords.forEach((w,i)=>w.sourceLines[0].projection.pointsMetres=[p[i],p[(i+1)%4]].map(uvMetres=>({uvMetres})));
 assert.equal(reviewAdmittedCADRoomFaces(floor,report).evidence.boundaryWitness.status,'complete-reviewable-geometry');
});

const finiteBatchFixture=()=>{
 const x={levels:[],entities:[],rooms:[],labels:[]};
 for(let i=1;i<=4;i++){
  const levelId='L'+i,frameId='F'+i,w='w'+i,d='d'+i,c='c'+i,n='n'+i;
  x.levels.push({id:levelId,frameId,elevationM:(i-1)*3.2});
  // One actual facade face spans both rooms. Two finite door gaps and a window are explicit.
  x.entities.push({id:w,kind:'wall',levelId,frameId,boundaryFaceSegmentsM:[[[10,0],[0,0]],[[0,0],[0,4]],[[10,0],[10,4]],[[0,4],[10,4]],[[5,0],[5,0.5]],[[5,1.5],[5,2]],[[5,3],[5,4]]]},
   {id:d,kind:'door',levelId,frameId,boundaryFaceSegmentsM:[[[5,0.5],[5,1.5]],[[5,3],[5,2]]]},
   {id:c,kind:'column',levelId,frameId,boundaryFaceSegmentsM:rect(1,1,1,1).slice(0,-1).map((a,j)=>[a,rect(1,1,1,1)[j+1]])},
   {id:n,kind:'window',levelId,frameId,boundaryFaceSegmentsM:[[[7,4],[8,4]]]});
  // Window replaces its wall face portion, not an overlay competing for it.
  x.entities.at(-4).boundaryFaceSegmentsM.splice(3,1,[[0,4],[7,4]],[[8,4],[10,4]]);
  for(const [j,left] of [true,false].entries()){
   const id=levelId+'R'+j,name='Room '+j,areaM2=left?19:20;
   x.rooms.push({id,name,levelId,frameId,boundary:{closed:true,vertices:rect(left?0:5,0,5,4),holes:left?[rect(1,1,1,1)]:[]},sourceEntityIds:left?[w,d,c]:[w,d,n],deriveBoundaryWitnesses:true});
   x.labels.push({id:id+'A',text:name+' '+areaM2+'m2',areaM2,levelId,frameId,point:[left?3:7,2],sourceEntityIds:[w]});
  }
 }
 return x;
};
test('finite original source spans support eight rooms across four levels without pre-cutting the facade',()=>{
 const x=finiteBatchFixture(),before=JSON.stringify(x),r=run(x);
 assert.equal(r.summary.reviewable,8);assert.equal(JSON.stringify(x),before);
 assert.ok(r.rooms.every(y=>y.boundaryWitness.status==='complete-reviewable-geometry'));
 assert.equal(r.rooms.reduce((a,b)=>a+b.boundaryAreaM2,0),156);
 const span=r.rooms[0].boundaryWitness.edges[0].spans[0];
 assert.deepEqual(span.sourceSegmentM,[[10,0],[0,0]]);
 assert.deepEqual(span.sourceSpan,[0.5,1]);assert.deepEqual(span.coveredSegmentM,[[5,0],[0,0]]);
 assert.equal(span.toM-span.fromM,5);assert.equal(r.quantityEligible,false);
});
test('two shared door spans retain the original line references on both neighboring rooms',()=>{
 const x=finiteBatchFixture(),r=run(x);
 for(const [i,j] of [[0,1],[1,3]]){
  const edge=r.rooms[i].boundaryWitness.edges[j];
  assert.equal(edge.coveredLengthM,4);assert.equal(edge.spans.filter(s=>s.entityId==='d1').length,2);
 }
 assert.ok(r.rooms[1].boundaryWitness.edges[2].spans.some(s=>s.entityId==='n1'));
});
test('finite gap, competing face and near noncollinear line isolate only affected rooms',()=>{
 const x=finiteBatchFixture();
 x.entities.find(e=>e.id==='d1').boundaryFaceSegmentsM[0][1][1]=1.25;
 x.entities.find(e=>e.id==='w2').boundaryFaceSegmentsM.push([[0,0],[5,0]]);
 x.entities.find(e=>e.id==='n3').boundaryFaceSegmentsM=[[[7,4.0001],[8,4.0001]]];
 const r=run(x);
 assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='boundary-witness-uncovered-edge'));
 assert.ok(r.rooms[1].sourceEvidenceIssues.some(i=>i.code==='boundary-witness-uncovered-edge'));
 assert.ok(r.rooms[2].sourceEvidenceIssues.some(i=>i.code==='derived-boundary-competing-coverage'));
 assert.ok(r.rooms[5].sourceEvidenceIssues.some(i=>i.code==='boundary-witness-uncovered-edge'));
 assert.equal(r.rooms[6].boundaryWitness.status,'complete-reviewable-geometry');assert.equal(r.rooms[7].boundaryWitness.status,'complete-reviewable-geometry');
 assert.equal(r.rooms[4].boundaryWitness.status,'complete-reviewable-geometry');
});
test('reopened explicit boundary revision invalidates stale source and recalculates after actual column edit',()=>{
 const x=JSON.parse(JSON.stringify(finiteBatchFixture()));x.rooms[0].boundary.holes=[rect(1,1,1.5,1)];
 x.labels[0].areaM2=18.5;x.labels[0].text='Room 0 18.5m2';
 const a=run(x);assert.equal(a.rooms[0].boundaryAreaM2,18.5);assert.equal(a.rooms[0].boundaryWitness.status,'isolated-conflict');
 const ring=x.rooms[0].boundary.holes[0];
 x.entities.find(e=>e.id==='c1').boundaryFaceSegmentsM=ring.slice(0,-1).map((p,j)=>[p,ring[j+1]]);
 const b=run(JSON.parse(JSON.stringify(x)));assert.equal(b.summary.reviewable,8);assert.equal(b.rooms[0].boundaryWitness.status,'complete-reviewable-geometry');
 assert.deepEqual(a.rooms[1],b.rooms[1]);assert.equal(b.engineeringApproved,false);
});
test('explicit and derived witness modes cannot be mixed and cross-floor source is rejected',()=>{
 const x=finiteBatchFixture();x.rooms[0].boundaryWitnesses=[];x.rooms[2].sourceEntityIds.push('w1');
 const r=run(x);assert.ok(r.rooms[0].sourceEvidenceIssues.some(i=>i.code==='conflicting-boundary-witness-modes'));
 assert.ok(r.rooms[2].sourceEvidenceIssues.some(i=>i.code==='room-source-level-frame-mismatch'));
 assert.equal(r.rooms[3].sourceEvidenceStatus,'reviewable-source-evidence');
});

const recoverBatch=()=>{
 const x=finiteBatchFixture();
 for(const room of x.rooms){
  room.recoverySeedM=[...x.labels.find(a=>a.id===room.id+'A').point];
  room.sourceEntityIds=x.entities.filter(e=>e.levelId===room.levelId).map(e=>e.id);
  delete room.boundary;
 }
 return x;
};
test('source-only recovery of eight rooms, long wall, two doors, window and explicit column void',()=>{
 const x=recoverBatch(),before=JSON.stringify(x),r=run(x);
 assert.equal(r.summary.reviewable,8);assert.equal(JSON.stringify(x),before);
 assert.equal(r.rooms.reduce((n,q)=>n+q.boundaryAreaM2,0),156);
 assert.ok(r.rooms.every(q=>q.boundaryRecovery.status==='candidate-only'&&q.boundaryWitness.status==='complete-reviewable-geometry'));
 assert.equal(r.rooms[0].holeAreaM2,1);assert.equal(r.rooms[1].holeAreaM2,0);
 assert.ok(r.rooms[0].boundaryRecovery.usedSourceEntityIds.includes('c1'));
 assert.ok(!r.rooms[1].boundaryRecovery.usedSourceEntityIds.includes('c1'));
 for(const q of r.rooms.slice(0,2))assert.equal(q.boundaryWitness.edges.flatMap(e=>e.spans).filter(s=>s.entityId==='d1').length,2);
 assert.equal(r.quantityEligible,false);
});
test('recovery does not fit area text and recomputes edited source column without changing other rooms',()=>{
 const x=recoverBatch(),before=run(x);
 const h=rect(1,1,1.5,1);x.entities.find(e=>e.id==='c1').boundaryFaceSegmentsM=h.slice(0,-1).map((p,j)=>[p,h[j+1]]);
 const changed=run(JSON.parse(JSON.stringify(x)));
 assert.equal(changed.rooms[0].boundaryAreaM2,18.5);
 assert.ok(changed.labels[0].conflicts.some(c=>c.code==='area-disagreement'));
 assert.deepEqual(changed.rooms[1],before.rooms[1]);
 x.labels[0].areaM2=18.5;x.labels[0].text='Room 0 18.5m2';
 assert.equal(run(x).summary.reviewable,8);
});
test('missing shared door and displaced window never get silently bridged',()=>{
 const x=recoverBatch();
 x.entities.find(e=>e.id==='d1').boundaryFaceSegmentsM[0][1][1]=1.25;
 x.entities.find(e=>e.id==='n2').boundaryFaceSegmentsM=[[[7,4.0001],[8,4.0001]]];
 const a=run(x);
 assert.equal(a.rooms[0].boundaryRecovery.status,'isolated-conflict');
 assert.equal(a.rooms[1].boundaryRecovery.status,'isolated-conflict');
 assert.equal(a.rooms[3].boundaryRecovery.status,'isolated-conflict');
 assert.equal(a.rooms[2].boundaryRecovery.status,'candidate-only');
 assert.ok(a.rooms.slice(4).every(q=>q.boundaryRecovery.status==='candidate-only'));
});
test('reject duplicate segments, wrong level, inner non-column cycle and boundary seed',()=>{
 const x=recoverBatch();
 x.entities.find(e=>e.id==='w1').boundaryFaceSegmentsM.push([[0,0],[5,0]]);
 x.rooms[2].sourceEntityIds.push('w1');
 x.entities.find(e=>e.id==='c3').kind='wall';
 x.rooms[6].recoverySeedM=[5,1];
 const a=run(x);
 assert.equal(a.rooms[0].boundaryRecovery.issue.code,'recovery-competing-source-coverage');
 assert.equal(a.rooms[2].boundaryRecovery.issue.code,'recovery-invalid-source-pool');
 assert.equal(a.rooms[4].boundaryRecovery.issue.code,'recovery-unclassified-inner-cycle');
 assert.equal(a.rooms[6].boundaryRecovery.issue.code,'recovery-seed-on-source');
 assert.equal(a.rooms[7].boundaryRecovery.status,'candidate-only');
});
test('non-rectangular source face is reconstructed without fabricated edge or area input',()=>{
 const x=recoverBatch(),room=x.rooms[0],levelId=room.levelId,frameId=room.frameId;
 const ring=[[0,0],[6,0],[6,2],[3,2],[3,4],[0,4],[0,0]];
 x.entities.push({id:'concave',kind:'wall',levelId,frameId,boundaryFaceSegmentsM:ring.slice(0,-1).map((p,i)=>[p,ring[i+1]])});
 room.sourceEntityIds=['concave'];room.recoverySeedM=[1,1];x.rooms.splice(1,1);x.labels.splice(1,1);
 x.labels[0].point=[1,1];x.labels[0].areaM2=18;x.labels[0].text='Room 0 18m2';
 const a=run(x);assert.equal(a.rooms[0].boundaryAreaM2,18);assert.equal(a.rooms[0].boundaryRecovery.status,'candidate-only');assert.equal(a.rooms[0].boundaryWitness.edges.length,6);
});
test('unwitnessed crossing and an isolated interior source edge are not accepted as a clean room',()=>{
 const x=recoverBatch();
 x.entities.push({id:'inside',kind:'wall',levelId:'L1',frameId:'F1',boundaryFaceSegmentsM:[[[2.5,1],[4,1]]]});
 x.rooms[0].sourceEntityIds.push('inside');
 x.entities.push({id:'cross',kind:'wall',levelId:'L2',frameId:'F2',boundaryFaceSegmentsM:[[[2.75,-1],[2.75,5]]]});
 x.rooms[2].sourceEntityIds.push('cross');
 const a=run(x);
 assert.equal(a.rooms[0].boundaryRecovery.issue.code,'recovery-unused-interior-edge');
 assert.equal(a.rooms[2].boundaryRecovery.issue.code,'recovery-unwitnessed-crossing');
 assert.equal(a.rooms[1].boundaryRecovery.status,'candidate-only');
});
test('manual boundary and recovery request cannot both be used',()=>{
 const x=recoverBatch();x.rooms[0].boundary={closed:true,vertices:rect(0,0,5,4)};
 assert.equal(run(x).rooms[0].boundaryRecovery.issue.code,'recovery-invalid-or-competing-input');
});

const projectedFixture=()=>{
 const input=recoverBatch();
 return input.levels.map((l,j)=>{
  const sourceSHA256=(j+1).toString().repeat(64),projectionEvidenceSHA256=(j+5).toString().repeat(64),unitEvidenceSHA256=null;
  let next=1;const path=()=>[(next++).toString(16).toUpperCase()];
  const proj=p=>({uvMetres:[...p],signedDistanceMetres:0});
  const records=[],entities=[],map=new Map();
  for(const e of input.entities.filter(e=>e.levelId===l.id)){
   const ids=[];
   e.boundaryFaceSegmentsM.forEach((seg,i)=>{
    const handlePath=path(),id=e.id+'-'+i;
    records.push({handlePath,type:'LINE',projection:{pointsMetres:seg.map(proj)}});
    entities.push({id,kind:e.kind,handlePath,segmentIndices:[0]});ids.push(id);
   });map.set(e.id,ids);
  }
  const rooms=input.rooms.filter(r=>r.levelId===l.id).map(r=>{
   const a=input.labels.find(a=>a.id===r.id+'A'),labelPath=path();
   records.push({handlePath:labelPath,type:'TEXT',text:a.text,projection:{anchorMetres:proj(a.point)}});
   return {id:r.id,name:r.name,labelId:a.id,labelPath,sourceEntityIds:r.sourceEntityIds.flatMap(id=>map.get(id))};
  });
  return {report:{sourceSHA256,projectionEvidenceSHA256,unitEvidenceSHA256,candidateOnly:true,engineeringApproved:false,
    projectionEvidence:{frameId:l.frameId,sourceSHA256,unitEvidenceSHA256},records,omissions:[]},
    selection:{levelId:l.id,frameId:l.frameId,elevationM:l.elevationM,sourceSHA256,projectionEvidenceSHA256,unitEvidenceSHA256,
     selectionSource:'synthetic explicit source selection',entities,rooms}};
 });
};
test('projected spatial record bridge recovers four floors from native LINEs and actual text anchors',()=>{
 const x=projectedFixture(),before=JSON.stringify(x),a=reviewProjectedCADRoomBatch(x);
 assert.equal(a.summary.reviewable,8);assert.equal(a.selectedRoomCount,8);
 assert.equal(a.rooms.reduce((n,r)=>n+r.boundaryAreaM2,0),156);
 assert.equal(a.excluded.length,0);assert.equal(a.sourceReplayVerified,false);
 assert.equal(a.engineeringApproved,false);assert.equal(a.quantityEligible,false);assert.equal(JSON.stringify(x),before);
 assert.ok(a.sourceBindings.some(b=>b.kind==='door'&&b.segments[0].nativeSegmentIndex===0));
});
test('source bridge rejects stale digest, wrong frame and duplicate physical source selection',()=>{
 const x=projectedFixture();x[0].selection.sourceSHA256='0'.repeat(64);
 assert.throws(()=>reviewProjectedCADRoomBatch(x),/source\/frame binding mismatch/);
 const y=projectedFixture();y[0].selection.frameId='wrong';
 assert.throws(()=>reviewProjectedCADRoomBatch(y),/source\/frame binding mismatch/);
 const z=projectedFixture();z[0].selection.entities.push({...z[0].selection.entities[0],id:'duplicate-native'});
 assert.throws(()=>reviewProjectedCADRoomBatch(z),/duplicate selected native segment/);
});
test('hidden, omitted or shifted native spans cannot be silently used; other floors continue',()=>{
 const x=projectedFixture(),f=x[0],door=f.selection.entities.find(e=>e.kind==='door');
 const rec=f.report.records.find(q=>JSON.stringify(q.handlePath)===JSON.stringify(door.handlePath));rec.hiddenOrUnresolvedDisplay=true;
 const a=reviewProjectedCADRoomBatch(x);assert.equal(a.excluded.length,1);
 assert.equal(a.rooms[0].sourceEvidenceStatus,'isolated-conflict');assert.equal(a.rooms[1].sourceEvidenceStatus,'isolated-conflict');
 assert.ok(a.rooms.slice(2).every(q=>q.boundaryRecovery.status==='candidate-only'));
 const y=projectedFixture(),g=y[0],w=g.selection.entities.find(e=>e.kind==='window');
 g.report.omissions.push({handlePath:w.handlePath,reason:'synthetic omission'});
 assert.equal(reviewProjectedCADRoomBatch(y).excluded.length,1);
 const z=projectedFixture(),h=z[0],v=h.selection.entities.find(e=>e.kind==='window');
 h.report.records.find(q=>JSON.stringify(q.handlePath)===JSON.stringify(v.handlePath)).projection.pointsMetres[0].uvMetres[1]+=0.0001;
 assert.equal(reviewProjectedCADRoomBatch(z).rooms[1].boundaryRecovery.status,'isolated-conflict');
});
test('projected text anchor and area are actual report values, not supplied candidate geometry',()=>{
 const x=projectedFixture(),f=x[0],room=f.selection.rooms[0];
 const q=f.report.records.find(v=>JSON.stringify(v.handlePath)===JSON.stringify(room.labelPath));
 q.text='Room 0 999m2';
 const a=reviewProjectedCADRoomBatch(x);assert.equal(a.rooms[0].boundaryAreaM2,19);
 assert.ok(a.labels[0].conflicts.some(c=>c.code==='area-disagreement'));
 q.text='Room 0 19m2';q.projection.anchorMetres.signedDistanceMetres=.01;
 const b=reviewProjectedCADRoomBatch(x);assert.equal(b.excluded[0].roomId,room.id);
 assert.equal(b.selectedRoomCount,8);assert.equal(b.rooms.length,7);
});
