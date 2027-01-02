import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {checkCeilingOpeningEquipment} from '../../dist/core/mep-layout/ceiling-opening-equipment.js';
import {createCeilingAssemblySections} from '../../dist/core/mep-layout/ceiling-assembly-section.js';
import {checkEquipmentServiceEnvelopes} from '../../dist/core/mep-layout/equipment-service-envelope.js';
import {createCeilingServiceAccess as access} from '../../dist/core/mep-layout/ceiling-service-access.js';
const src='public synthetic',surface=offsetM=>({offsetM,elevationSource:src,measurementSource:src,finishSource:src,exclusions:[],rate:null});
export function fixture(){
  const floor=surface(.1),ceiling=surface(3);ceiling.exclusions=[{id:'H',x:2,y:2,width:2,depth:2,source:src},{id:'T',x:5,y:5,width:1.5,depth:1.5,source:src}];
  const project={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:1,buildings:[{id:'B',x:100,y:200,width:10,depth:10}],levels:[{id:'L',buildingId:'B',elevation:4,height:6}],spaces:[{id:'R',levelId:'L',x:0,y:0,width:8,depth:8}],bim:{systems:[{id:'AIR',discipline:'mechanical'}],elements:[{id:'E',levelId:'L',phase:'new',category:'equipment',systemId:'AIR',geometry:{kind:'box',x:2.5,y:2.5,z:4,width:1,depth:1,height:.5,rotation:0}},{id:'TERM',levelId:'L',phase:'new',category:'equipment',systemId:'AIR',geometry:{kind:'box',x:5.5,y:5.5,z:2.9,width:.5,depth:.5,height:.3,rotation:0}},{id:'D',levelId:'L',phase:'new',category:'duct',systemId:'AIR',geometry:{kind:'segment',section:'rectangle',start:[.5,.5,4],end:[1.5,.5,4],width:.2,height:.2,wallThickness:.01}}]}};
  const finishOptions={expectedRevision:1,currency:'CNY',selections:[{spaceId:'R',floor,ceiling,requiredClearHeightM:2.5,clearHeightSource:src}]};
  return {assemblyRequest:{coordinationInput:{project,finishOptions,pairs:[{spaceId:'R',openingId:'T',equipmentId:'TERM',geometrySource:src,requiredEdgeGapM:.05,gapSource:src}]},assemblies:[{spaceId:'R',layerModel:'solid-uniform',openingTreatment:'through-all-layers',layers:[{id:'A',materialId:'synthetic-panel',materialSource:src,thicknessM:.06,thicknessSource:src},{id:'B',materialId:'synthetic-layer',materialSource:src,thicknessM:.04,thicknessSource:src}]}]},serviceInput:{project,finishOptions,reservations:[{id:'Z',spaceId:'R',equipmentId:'E',face:'-z',depthM:2,sideMarginsM:{uMin:.1,uMax:.1,vMin:.1,vMax:.1},geometrySource:src,serviceSource:src,requiredClearanceM:.02,clearanceSource:src,segments:[{segmentId:'D',geometrySource:src,wrappingM:.01,wrappingSource:src}]}]},bindings:[{reservationId:'Z',spaceId:'R',openingId:'H',openingPurposeSource:src,requiredEdgeGapM:.05,gapSource:src}]};
}
export async function bind(f){const a=f.assemblyRequest,i=a.coordinationInput;i.finishOptions.expectedRevision=i.project.revision;i.finishOptions.expectedProjectSHA256=await hashJSON(i.project);f.serviceInput.project=structuredClone(i.project);f.serviceInput.finishOptions=structuredClone(i.finishOptions);a.expectedCoordinationSHA256=await hashJSON(await checkCeilingOpeningEquipment(i));a.expectedAssembliesSHA256=await hashJSON(a.assemblies);f.expectedAssemblyManifestSHA256=await hashJSON((await createCeilingAssemblySections(a)).manifest);f.expectedServiceSHA256=await hashJSON(await checkEquipmentServiceEnvelopes(f.serviceInput));return f;}
const host=f=>f.assemblyRequest.coordinationInput.project.bim.elements[0].geometry,duct=f=>f.assemblyRequest.coordinationInput.project.bim.elements[2].geometry;
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
const run=async f=>access(await bind(f));
function lineEntities(s){const lines=s.trimEnd().split('\n'),entities=[];let cur=null,inside=false;for(let i=0;i<lines.length;i+=2){const code=Number(lines[i]),v=lines[i+1];if(code===2&&v==='ENTITIES'){inside=true;continue;}if(!inside)continue;if(code===0){if(cur)entities.push(cur);if(v==='ENDSEC')break;cur={type:v};}else if(cur)cur[code]=v;}return entities;}
test('24 independent rectangular bottom-face rotations, real orthogonal CAD coordinates and source digests',async()=>{let max=0,n=0;for(let j=0;j<24;j++){const f=fixture(),g=host(f),rotation=(j%4)*90,theta=rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);g.width=.45+(j%6)*.07;g.depth=.6+(j%5)*.05;g.rotation=rotation;g.x=3-(g.width*c-g.depth*s)/2;g.y=3-(g.width*s+g.depth*c)/2;const r=await run(f),m=r.manifest,k=m.checks[0];assert.equal(m.selectedAccessClear,true);assert.equal(m.readyForConstruction,false);assert.equal(m.sections.length,2);const corners=[-.1,g.width+.1].flatMap(x=>[-.1,g.depth+.1].map(y=>[100+g.x+c*x-s*y,200+g.y+s*x+c*y]));for(let i=0;i<2;i++){near(k.zoneWorldBoundsM.min[i],Math.min(...corners.map(p=>p[i])));near(k.zoneWorldBoundsM.max[i],Math.max(...corners.map(p=>p[i])));}near(k.aboveAssemblyM,.9);near(k.belowFinishM,1);for(let i=0;i<2;i++){const sec=m.sections[i],file=r.files[i],entities=lineEntities(file.content);assert.equal(sec.sha256,await sha256(file.content));assert.match(file.content,/\$INSUNITS\n70\n4\n/);assert.equal(entities.length,sec.entityCount);near(sec.cutCoordinateM,i===0?203:103);assert.deepEqual(sec.intervals,i===0?[[100,102],[104,108]]:[[200,202],[204,208]]);for(const group of sec.groups)for(let v=0;v<4;v++){const e=entities[group.firstEntityOrdinal-1+v],a=group.verticesM[v],b=group.verticesM[(v+1)%4];assert.equal(e.type,'LINE');assert.equal(e[8],group.layer);for(const [p,q] of [[Number(e[10])/1000,a[0]],[Number(e[20])/1000,a[1]],[Number(e[11])/1000,b[0]],[Number(e[21])/1000,b[1]]]){near(p,q);max=Math.max(max,Math.abs(p-q));n++;}}const zone=sec.groups.find(x=>x.kind==='reservation');near(zone.verticesM[0][0],Math.min(...corners.map(p=>p[i])));near(zone.verticesM[1][0],Math.max(...corners.map(p=>p[i])));near(zone.verticesM[0][1],6);near(zone.verticesM[2][1],8);}}console.log('24 independent rotations, 48 DXFs, '+n+' coordinates, max error m',max);});
test('occupied opening, insufficient thickness crossing, edge threshold and obstacle conflict retained',async()=>{const f=fixture();f.bindings[0].openingId='T';let m=(await run(f)).manifest;assert.ok(m.checks[0].reasons.includes('opening-already-assigned-to-terminal'));assert.equal(m.selectedAccessClear,false);const a=fixture();host(a).z=3.1;m=(await run(a)).manifest;assert.ok(m.checks[0].reasons.includes('insufficient-strict-vertical-crossing'));const b=fixture();b.serviceInput.reservations[0].depthM=1;m=(await run(b)).manifest;assert.ok(m.checks[0].reasons.includes('insufficient-strict-vertical-crossing'));for(const [gap,expected] of [[.39999998,true],[.4,false],[.40000002,false]]){const c=fixture();c.bindings[0].requiredEdgeGapM=gap;assert.equal((await run(c)).manifest.selectedAccessClear,expected);}const d=fixture();host(d).x=1.8;m=(await run(d)).manifest;assert.ok(m.checks[0].reasons.includes('opening-envelope-conflict'));const e=fixture();Object.assign(duct(e),{start:[2,3,2.5],end:[4,3,2.5]});m=(await run(e)).manifest;assert.ok(m.checks[0].reasons.includes('obstacle-review'));assert.equal(m.selectedAccessClear,false);const floor=fixture();floor.serviceInput.reservations[0].depthM=3.95;assert.ok((await run(floor)).manifest.checks[0].reasons.includes('finished-floor-boundary-review'));const u=fixture();u.serviceInput.reservations[0].segments=[];assert.equal((await run(u)).manifest.selectedAccessClear,false);});
test('all intersecting openings are subtracted, boundary cut and unbound openings are explicit',async()=>{const f=fixture();f.assemblyRequest.coordinationInput.finishOptions.selections[0].ceiling.exclusions.push({id:'OTHER',x:4.5,y:2.75,width:.5,depth:.5,source:src});let m=(await run(f)).manifest;assert.deepEqual(m.sections[0].intervals,[[100,102],[104,104.5],[105,108]]);assert.deepEqual(m.unboundOpenings,[{spaceId:'R',openingId:'OTHER'}]);f.assemblyRequest.coordinationInput.finishOptions.selections[0].ceiling.exclusions[2].y=3;m=(await run(f)).manifest;assert.equal(m.selectedAccessClear,false);assert.ok(m.checks[0].reasons.includes('section-boundary-review'));assert.deepEqual(m.sections[0].boundaryOpeningIds,['OTHER']);});
test('actual saved/reopened model changes geometry, stale assembly/service/project or mismatched finishes rejected',async()=>{const dir=await mkdtemp(join(tmpdir(),'ceiling-access-'));try{const f=await bind(fixture()),r=await access(f),path=join(dir,'model.json');await writeFile(path,JSON.stringify(f));const q=JSON.parse(await readFile(path,'utf8'));host(q).x=2.1;await writeFile(path,JSON.stringify(q));const reopened=JSON.parse(await readFile(path,'utf8'));await assert.rejects(access(reopened),/same current project/);const next=await run(reopened);assert.equal(next.manifest.selectedAccessClear,false);assert.notEqual(next.manifest.projectSHA256,r.manifest.projectSHA256);assert.notEqual(next.files[0].sha256,r.files[0].sha256);const x=await bind(fixture());x.serviceInput.finishOptions.selections[0].ceiling.offsetM=3.1;await assert.rejects(access(x),/same current project/);for(const field of ['expectedAssemblyManifestSHA256','expectedServiceSHA256']){const z=await bind(fixture());z[field]='0'.repeat(64);await assert.rejects(access(z),/stale/);}}finally{await rm(dir,{recursive:true,force:true});}});
test('missing sources, wrong service face, duplicate or unknown bindings fail closed',async()=>{let n=0;for(const mutate of [f=>delete f.bindings[0].openingPurposeSource,f=>delete f.bindings[0].gapSource,f=>f.bindings[0].requiredEdgeGapM=-1,f=>f.bindings[0].openingId='X',f=>f.bindings[0].spaceId='X',f=>f.bindings[0].reservationId='X',f=>f.serviceInput.reservations[0].face='+z',f=>f.bindings.push(structuredClone(f.bindings[0])),f=>f.bindings=[],f=>f.bindings[0].unknown=1]){const f=fixture();mutate(f);await assert.rejects(run(f));n++;}console.log(n+' invalid access bindings rejected');});

