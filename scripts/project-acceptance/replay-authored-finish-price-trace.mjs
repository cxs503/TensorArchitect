import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {deliverAuthoredFinishes as deliver,receiveAuthoredFinishes as receive} from '../../dist/core/interiors/authored-finish-delivery.js';
const source='synthetic explicit design and rates',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
// Read complete quoted records, including embedded commas, quotes and CRLF.
function readLedger(delivery){
 const raw=delivery.files.find(f=>f.name==='finish-schedule.csv').content;
 assert.ok(raw.startsWith('\uFEFF'));const csv=raw.slice(1),records=[];
 const field=/"((?:[^"]|"")*)"(,|\r\n)/y;let pos=0,record=[];
 while(pos<csv.length){field.lastIndex=pos;const m=field.exec(csv);assert.ok(m,'Invalid CSV record at '+pos);pos=field.lastIndex;record.push(m[1].replace(/""/g,'"'));if(m[2]==='\r\n'){records.push(record);record=[];}}
 assert.equal(record.length,0,'Incomplete CSV record');const keys=records.shift();assert.equal(new Set(keys).size,keys.length);
 for(const key of ['unitRate','rateSource','rateRegion','rateDate','sourceObjectIds','optionsSHA256'])assert.ok(keys.includes(key),key);
 return records.map(values=>{assert.equal(values.length,keys.length);return Object.fromEntries(values.map((v,i)=>[keys[i],v]));});
}
// Optional exact historical source, restored beside its original dependencies.
// Reject any unexpected blob before importing; never rewrite a historical archive.
let historical=null;
if(process.argv[2]){
 const path=resolve(process.argv[2]),bytes=await readFile(path),blob=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
 assert.equal(blob,'086998edaba97048a6f0e02dbf54077ad670d176','Historical exporter blob mismatch');historical=await import(pathToFileURL(path).href);
}
for(const c of [{use:'residential',w:3.6,v:4.4,d:4.2,t:.2,floors:1},{use:'office',w:5.4,v:6.2,d:5.2,t:.24,floors:2}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:c.floors,width:28,depth:18,name:'Synthetic '+c.use});
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected room pairs',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]},t=c.t/2,x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',n=(j,k)=>pre+'N'+j+k,w=j=>pre+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,b,e] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...b),endNodeId:n(...e),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:pre+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0},{id:pre+'WIN',wallId:w(0),kind:'window',offset:1,width:1,height:1,sill:.9});
  for(let j=0;j<2;j++)a.rooms.push({id:pre+'R'+j,levelId:l.id,kind:c.use,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p),digest=await hashJSON(p),pairs=[];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',rooms=[];
  for(let j=0;j<2;j++){
   const o={expectedProjectSHA256:digest,expectedRevision:p.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(p,o);
   rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:p.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
  }
  pairs.push({openingId:pre+'D',rooms});
 }
 const opts={expectedProjectSHA256:digest,expectedRevision:p.revision,pairs},before=await deliver(p,opts),ledger=readLedger(before);
 assert.equal(ledger.length,before.schedule.rows.length);
 for(const [i,r] of ledger.entries()){
  const row=before.schedule.rows[i];assert.equal(r.optionsSHA256,before.schedule.optionsSHA256);assert.deepEqual(JSON.parse(r.sourceObjectIds),row.sourceObjectIds);assert.equal(r.unitRate,String(row.rate.value));assert.equal(r.rateSource,row.rate.source);assert.equal(r.rateRegion,row.rate.region);assert.equal(r.rateDate,row.rate.date);assert.ok(Math.abs(Number(r.amount)-Number(r.areaM2)*Number(r.unitRate))<1e-7);
 }
 const changed=structuredClone(opts);changed.pairs[0].rooms[0].floor.rate={...rate(0),source:'=synthetic "zero", rate\r\nsecond line'};changed.pairs[0].rooms[1].floor.rate=null;
 const after=await deliver(p,changed),next=readLedger(after),zero=next.find(r=>r.spaceId==='L0-R0'&&r.role==='floor'),missing=next.find(r=>r.spaceId==='L0-R1'&&r.role==='floor');
 assert.equal(zero.unitRate,'0');assert.equal(zero.amount,'0');assert.equal(zero.rateSource,"'"+changed.pairs[0].rooms[0].floor.rate.source);assert.equal(after.schedule.rows.find(r=>r.spaceId==='L0-R0'&&r.role==='floor').rate.source,changed.pairs[0].rooms[0].floor.rate.source);assert.equal(zero.priceStatus,'quoted');
 for(const key of ['unitRate','rateSource','rateRegion','rateDate','amount'])assert.equal(missing[key],'');assert.equal(missing.priceStatus,'unpriced');assert.equal(after.schedule.selectedScopeTotal,null);
 assert.ok(Math.abs(before.schedule.knownSubtotal-after.schedule.knownSubtotal-40*(c.w+c.v)*c.d)<1e-7);
 for(const f of before.files.filter(f=>/\.(dxf|svg)$/.test(f.name)))assert.equal(after.files.find(x=>x.name===f.name).content,f.content);
 await assert.rejects(receive(p,changed,before.files),/replay mismatch/);assert.deepEqual(await receive(p,changed,after.files),after.receipt);assert.equal(JSON.stringify(p),original);
 // Reject independently substituted CSV and receipt, not just whole old packages.
 for(const name of ['finish-schedule.csv','authored-finish-delivery.json']){
  const mixed=before.files.map(f=>f.name===name?after.files.find(x=>x.name===name):f);
  await assert.rejects(receive(p,opts,mixed),/replay mismatch/);
 }
 let historicalChanged=[];
 if(historical){
  const old=await historical.deliverAuthoredFinishes(p,opts);
  assert.deepEqual(old.schedule,before.schedule);
  assert.deepEqual(old.files.map(f=>f.name),before.files.map(f=>f.name));
  historicalChanged=old.files.filter((f,i)=>f.content!==before.files[i].content).map(f=>f.name).sort();
  assert.deepEqual(historicalChanged,['authored-finish-delivery.json','finish-schedule.csv']);
  assert.deepEqual(await historical.receiveAuthoredFinishes(p,opts,old.files),old.receipt);
  await assert.rejects(receive(p,opts,old.files),/Finish replay mismatch: finish-schedule.csv/);
  await assert.rejects(historical.receiveAuthoredFinishes(p,opts,before.files),/Finish replay mismatch: finish-schedule.csv/);
 }
 console.log(JSON.stringify({use:c.use,rooms:before.schedule.selectedRooms.length,rows:ledger.length,delta:after.schedule.knownSubtotal-before.schedule.knownSubtotal,geometry:before.files.filter(f=>/\.(dxf|svg)$/.test(f.name)).length,zero:zero.unitRate,missing:missing.unitRate,mixedRefusals:2,historicalChanged}));
}
