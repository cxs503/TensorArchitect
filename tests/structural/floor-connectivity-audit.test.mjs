import test from 'node:test';
import assert from 'node:assert/strict';
import {auditFloorConnectivity,verifyAndAuditFloorConnectivity} from '../../dist/core/structural/floor-connectivity-audit.js';
import {hashJSON} from '../../dist/core/production-data.js';
function fixture({missingBeam=false,split=false,noSupport=false,revision=1}={}) {
 const p={format:'tensorarchitect-project-structural-preview',schemaVersion:1,project:{id:'synthetic-four-floor',revision,sha256:'a'.repeat(64)},previewSHA256:'b'.repeat(64),candidates:[],unsupported:[],geometryDraft:{nodes:[],memberAssignments:[]}};
 const input={expectedPreviewSHA256:p.previewSHA256,expectedProjectSHA256:p.project.sha256,toleranceM:1e-8,groups:[],supports:[],expectedBeams:[]};
 const coords=(i,j)=>[j*4,0,i*(revision===1?3:3.2)];
 const get=(i,j)=>'N'+i+j;
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)input.groups.push({nodeId:get(i,j),position:coords(i,j),endpointIds:[],source:'Synthetic explicit connection'});
 const add=(id,category,level,a,b)=>{
  const axis={start:coords(...a),end:coords(...b)},from=id+'-I',to=id+'-J';
  p.candidates.push({objectId:id,levelId:level,category,axis});p.geometryDraft.nodes.push({id:from,position:axis.start},{id:to,position:axis.end});
  p.geometryDraft.memberAssignments.push({id:'M-'+id,objectId:id,from,to,materialId:null,sectionId:'S-'+id,localY:[0,1,0]});
  input.groups.find(g=>g.nodeId===get(...a)).endpointIds.push(from);input.groups.find(g=>g.nodeId===get(...b)).endpointIds.push(to);
 };
 for(let i=1;i<=4;i++){
  const level='L'+i;for(let j=0;j<2;j++)add('C'+i+j,'column',level,[i-1,j],[i,j]);
  input.expectedBeams.push({levelId:level,from:get(i,0),to:get(i,1),source:'Synthetic expected framing plan'});
  if(!(missingBeam&&i===2))add('B'+i,'beam',level,[i,0],[i,1]);
 }
 if(split){const g=input.groups.find(g=>g.nodeId==='N20');g.endpointIds=g.endpointIds.filter(e=>e!=='C30-I');input.groups.push({nodeId:'Split20',position:coords(2,0),endpointIds:['C30-I'],source:'Synthetic separate joint'});}
 if(!noSupport)for(let j=0;j<2;j++)input.supports.push({nodeId:get(0,j),restraints:Array(6).fill(true),source:'Synthetic fixed support'});
 return {p,input};
}
function runCases(audit,assert) {
 const out={};const get=(options)=>{const {p,input}=fixture(options);return audit(p,input);};
 let x=get();assert(x.members.length===12&&x.nodes.length===10&&x.floors.length===4&&x.components.length===1&&x.issues.length===0&&x.topologyReviewClear&&!x.readyForSolver,'complete four floor map');assert(x.coverage.allEndpoints===24&&x.coverage.explicitEndpoints===24,'endpoint coverage');out.positive={members:x.members.length,nodes:x.nodes.length,floors:x.floors.length,components:x.components.length,endpoints:x.coverage.allEndpoints};
 x=get({missingBeam:true});let m=x.issues.filter(i=>i.code==='missing-expected-beam');assert(m.length===1&&m[0].levelId==='L2'&&m[0].startM[2]===6&&m[0].endM[0]===4,'locate missing beam');out.missingBeam=m[0];
 x=get({noSupport:true});assert(x.issues.filter(i=>i.code==='component-without-explicit-restraint').length===1&&x.issues.filter(i=>i.code==='column-base-transfer-unverified').length===2,'missing support path');out.noSupport=x.issues.map(i=>i.code);
 x=get({split:true});assert(x.issues.some(i=>i.code==='separate-coincident-or-near-nodes'&&i.nodeIds.includes('Split20'))&&x.issues.some(i=>i.code==='column-base-transfer-unverified'&&i.nodeId==='Split20'),'split node');out.split=x.issues.map(i=>i.code);
 const stale=fixture();stale.input.expectedPreviewSHA256='c'.repeat(64);let threw=false;try{audit(stale.p,stale.input);}catch{threw=true;}assert(threw,'stale rejected');
 const shifted=fixture();shifted.input.groups[0].position[0]+=.1;threw=false;try{audit(shifted.p,shifted.input);}catch{threw=true;}assert(threw,'displaced endpoint rejected');
 const revised=get({revision:2});assert(revised.sourceRevision===2&&revised.nodes.find(n=>n.id==='N40').position[2]===12.8,'revision recomputed');out.revisedTopM=12.8;
 const unassigned=fixture();unassigned.input.groups[2].endpointIds.pop();x=audit(unassigned.p,unassigned.input);assert(x.issues.some(i=>i.code==='unassigned-endpoint'),'unassigned endpoint retained');
 const duplicate=fixture();duplicate.input.groups[1].endpointIds.push(duplicate.input.groups[0].endpointIds[0]);threw=false;try{audit(duplicate.p,duplicate.input);}catch{threw=true;}assert(threw,'duplicate endpoint rejected');
 return out;
}
test('four-floor connectivity, explicit missing spans, supports, split joints and revisions',()=>runCases(auditFloorConnectivity,(v,m)=>assert.ok(v,m)));
test('verify actual preview digest and current binding',async()=>{const {p,input}=fixture();delete p.previewSHA256;p.previewSHA256=await hashJSON(p);input.expectedPreviewSHA256=p.previewSHA256;assert.equal((await verifyAndAuditFloorConnectivity(p,input,p.project.sha256)).members.length,12);await assert.rejects(()=>verifyAndAuditFloorConnectivity(p,input,'c'.repeat(64)));p.candidates[0].axis.start[0]+=1;await assert.rejects(()=>verifyAndAuditFloorConnectivity(p,input,p.project.sha256));});