test('native access receiver replays both axes against trusted current input and rejects coherently rehashed revisions',async()=>{
  const {receiveCeilingServiceAccess:receive}=await import('../../dist/core/mep-layout/ceiling-service-access.js');
  for(const [offset,depth] of [[0,1.8],[30,2.2]]){
    const previous=fixture(),p=previous.assemblyRequest.coordinationInput.project;
    p.buildings[0].x+=offset;p.levels[0].elevation+=offset;p.spaces[0].width+=offset?1:0;
    previous.serviceInput.reservations[0].depthM=depth;
    await bind(previous);const snapshot=JSON.stringify(previous),before=await access(previous);
    const packet={trustedInput:previous,...before},accepted=await receive(packet);
    assert.equal(accepted.receipt.nativeReplayVerified,true);assert.equal(accepted.receipt.readyForConstruction,false);
    assert.equal(accepted.receipt.manifestSHA256,await hashJSON(before.manifest));assert.equal(accepted.receiptSHA256,await hashJSON(accepted.receipt));
    assert.equal(accepted.receipt.files.length,2);
    const current=structuredClone(previous);current.assemblyRequest.coordinationInput.project.revision++;current.serviceInput.reservations[0].depthM=depth+.1;
    await bind(current);const after=await access(current),next=await receive({trustedInput:current,...after});
    assert.equal(next.receipt.projectRevision,2);assert.notEqual(next.receipt.inputsSHA256,accepted.receipt.inputsSHA256);
    near(after.manifest.checks[0].belowFinishM-before.manifest.checks[0].belowFinishM,.1);
    assert.deepEqual(after.manifest.checks[0].equipmentWorldBoundsM,before.manifest.checks[0].equipmentWorldBoundsM);
    assert.deepEqual(after.manifest.checks[0].openingWorldVertices,before.manifest.checks[0].openingWorldVertices);
    assert.notEqual(after.files[0].sha256,before.files[0].sha256);
    await assert.rejects(receive({trustedInput:current,...before}),/native manifest replay mismatch/);
    await assert.rejects(receive({...packet,files:before.files.slice(0,1)}),/coverage mismatch/);
    await assert.rejects(receive({...packet,files:[before.files[0],before.files[0]]}),/重复/);
    const forged=structuredClone(packet);forged.files[0].content=forged.files[0].content.replace('REVIEW ONLY','APPROVED');forged.files[0].sha256=await sha256(forged.files[0].content);forged.manifest.sections[0].sha256=forged.files[0].sha256;
    await assert.rejects(receive(forged),/native manifest replay mismatch/);
    forged.manifest=structuredClone(before.manifest);await assert.rejects(receive(forged),/native drawing replay mismatch/);
    const altered=structuredClone(packet);altered.manifest.readyForConstruction=true;await assert.rejects(receive(altered),/native manifest replay mismatch/);
    const missing=structuredClone(packet);delete missing.trustedInput.bindings[0].gapSource;await assert.rejects(receive(missing));
    const badDigest=structuredClone(packet);badDigest.files[0].sha256='0'.repeat(64);await assert.rejects(receive(badDigest),/digest mismatch/);
    const badMime=structuredClone(packet);badMime.files[0].mime='text/plain';await assert.rejects(receive(badMime),/invalid access receipt file/);
    const reordered=await receive({...packet,files:[...before.files].reverse()});assert.equal(reordered.receiptSHA256,accepted.receiptSHA256);
    const conflict=structuredClone(current);conflict.assemblyRequest.coordinationInput.project.revision++;host(conflict).x=1.8;await bind(conflict);
    const review=await access(conflict),rejectedScope=await receive({trustedInput:conflict,...review});
    assert.equal(rejectedScope.receipt.nativeReplayVerified,true);assert.equal(rejectedScope.receipt.selectedAccessClear,false);assert.equal(rejectedScope.receipt.engineeringApproved,false);
    assert.equal(JSON.stringify(previous),snapshot);
  }
});

