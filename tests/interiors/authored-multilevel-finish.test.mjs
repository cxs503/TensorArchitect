import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {measureAuthoredMultilevelFinish as measure,measureAuthoredIndependentRoomPairs as measureIndependent} from '../../dist/core/interiors/authored-multilevel-finish.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
import {exportBimScheduleCSV,exportBimQuantitiesCSV} from '../../dist/core/bim-model.js';
const source='public synthetic two-floor case',rate=value=>({value,source,region:'synthetic',date:'2026-12-13'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,`${x} != ${y}`);
function model(){const p=JSON.parse(fs.readFileSync(new URL('./fixtures/authored-room-finish/orthogonal.json',import.meta.url),'utf8')),a=p.bim.authoring;p.levels.push({...p.levels[0],id:'L02',name:'2层',elevation:3.6,height:3.4});for(const k of ['nodes','walls','openings','rooms']){const copy=a[k].map(v=>{const x=structuredClone(v);for(const key of ['id','startNodeId','endNodeId','wallId'])if(x[key])x[key]='UP-'+x[key];if(x.levelId)x.levelId='L02';return x;});a[k].push(...copy);}return p;}
async function opts(p){const sha=await hashJSON(p),pairs=[];for(const prefix of ['','UP-']){const rooms=[];for(const i of [0,1]){const o={expectedProjectSHA256:sha,expectedRevision:p.revision,spaceId:prefix+'R'+i,selectionSource:source},b=await review(p,o);rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(prefix?2.6:2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}pairs.push({openingId:prefix+'SHARED-D',rooms});}return {expectedProjectSHA256:sha,expectedRevision:p.revision,pairs};}
const evidence=[];
test('two floors same revision, independent sums, local failures and edit',async()=>{let p=model(),o=await opts(p),r=await measure(p,o);assert.deepEqual(r.selectedLevels,['L01','L02']);assert.equal(r.selectedRooms.length,4);for(const [i,v] of r.results.entries()){const top=i?2.6:2.5,sk=2*(16-1.2)*.1,wall=32*top-2*2.1*1.2-sk,reveal=.2*(4.2+1.2);near(v.knownSubtotal,32*40+32*50+wall*10+sk*20+reveal*30);near(v.coordinatedSelectedScopeTotal,v.knownSubtotal);}near(r.selectedScopeTotal,r.results.reduce((s,v)=>s+v.knownSubtotal,0));assert.equal(r.wholeProjectBudget,null);evidence.push({name:'normal',p,options:o,result:r});const bad=structuredClone(o);bad.pairs[1].rooms[0].ceiling.rate=null;const a=await measure(p,bad);near(a.knownSubtotal,r.knownSubtotal-16*50);assert.equal(a.selectedScopeTotal,null);near(a.results[0].coordinatedSelectedScopeTotal,r.results[0].knownSubtotal);evidence.push({name:'missing',p,options:bad,result:a});const low=structuredClone(o);low.pairs[1].rooms[0].ceiling.offsetM=2.4;const b=await measure(p,low);assert.equal(b.selectedScopeTotal,null);assert.equal(b.results[1].heightComplete,false);evidence.push({name:'low',p,options:low,result:b});const duplicate=structuredClone(o);duplicate.pairs.push(duplicate.pairs[0]);await assert.rejects(measure(p,duplicate),/duplicate/);const cross=structuredClone(o);cross.pairs[0].rooms[1]=cross.pairs[1].rooms[1];await assert.rejects(measure(p,cross),/share level/);p=structuredClone(p);p.revision++;p.levels[1].elevation=3.8;await assert.rejects(measure(p,o),/stale/);o=await opts(p);r=await measure(p,o);evidence.push({name:'edited',p,options:o,result:r});const out=process.env.FINISH_OUT;if(out){fs.mkdirSync(out,{recursive:true});for(const c of [evidence[0],evidence[3]]){const dir=out+'/'+c.name;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(dir+'/model.json',JSON.stringify(c.p,null,2));fs.writeFileSync(dir+'/model.ifc',exportBIMIFC(c.p));const parsed=importBIMIFC(fs.readFileSync(dir+'/model.ifc','utf8'));assert.equal(parsed.validation.status,'passed');assert.equal(parsed.project.levels.find(l=>l.id==='L02').elevation,c.p.levels[1].elevation);fs.writeFileSync(dir+'/ifc-native-roundtrip.json',JSON.stringify(parsed.validation,null,2));fs.writeFileSync(dir+'/objects.csv',exportBimScheduleCSV(c.p));fs.writeFileSync(dir+'/quantities.csv',exportBimQuantitiesCSV(c.p));for(const f of createBimDrawingSet(c.p).files)fs.writeFileSync(dir+'/'+f.name,f.content);}fs.writeFileSync(out+'/cases.json',JSON.stringify(evidence,null,2));}});

// Two non-overlapping room pairs on one level, with separate host sets.
for(const [dx,dy,top,depth] of [[10,0,2.7,4],[0,7,2.8,5]]){
 test(`same-level independent room pairs at ${dx},${dy}`,async()=>{
  const p=JSON.parse(fs.readFileSync(new URL('./fixtures/authored-room-finish/orthogonal.json',import.meta.url),'utf8')),a=p.bim.authoring;
  for(const n of a.nodes)if(n.y>7)n.y+=depth-4;
  for(const r of a.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
  for(const k of ['nodes','walls','openings','rooms']){
   const copy=a[k].map(v=>{const x=structuredClone(v);for(const key of ['id','startNodeId','endNodeId','wallId'])if(x[key])x[key]='OTHER-'+x[key];if(k==='nodes'){x.x+=dx;x.y+=dy;}if(k==='rooms')x.profile=x.profile.map(([x,y])=>[x+dx,y+dy]);return x;});a[k].push(...copy);
  }
  const getOptions=async p=>{const sha=await hashJSON(p),pairs=[];for(const prefix of ['','OTHER-']){const rooms=[];for(const i of [0,1]){const o={expectedProjectSHA256:sha,expectedRevision:p.revision,spaceId:prefix+'R'+i,selectionSource:source},b=await review(p,o);rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}pairs.push({openingId:prefix+'SHARED-D',rooms});}return {expectedProjectSHA256:sha,expectedRevision:p.revision,pairs};};
  const original=JSON.stringify(p),o=await getOptions(p);await assert.rejects(measure(p,o),/one selected room pair per level/);const r=await measureIndependent(p,o);
  assert.deepEqual(r.selectedLevels,['L01']);assert.equal(r.selectedRooms.length,4);assert.equal(r.results.length,2);assert.equal(r.lines.length,56);
  const area=8*depth,perimeter=4*(4+depth),sk=(perimeter-2*1.2)*.1;
  const expected=area*(40+50)+(perimeter*2.5-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30;
  near(r.selectedScopeTotal,2*expected);assert.equal(r.wholeProjectBudget,null);
  const changed=structuredClone(o);changed.pairs[1].rooms.forEach(x=>x.ceiling.offsetM=top);const next=await measureIndependent(p,changed);near(next.selectedScopeTotal-r.selectedScopeTotal,perimeter*(top-2.5)*10);assert.deepEqual(next.results[0],r.results[0]);
  const missing=structuredClone(changed);missing.pairs[1].rooms[0].ceiling.rate=null;const partial=await measureIndependent(p,missing);assert.equal(partial.selectedScopeTotal,null);near(partial.knownSubtotal,next.knownSubtotal-4*depth*50);assert.deepEqual(partial.results[0],r.results[0]);
  const conflict=structuredClone(o);conflict.pairs[1].rooms[0].selections[0].wallId=conflict.pairs[0].rooms[0].selections[0].wallId;await assert.rejects(measureIndependent(p,conflict),/cross-pair wall host/);
  const edited=structuredClone(p);edited.revision++;await assert.rejects(measureIndependent(edited,o),/stale/);assert.equal(JSON.stringify(p),original);
  console.log(JSON.stringify({dx,dy,depth,base:r.selectedScopeTotal,changed:next.selectedScopeTotal,missing:partial.knownSubtotal,lines:r.lines.length}));
 });
}

// Four rooms, two door-connected pairs and two solid cross-pair partitions.
// Same physical host is measured once per opposite face, never once per pair.
for(const [depth,angle,top] of [[4,0,2.7],[5,37,2.8]]){
 test(`opposite full solid cross-pair wall faces: depth ${depth}, rotation ${angle}`,async()=>{
  const p=JSON.parse(fs.readFileSync(new URL('./fixtures/authored-room-finish/orthogonal.json',import.meta.url),'utf8')),a=p.bim.authoring;
  for(const n of a.nodes)if(n.y>7)n.y+=depth-4;
  for(const r of a.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
  for(const k of ['nodes','walls','openings','rooms']){
   const copy=a[k].map(v=>{const x=structuredClone(v);for(const key of ['id','startNodeId','endNodeId','wallId'])if(x[key])x[key]='OTHER-'+x[key];if(k==='nodes')x.y+=depth+.2;if(k==='rooms')x.profile=x.profile.map(([x,y])=>[x,y+depth+.2]);return x;});a[k].push(...copy);
  }
  for(const i of [0,1]){a.walls.find(w=>w.id===`R${i}-W2`).kind='internal';a.walls=a.walls.filter(w=>w.id!==`OTHER-R${i}-W0`);}
  const theta=angle*Math.PI/180,rot=([x,y])=>{x-=7;y-=5;return [7+x*Math.cos(theta)-y*Math.sin(theta),5+x*Math.sin(theta)+y*Math.cos(theta)];};
  for(const n of a.nodes)[n.x,n.y]=rot([n.x,n.y]);for(const r of a.rooms)r.profile=r.profile.map(rot);
  const sha=await hashJSON(p),pairs=[];
  for(const prefix of ['','OTHER-']){const rooms=[];for(const i of [0,1]){const o={expectedProjectSHA256:sha,expectedRevision:p.revision,spaceId:prefix+'R'+i,selectionSource:source},b=await review(p,o);assert.equal(b.geometricCoverageComplete,true,JSON.stringify(b.issues));rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}pairs.push({openingId:prefix+'SHARED-D',rooms});}
  const o={expectedProjectSHA256:sha,expectedRevision:p.revision,pairs},original=JSON.stringify(p),r=await measureIndependent(p,o);
  const perimeter=4*(4+depth),sk=(perimeter-2*1.2)*.1,expected=t=>8*depth*90+(perimeter*t-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30;
  near(r.selectedScopeTotal,2*expected(2.5));assert.equal(r.lines.length,56);assert.equal(r.wholeProjectBudget,null);
  await assert.rejects(measureIndependentPartial(p,o),/diagnostic cross-pair wall host/);
  for(const id of ['R0-W2','R1-W2']){const rows=r.lines.filter(l=>l.wallId===id&&l.role==='wall');assert.equal(rows.length,2);assert.deepEqual(new Set(rows.map(l=>l.side)),new Set(['left','right']));near(rows.reduce((v,l)=>v+l.areaM2,0),2*4*(2.5-.1));}
  const changed=structuredClone(o);changed.pairs[1].rooms.forEach(x=>x.ceiling.offsetM=top);const next=await measureIndependent(p,changed);near(next.selectedScopeTotal,expected(2.5)+expected(top));assert.deepEqual(next.results[0],r.results[0]);
  const missing=structuredClone(changed);missing.pairs[1].rooms[0].selections.find(s=>s.wallId==='R0-W2').rates.wall=null;const partial=await measureIndependent(p,missing);assert.equal(partial.selectedScopeTotal,null);near(partial.knownSubtotal,next.knownSubtotal-4*(top-.1)*10);
  const conflict=structuredClone(o),s=conflict.pairs[1].rooms[0].selections.find(s=>s.wallId==='R0-W2');s.side=conflict.pairs[0].rooms[0].selections.find(s=>s.wallId==='R0-W2').side;await assert.rejects(measureIndependent(p,conflict),/cross-pair wall host/);
  const opened=structuredClone(p);opened.bim.authoring.openings.push({...opened.bim.authoring.openings[0],id:'CROSS-DOOR',wallId:'R0-W2'});const oo=structuredClone(o);oo.expectedProjectSHA256=await hashJSON(opened);for(const pair of oo.pairs)for(const room of pair.rooms)room.expectedProjectSHA256=oo.expectedProjectSHA256;await assert.rejects(measureIndependent(opened,oo),/cross-pair wall host/);
  const extended=structuredClone(p),node=extended.bim.authoring.nodes.find(n=>n.id==='R0-W2-N0');node.x+=.1*Math.cos(theta);node.y+=.1*Math.sin(theta);const eo=structuredClone(o);eo.expectedProjectSHA256=await hashJSON(extended);for(const pair of eo.pairs)for(const room of pair.rooms)room.expectedProjectSHA256=eo.expectedProjectSHA256;await assert.rejects(measureIndependent(extended,eo),/cross-pair wall host requires full opposite-face coverage/);
  const stale=structuredClone(p);stale.revision++;await assert.rejects(measureIndependent(stale,o),/stale/);await assert.rejects(measure(p,o),/one selected room pair per level/);assert.equal(JSON.stringify(p),original);
  // Two cross-pair openings on one physical host: full door jamb/head and window jamb/head/sill allocation.
  const open=structuredClone(p),oa=open.bim.authoring,host='R0-W2',baseDoor=oa.openings[0];
  oa.openings.push({...baseDoor,id:'CROSS-D',wallId:host,offset:.35,width:.8,height:2.1,typeId:null}, {...baseDoor,id:'CROSS-W',wallId:host,kind:'window',offset:2,width:depth===4?.7:.9,height:.9,sill:.8,typeId:null});
  const rebuild=async (model,old)=>{const x=structuredClone(old);x.expectedRevision=model.revision;x.expectedProjectSHA256=await hashJSON(model);for(const pair of x.pairs)for(const room of pair.rooms){room.expectedRevision=x.expectedRevision;room.expectedProjectSHA256=x.expectedProjectSHA256;for(const sel of room.selections.filter(s=>s.wallId===host))sel.revealDetails=[{openingId:'CROSS-D',depthM:{start:.1,end:.1,head:.1,sill:0},source},{openingId:'CROSS-W',depthM:{start:.1,end:.1,head:.1,sill:.1},source}];}return x;};
  const op=await rebuild(open,o),joint=await measureIndependent(open,op),w=oa.openings.find(x=>x.id==='CROSS-W').width;
  const delta=w=>-2*(.8*2.1+w*.9)*10-.8*.1*2*(20-10)+.2*(2*2.1+.8+2*.9+2*w)*30;
  near(joint.selectedScopeTotal,r.selectedScopeTotal+delta(w));assert.equal(joint.crossPairOpeningCoverage.length,2);
  for(const c of joint.crossPairOpeningCoverage){assert.equal(c.coverageComplete,true);assert.equal(c.stats.length,c.openingId==='CROSS-D'?3:4);for(const z of c.stats){near(z.selectedM2,z.totalM2);near(z.overlapM2,0);near(z.unassignedM2,0);}}
  const modified=structuredClone(open);modified.revision++;modified.bim.authoring.openings.find(x=>x.id==='CROSS-W').width+=.2;await assert.rejects(measureIndependent(modified,op),/stale/);
  const nextOp=await rebuild(modified,op),nextJoint=await measureIndependent(modified,nextOp);near(nextJoint.selectedScopeTotal-joint.selectedScopeTotal,delta(w+.2)-delta(w));
  assert.deepEqual(nextJoint.lines.filter(l=>l.wallId&&l.wallId!==host),joint.lines.filter(l=>l.wallId&&l.wallId!==host));
  for(const depthValue of [.05,.15]){const bad=structuredClone(op);bad.pairs[1].rooms[0].selections.find(s=>s.wallId===host).revealDetails[1].depthM.head=depthValue;await assert.rejects(measureIndependent(open,bad),/reveal gap or overlap/);}
  const noRate=structuredClone(op);noRate.pairs[1].rooms[0].selections.find(s=>s.wallId===host).rates.reveal=null;const partialOpen=await measureIndependent(open,noRate);assert.equal(partialOpen.selectedScopeTotal,null);assert.equal(partialOpen.crossPairOpeningCoverage.length,2);near(partialOpen.knownSubtotal,joint.knownSubtotal-.1*(2*2.1+.8+2*.9+2*w)*30);
  console.log(JSON.stringify({crossPair:true,depth,angle,windowWidth:w,before:joint.selectedScopeTotal,after:nextJoint.selectedScopeTotal,missing:partialOpen.knownSubtotal,coverage:joint.crossPairOpeningCoverage.map(c=>({openingId:c.openingId,stats:c.stats}))}));
  console.log(JSON.stringify({depth,angle,top,before:r.selectedScopeTotal,after:next.selectedScopeTotal,partial:partial.knownSubtotal,rows:r.lines.length}));
 });
}

// Reuse the strict pair calculator: only typed unsupported profiles may be
// isolated, and only across different floors. No rows from a blocked pair.
import {measureAuthoredMultilevelFinishPartial as measurePartial,measureAuthoredIndependentRoomPairsPartial as measureIndependentPartial} from '../../dist/core/interiors/authored-multilevel-finish.js';
for(const [depth,cut] of [[4,.3],[5,.6]])test(`diagnostic floor isolation depth ${depth}`,async()=>{
 const p=model();for(const n of p.bim.authoring.nodes)if(n.y>7)n.y+=depth-4;
 for(const r of p.bim.authoring.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
 const o=await opts(p),base=await measure(p,o),full=await measurePartial(p,o);
 const sk=2*(2*(4+depth)-1.2)*.1;
 near(base.results[0].knownSubtotal,8*depth*90+(4*(4+depth)*2.5-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30);
 assert.equal(full.measurementComplete,true);assert.deepEqual(full.lines,base.lines);near(full.selectedScopeTotal,base.selectedScopeTotal);
 const blocked=structuredClone(p);blocked.revision++;const room=blocked.bim.authoring.rooms.find(r=>r.id==='UP-R0'),profile=structuredClone(room.profile),[x,y]=profile[2];
 room.profile.splice(2,1,[x,y-cut],[x-cut,y]);
 const repin=async(m,old)=>{const next=structuredClone(old);next.expectedRevision=m.revision;next.expectedProjectSHA256=await hashJSON(m);for(const pair of next.pairs)for(const r of pair.rooms){r.expectedRevision=next.expectedRevision;r.expectedProjectSHA256=next.expectedProjectSHA256;}return next;};
 const next=await repin(blocked,o),original=JSON.stringify(blocked);
 await assert.rejects(measurePartial(blocked,o),/stale project/);
 await assert.rejects(measure(blocked,next),/only four-corner rectangular rooms/);
 const partial=await measurePartial(blocked,next);
 assert.equal(partial.measurementComplete,false);assert.equal(partial.selectedScopeTotal,null);assert.equal(partial.wholeProjectBudget,null);assert.equal(partial.engineeringApproved,false);
 assert.deepEqual(partial.measuredLevels,['L01']);assert.equal(partial.blockedPairs.length,1);assert.equal(partial.blockedPairs[0].blockedRoomId,'UP-R0');assert.equal(partial.blockedPairs[0].reason,'unsupported-room-profile');
 assert.deepEqual(partial.lines,base.lines.filter(l=>l.levelId==='L01'));near(partial.knownSubtotal,base.results[0].knownSubtotal);
 const reversed=structuredClone(next);reversed.pairs.reverse();const reverse=await measurePartial(blocked,reversed);assert.deepEqual(reverse.lines,partial.lines);assert.deepEqual(reverse.blockedPairs,partial.blockedPairs);
 const missing=structuredClone(next);missing.pairs[0].rooms[0].floor.rate=null;const m=await measurePartial(blocked,missing);near(m.knownSubtotal,partial.knownSubtotal-4*depth*40);assert.equal(m.selectedScopeTotal,null);
 const stale=structuredClone(next);stale.pairs[1].rooms[0].expectedRevision--;await assert.rejects(measurePartial(blocked,stale),/stale or repeated room/);
 const duplicate=structuredClone(next);duplicate.pairs.push(duplicate.pairs[0]);await assert.rejects(measurePartial(blocked,duplicate),/duplicate/);
 const invalid=structuredClone(next);invalid.pairs[0].rooms[0].unexpected=true;await assert.rejects(measurePartial(blocked,invalid));
 assert.equal(JSON.stringify(blocked),original);
 const repaired=structuredClone(blocked);repaired.revision++;repaired.bim.authoring.rooms.find(r=>r.id==='UP-R0').profile=profile;
 const recovered=await measurePartial(repaired,await repin(repaired,o));assert.equal(recovered.measurementComplete,true);near(recovered.selectedScopeTotal,base.selectedScopeTotal);assert.deepEqual(recovered.lines,base.lines);
 console.log(JSON.stringify({depth,cut,full:base.selectedScopeTotal,partial:partial.knownSubtotal,missing:m.knownSubtotal,recovered:recovered.selectedScopeTotal,rows:partial.lines.length,blocked:partial.blockedPairs}));
});

// A blocked profile must never mask a genuine refusal from its peer room.
for(const [depth,cut] of [[4,.3],[5,.6]])test(`diagnostic sibling refusal depth ${depth}`,async()=>{
 const p=model();for(const n of p.bim.authoring.nodes)if(n.y>7)n.y+=depth-4;
 for(const r of p.bim.authoring.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
 const o=await opts(p),base=await measure(p,o);
 p.revision++;const room=p.bim.authoring.rooms.find(r=>r.id==='UP-R0'),[x,y]=room.profile[2];
 room.profile.splice(2,1,[x,y-cut],[x-cut,y]);
 o.expectedRevision=p.revision;o.expectedProjectSHA256=await hashJSON(p);
 for(const pair of o.pairs)for(const r of pair.rooms){r.expectedRevision=o.expectedRevision;r.expectedProjectSHA256=o.expectedProjectSHA256;}
 const before=JSON.stringify(p),partial=await measurePartial(p,o);
 assert.equal(partial.selectedScopeTotal,null);assert.equal(partial.blockedPairs[0].blockedRoomId,'UP-R0');
 assert.deepEqual(partial.lines,base.lines.filter(l=>l.levelId==='L01'));near(partial.knownSubtotal,base.results[0].knownSubtotal);
 for(const reverse of [false,true]){
  const bad=structuredClone(o);bad.pairs[1].rooms.find(r=>r.spaceId==='UP-R1').ceiling.offsetM=100;
  if(reverse)bad.pairs[1].rooms.reverse();
  await assert.rejects(measurePartial(p,bad),/ceiling above authored clear height/);
  await assert.rejects(measure(p,bad),/ceiling above authored clear height/);
 }
 assert.equal(JSON.stringify(p),before);
});

// A geometry-only block cannot excuse an invalid selected shared-door identity.
for(const [depth,cut] of [[4,.3],[5,.6]])test(`diagnostic opening preflight depth ${depth}`,async()=>{
 const p=model();for(const n of p.bim.authoring.nodes)if(n.y>7)n.y+=depth-4;
 for(const r of p.bim.authoring.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
 const o=await opts(p),base=await measure(p,o);
 p.revision++;const room=p.bim.authoring.rooms.find(r=>r.id==='UP-R0'),[x,y]=room.profile[2];
 room.profile.splice(2,1,[x,y-cut],[x-cut,y]);
 o.expectedRevision=p.revision;o.expectedProjectSHA256=await hashJSON(p);
 for(const pair of o.pairs)for(const r of pair.rooms){r.expectedRevision=o.expectedRevision;r.expectedProjectSHA256=o.expectedProjectSHA256;}
 const before=JSON.stringify(p),partial=await measurePartial(p,o);
 assert.equal(partial.selectedScopeTotal,null);assert.equal(partial.measurementComplete,false);
 assert.deepEqual(partial.lines,base.lines.filter(l=>l.levelId==='L01'));near(partial.knownSubtotal,base.results[0].knownSubtotal);
 const missing=structuredClone(o);missing.pairs[1].openingId='MISSING-DOOR';
 await assert.rejects(measurePartial(p,missing),/explicit shared door/);
 const wrongLevel=structuredClone(o);wrongLevel.pairs=[wrongLevel.pairs[1]];wrongLevel.pairs[0].openingId='SHARED-D';
 await assert.rejects(measurePartial(p,wrongLevel),/shared door on selected level/);
 const wrongHost=structuredClone(o);const r=wrongHost.pairs[1].rooms[0];r.selections=r.selections.filter(s=>s.wallId!=='UP-SHARED');
 await assert.rejects(measurePartial(p,wrongHost),/explicit opposite shared host/);
 const sameSide=structuredClone(o),rs=sameSide.pairs[1].rooms;rs[0].selections.find(s=>s.wallId==='UP-SHARED').side=rs[1].selections.find(s=>s.wallId==='UP-SHARED').side;
 await assert.rejects(measurePartial(p,sameSide),/explicit opposite shared host/);
 assert.equal(JSON.stringify(p),before);
 console.log(JSON.stringify({depth,cut,retainedRows:partial.lines.length,retainedSubtotal:partial.knownSubtotal,invalidOpeningClaims:4}));
});

// Explicitly independent same-level pairs: an unsupported profile blocks only its pair.
for(const [dx,dy,depth,cut] of [[10,0,4,.3],[0,7,5,.6]])test(`diagnostic independent same-level pairs ${dx},${dy}`,async()=>{
 const p=model(),a=p.bim.authoring;
 for(const n of a.nodes){if(n.y>7)n.y+=depth-4;if(n.id.startsWith('UP-')){n.x+=dx;n.y+=dy;}}
 for(const r of a.rooms){r.profile=r.profile.map(([x,y])=>[x+(r.id.startsWith('UP-')?dx:0),y+(y>7?depth-4:0)+(r.id.startsWith('UP-')?dy:0)]);if(r.id.startsWith('UP-'))r.levelId='L01';}
 for(const w of a.walls)if(w.id.startsWith('UP-'))w.levelId='L01';
 const o=await opts(p),base=await measureIndependent(p,o);
 const full=await measureIndependentPartial(p,o);assert.equal(full.measurementComplete,true);assert.deepEqual(full.lines,base.lines);near(full.selectedScopeTotal,base.selectedScopeTotal);
 const blocked=structuredClone(p),room=blocked.bim.authoring.rooms.find(r=>r.id==='UP-R0'),[x,y]=room.profile[2];room.profile.splice(2,1,[x,y-cut],[x-cut,y]);blocked.revision++;
 const repin=async(m,old)=>{const q=structuredClone(old);q.expectedRevision=m.revision;q.expectedProjectSHA256=await hashJSON(m);for(const pair of q.pairs)for(const r of pair.rooms){r.expectedRevision=q.expectedRevision;r.expectedProjectSHA256=q.expectedProjectSHA256;}return q;};
 const next=await repin(blocked,o),original=JSON.stringify(blocked);
 await assert.rejects(measureIndependentPartial(blocked,o),/stale/);await assert.rejects(measurePartial(blocked,next),/one selected room pair per level/);
 const r=await measureIndependentPartial(blocked,next);assert.equal(r.measurementComplete,false);assert.equal(r.selectedScopeTotal,null);assert.equal(r.wholeProjectBudget,null);assert.equal(r.blockedPairs[0].blockedRoomId,'UP-R0');assert.deepEqual(r.measuredLevels,['L01']);
 assert.deepEqual(r.lines,base.lines.slice(0,base.results[0].lines.length));near(r.knownSubtotal,base.results[0].knownSubtotal);
 const sk=2*(2*(4+depth)-1.2)*.1;near(r.knownSubtotal,8*depth*90+(4*(4+depth)*2.5-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30);
 const bad=structuredClone(next);bad.pairs[1].rooms[0].selections.push(structuredClone(bad.pairs[0].rooms[0].selections[0]));await assert.rejects(measureIndependentPartial(blocked,bad),/diagnostic cross-pair wall host/);
 const missing=structuredClone(next);missing.pairs[0].rooms[0].floor.rate=null;const m=await measureIndependentPartial(blocked,missing);near(m.knownSubtotal,r.knownSubtotal-4*depth*40);assert.equal(m.selectedScopeTotal,null);
 const repaired=structuredClone(p);repaired.revision=blocked.revision+1;const done=await measureIndependentPartial(repaired,await repin(repaired,o));assert.equal(done.measurementComplete,true);assert.deepEqual(done.measuredLevels,['L01']);assert.deepEqual(done.lines,base.lines);near(done.selectedScopeTotal,base.selectedScopeTotal);assert.equal(JSON.stringify(blocked),original);
 console.log(JSON.stringify({depth,cut,rows:r.lines.length,known:r.knownSubtotal,missing:m.knownSubtotal,repaired:done.selectedScopeTotal}));
});

// A shared host couples room pairs; a separate floor remains measurable.
import {measureAuthoredConnectedRoomPairsPartial as calculateConnected} from '../../dist/core/interiors/authored-multilevel-finish.js';
for(const [depth,cut] of [[4,.3],[5,.6]])test(`diagnostic connected component depth ${depth}`,async()=>{
 const calculate=calculateConnected;
 const p=model(),a=p.bim.authoring;
 for(const n of a.nodes)if(n.y>7)n.y+=depth-4;
 for(const r of a.rooms)r.profile=r.profile.map(([x,y])=>[x,y>7?y+depth-4:y]);
 for(const k of ['nodes','walls','openings','rooms']){
  const copy=a[k].filter(v=>!v.id.startsWith('UP-')).map(v=>{const x=structuredClone(v);for(const key of ['id','startNodeId','endNodeId','wallId'])if(x[key])x[key]='OTHER-'+x[key];if(k==='nodes')x.y+=depth+.2;if(k==='rooms')x.profile=x.profile.map(([x,y])=>[x,y+depth+.2]);return x;});a[k].push(...copy);
 }
 for(const i of [0,1]){a.walls.find(w=>w.id===`R${i}-W2`).kind='internal';a.walls=a.walls.filter(w=>w.id!==`OTHER-R${i}-W0`);}
 const o=await opts(p),rooms=[];
 for(const i of [0,1]){const x={expectedProjectSHA256:o.expectedProjectSHA256,expectedRevision:p.revision,spaceId:'OTHER-R'+i,selectionSource:source},b=await review(p,x);assert.equal(b.geometricCoverageComplete,true);rooms.push({...x,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='OTHER-SHARED'?[{openingId:'OTHER-SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}
 o.pairs.push({openingId:'OTHER-SHARED-D',rooms});
 a.openings.push({...a.openings[0],id:'CROSS-W',wallId:'R0-W2',kind:'window',offset:2,width:depth===4?.7:.9,height:.9,sill:.8,typeId:null});
 o.expectedProjectSHA256=await hashJSON(p);for(const pair of o.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=o.expectedProjectSHA256;for(const sel of room.selections.filter(s=>s.wallId==='R0-W2'))sel.revealDetails=[{openingId:'CROSS-W',depthM:{start:.1,end:.1,head:.1,sill:.1},source}];}
 const strict=await measureIndependent(p,o),full=await calculate(p,o);near(full.selectedScopeTotal,strict.selectedScopeTotal);assert.deepEqual(full.lines,strict.lines);assert.equal(full.measurementComplete,true);assert.deepEqual(full.crossPairOpeningCoverage,strict.crossPairOpeningCoverage);assert.equal(full.crossPairOpeningCoverage[0].coverageComplete,true);
 const gap=structuredClone(o);gap.pairs[2].rooms[0].selections.find(s=>s.wallId==='R0-W2').revealDetails[0].depthM.head=.05;await assert.rejects(calculate(p,gap),/reveal gap or overlap/);
 const blocked=structuredClone(p),room=blocked.bim.authoring.rooms.find(r=>r.id==='OTHER-R0'),[x,y]=room.profile[2];room.profile.splice(2,1,[x,y-cut],[x-cut,y]);blocked.revision++;
 const repin=async(m,old)=>{const q=structuredClone(old);q.expectedRevision=m.revision;q.expectedProjectSHA256=await hashJSON(m);for(const pair of q.pairs)for(const r of pair.rooms){r.expectedRevision=q.expectedRevision;r.expectedProjectSHA256=q.expectedProjectSHA256;}return q;};
 const next=await repin(blocked,o),original=JSON.stringify(blocked);
 await assert.rejects(calculate(blocked,o),/stale/);
 const r=await calculate(blocked,next);assert.equal(r.measurementComplete,false);assert.equal(r.selectedScopeTotal,null);assert.equal(r.wholeProjectBudget,null);assert.deepEqual(r.measuredRooms,['UP-R0','UP-R1']);assert.deepEqual(r.measuredLevels,['L02']);
 assert.deepEqual(r.lines,strict.lines.filter(l=>l.levelId==='L02'));near(r.knownSubtotal,strict.results[1].knownSubtotal);
 const sk=2*(2*(4+depth)-1.2)*.1;near(r.knownSubtotal,8*depth*90+(4*(4+depth)*2.6-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30);
 assert.equal(r.blockedPairs.find(q=>q.openingId==='OTHER-SHARED-D').reason,'unsupported-room-profile');assert.equal(r.blockedPairs.find(q=>q.openingId==='SHARED-D').reason,'dependent-shared-host');assert.deepEqual(new Set(r.blockedCrossPairWallIds),new Set(['R0-W2','R1-W2']));assert.equal(r.crossPairOpeningCoverage,undefined);
 const invalid=structuredClone(next);invalid.pairs[2].rooms[0].selections.find(s=>s.wallId==='R0-W2').side=invalid.pairs[0].rooms[0].selections.find(s=>s.wallId==='R0-W2').side;await assert.rejects(calculate(blocked,invalid),/cross-pair wall host/);
 const reverse=structuredClone(next);reverse.pairs.reverse();const rr=await calculate(blocked,reverse);assert.deepEqual(rr.lines,r.lines);near(rr.knownSubtotal,r.knownSubtotal);
 const fatal=structuredClone(next);fatal.pairs[0].rooms[0].ceiling.offsetM=100;await assert.rejects(calculate(blocked,fatal),/ceiling above authored clear height/);
 const missing=structuredClone(next);missing.pairs[1].rooms[0].floor.rate=null;const m=await calculate(blocked,missing);near(m.knownSubtotal,r.knownSubtotal-4*depth*40);assert.equal(m.selectedScopeTotal,null);
 const repaired=structuredClone(p);repaired.revision=blocked.revision+1;const done=await calculate(repaired,await repin(repaired,o));assert.equal(done.measurementComplete,true);assert.deepEqual(done.lines,strict.lines);near(done.selectedScopeTotal,strict.selectedScopeTotal);assert.equal(JSON.stringify(blocked),original);
 console.log(JSON.stringify({depth,cut,retainedRows:r.lines.length,retained:r.knownSubtotal,missing:m.knownSubtotal,repaired:done.selectedScopeTotal,blockedWalls:r.blockedCrossPairWallIds}));
});