import './floor-frame-handoff.test.mjs';

import {buildFloorConnectionReceiving} from '../../dist/core/structural/floor-connectivity-audit.js';
test('verified floor receiving map locates interior contacts and undeclared DOFs without inferring joints',async()=>{
 const bind=async({p,input})=>{delete p.previewSHA256;p.previewSHA256=await hashJSON(p);input.expectedPreviewSHA256=p.previewSHA256;return buildFloorConnectionReceiving(p,input,p.project.sha256);};
 const stub=(x,offset=0)=>{
  const {p,input}=x,level='L2',z=input.groups.find(g=>g.nodeId==='N20').position[2],a=[2,offset,z],b=[2,2+offset,z];
  p.candidates.push({objectId:'STUB',levelId:level,category:'beam',axis:{start:a,end:b}});
  p.geometryDraft.nodes.push({id:'STUB-I',position:a},{id:'STUB-J',position:b});
  p.geometryDraft.memberAssignments.push({id:'M-STUB',objectId:'STUB',from:'STUB-I',to:'STUB-J',materialId:null,sectionId:'S-STUB',localY:[1,0,0]});
  input.groups.push({nodeId:'STUB-A',position:a,endpointIds:['STUB-I'],source:'Synthetic endpoint'},{nodeId:'STUB-B',position:b,endpointIds:['STUB-J'],source:'Synthetic endpoint'});
  return x;
 };
 const normal=await bind(fixture());
 assert.equal(normal.objects.length,12);assert.equal(normal.unresolvedDofs.length,8);assert.equal(normal.interiorContacts.length,0);
 assert.equal(normal.existingTopologyReviewClear,true);assert.equal(normal.readyForSolver,false);
 assert.deepEqual(normal.objects.find(m=>m.objectId==='B2').ends.map(e=>[e.endpointId,e.nodeId]),[['B2-I','N20'],['B2-J','N21']]);
 const complete=fixture();for(const g of complete.input.groups.filter(g=>!complete.input.supports.some(s=>s.nodeId===g.nodeId)))complete.input.supports.push({nodeId:g.nodeId,restraints:Array(6).fill(false),source:'Synthetic explicit free DOFs'});
 const free=await bind(complete);assert.equal(free.unresolvedDofs.length,0);assert.equal(free.reviewItemsPresent,false);assert.equal(free.readyForSolver,false);
 const a=await bind(stub(fixture())),b=await bind(stub(fixture({revision:2})));
 for(const [q,z] of [[a,6],[b,6.4]]){
  assert.equal(q.objects.length,13);assert.equal(q.interiorContacts.length,1);const h=q.interiorContacts[0];
  assert.equal(h.nodeId,'STUB-A');assert.equal(h.targetObjectId,'B2');assert.equal(h.targetLevelId,'L2');
  assert.equal(h.incident[0].objectId,'STUB');assert.deepEqual(h.projectionM,[2,0,z]);assert.equal(h.stationM,2);assert.equal(h.fraction,.5);assert.equal(h.gapM,0);
  assert.equal(h.disposition,'explicit-review-required');assert.equal(q.engineeringApproved,false);assert.equal(q.readyForConstruction,false);
  const {receivingSHA256,...payload}=q;assert.equal(receivingSHA256,await hashJSON(payload));
 }
 assert.notEqual(a.receivingSHA256,b.receivingSHA256);
 const offset=await bind(stub(fixture(),.001));assert.equal(offset.interiorContacts.length,0);
 const close=await bind(stub(fixture(),5e-9));assert.equal(close.interiorContacts.length,1);assert.ok(Math.abs(close.interiorContacts[0].gapM-5e-9)<1e-12);
 const stale=fixture();await bind(stale);stale.p.candidates[0].axis.start[0]+=1;await assert.rejects(()=>buildFloorConnectionReceiving(stale.p,stale.input,stale.p.project.sha256),/Stale/);
 console.log('Floor connection receiving',JSON.stringify({normal:{objects:normal.objects.length,missingDofs:normal.unresolvedDofs.length},explicitFree:free.unresolvedDofs.length,original:a.interiorContacts[0],revised:b.interiorContacts[0],offsetContacts:offset.interiorContacts.length,nearGapM:close.interiorContacts[0].gapM}));
});