test('multi-storey access delivery retains unchanged floor drawings and refuses mixed changed-floor files',async()=>{
  const {receiveCeilingServiceAccess:receive}=await import('../../dist/core/mep-layout/ceiling-service-access.js');
  for(const [count,offset,depth] of [[2,0,1.8],[3,35,2.1]]){
    const f=fixture(),a=f.assemblyRequest,i=a.coordinationInput,p=i.project;
    p.buildings[0].x+=offset;
    for(let j=1;j<count;j++){
      const tag=String(j),levelId='L'+tag,spaceId='R'+tag;
      p.levels.push({...p.levels[0],id:levelId,elevation:p.levels[0].elevation+6*j});
      p.spaces.push({...p.spaces[0],id:spaceId,levelId,width:8+j*.25});
      for(const e of p.bim.elements.slice(0,3))p.bim.elements.push({...structuredClone(e),id:e.id+tag,levelId});
      i.finishOptions.selections.push({...structuredClone(i.finishOptions.selections[0]),spaceId});
      i.pairs.push({...i.pairs[0],spaceId,equipmentId:'TERM'+tag});
      a.assemblies.push({...structuredClone(a.assemblies[0]),spaceId});
      const r=structuredClone(f.serviceInput.reservations[0]);r.id='Z'+tag;r.spaceId=spaceId;r.equipmentId='E'+tag;r.segments[0].segmentId='D'+tag;r.depthM=depth+j*.05;
      f.serviceInput.reservations.push(r);
      f.bindings.push({...f.bindings[0],reservationId:r.id,spaceId});
    }
    f.serviceInput.reservations[0].depthM=depth;
    await bind(f);const snapshot=JSON.stringify(f),before=await access(f),initial=await receive({trustedInput:f,...before});
    assert.equal(initial.receipt.selectedAccessClear,true);assert.equal(initial.receipt.engineeringApproved,false);
    assert.equal(before.files.length,2*count);assert.equal(new Set(before.manifest.sections.map(s=>s.levelId)).size,count);
    const current=structuredClone(f);current.assemblyRequest.coordinationInput.project.revision++;current.serviceInput.reservations[0].depthM+=.15;
    await bind(current);const after=await access(current),received=await receive({trustedInput:current,...after});
    assert.equal(received.receipt.projectRevision,2);assert.notEqual(received.receipt.projectSHA256,initial.receipt.projectSHA256);
    near(after.manifest.checks[0].belowFinishM-before.manifest.checks[0].belowFinishM,.15);
    assert.deepEqual(after.manifest.checks.slice(1),before.manifest.checks.slice(1));
    assert.deepEqual(after.manifest.sections.slice(2),before.manifest.sections.slice(2));
    assert.deepEqual(after.files.slice(2),before.files.slice(2));
    for(let k=0;k<2;k++)assert.notEqual(after.files[k].sha256,before.files[k].sha256);
    await assert.rejects(receive({trustedInput:current,...before}),/native manifest replay mismatch/);
    const mixed=[before.files[0],...after.files.slice(1)];await assert.rejects(receive({trustedInput:current,manifest:after.manifest,files:mixed}),/native drawing replay mismatch/);
    const wrongFloor=structuredClone(current);wrongFloor.bindings[0].spaceId='R1';wrongFloor.bindings[0].openingId='T';await assert.rejects(access(wrongFloor),/same-room bottom-face/);
    const missing=structuredClone(current);delete missing.bindings[0].gapSource;await assert.rejects(access(missing));
    assert.equal(JSON.stringify(f),snapshot);
    console.log(`${count} storeys: ${2*count} drawings per revision, ${2*(count-1)} unchanged drawing bytes, 2 revised drawings, 4 negative cases`);
  }
});
