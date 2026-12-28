import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {runCoordinatedPolygonFinishProduction} from '../../dist/core/interiors/polygon-shared-finish.js';
import {writeFileSync} from 'node:fs';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {deliverCoordinatedPolygonFinishes,archiveCoordinatedPolygonFinishes,receiveCoordinatedPolygonFinishArchive} from '../../dist/core/interiors/polygon-finish-batch-delivery.js';
const source='synthetic independent level coverage',q=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:q(value)});
for(const c of [{name:'office',levels:2,w:4,h:5,win:.8},{name:'storage',levels:3,w:6,h:8,win:1.4}])test('finish coverage across levels '+c.name,async()=>{
  let p=createBimProject({id:'P-level-'+c.name,name:c.name,width:40,depth:40,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();
  const B=p.buildings[0].id,cmd=[],selections=[];
  for(let r=0;r<2;r++){
    const L=p.levels[r].id,w=c.w+r,h=c.h,ring=[[2,2],[2+w,2],[2+w,2+h],[2,2+h]],edges=[];
    for(let i=0;i<4;i++){
      const id='W'+r+i,a=ring[i],b=ring[(i+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy),n=[-dy/l,dx/l],pt=v=>({x:v[0]-.1*n[0],y:v[1]-.1*n[1]});
      cmd.push(add('nodes',{id:id+'a',buildingId:B,...pt(a)}),add('nodes',{id:id+'b',buildingId:B,...pt(b)}),add('walls',{id,levelId:L,startNodeId:id+'a',endNodeId:id+'b',heightMode:'fixed',height:3,thickness:.2,kind:'external'}));
      edges.push({edgeIndex:i,wallId:id,side:'left',skirtingHeightM:.1,revealDetails:r===0&&i===0?[{openingId:'F',depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[],measurementSource:source,rates:{wall:q(50),skirting:q(100),reveal:q(200)}});
    }
    selections.push(edges);cmd.push(add('rooms',{id:'R'+r,levelId:L,kind:c.name,profile:ring,holes:[]}));
  }
  cmd.push(add('rooms',{id:'U',levelId:p.levels[1].id,kind:c.name,profile:[[20,20],[22,20],[22,22],[20,22]],holes:[]}));
  cmd.push(add('openings',{id:'F',wallId:'W00',kind:'window',anchor:'start',offset:1.3,width:c.win,height:1,sill:1}));
  p=applyAuthoringCommands(normalizeBuildingProject(p),cmd);
  async function request(project){const common={expectedRevision:project.revision,expectedProjectSHA256:await hashJSON(project),currency:'CNY'};return {project,...common,rooms:selections.map((edges,i)=>({horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:'R'+i,floor:face(.05,80),ceiling:face(2.8,100),requiredClearHeightM:2.5,clearHeightSource:source}]},wallFinish:{...common,spaceId:'R'+i,bottomM:.05,topM:2.8,edges}}))};}
  const expected=(r,width)=>180*(c.w+r)*c.h+50*(2*(c.w+r+c.h)*2.65-(r===0?width:0))+100*2*(c.w+r+c.h)*.1+(r===0?200*.1*(2+2*width):0);
  const before=await request(p),a=await runCoordinatedPolygonFinishProduction(before);
  close(a.levels[0].selectedTotal,expected(0,c.win));close(a.levels[1].selectedTotal,expected(1,c.win));close(a.total,expected(0,c.win)+expected(1,c.win));
  assert.deepEqual(a.levels[1].unselectedRoomIds,['U']);assert.equal(a.levels[0].allActiveAuthoredRoomsSelected,true);assert.equal(a.levels[1].allActiveAuthoredRoomsSelected,false);assert.equal(a.wholeProjectBudget,null);
  if(c.levels===3){assert.equal(a.levels[2].selectedTotal,null);assert.equal(a.levels[2].allActiveAuthoredRoomsSelected,false);}
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.win+.2}}],{expectedRevision:p.revision});
  const after=await request(JSON.parse(JSON.stringify(changed))),b=await runCoordinatedPolygonFinishProduction(after);
  close(b.levels[0].selectedTotal,expected(0,c.win+.2));close(b.total-a.total,-2);assert.deepEqual(a.levels[1],b.levels[1]);
  const missing=structuredClone(after);missing.rooms[0].wallFinish.edges[0].rates.wall=null;const m=await runCoordinatedPolygonFinishProduction(missing);assert.equal(m.levels[0].selectedTotal,null);assert.equal(m.total,null);assert.deepEqual(m.levels[1],b.levels[1]);
  const partial=await runCoordinatedPolygonFinishProduction({...after,rooms:[after.rooms[1]]});assert.deepEqual(partial.levels[0].unselectedRoomIds,['R0']);assert.equal(partial.levels[0].selectedTotal,null);assert.equal(partial.wholeProjectBudget,null);
  await assert.rejects(runCoordinatedPolygonFinishProduction({...after,rooms:before.rooms}),/mismatch/);
  const issued=await deliverCoordinatedPolygonFinishes(before),revised=await deliverCoordinatedPolygonFinishes(after),unpriced=await deliverCoordinatedPolygonFinishes(missing);
  assert.equal(issued.manifest.association.inputSHA256,await hashJSON(before));assert.notEqual(issued.manifest.association.projectSHA256,revised.manifest.association.projectSHA256);
  close(revised.manifest.selectedTotal-issued.manifest.selectedTotal,-2);assert.equal(unpriced.manifest.selectedTotal,null);assert.equal(revised.manifest.wholeProjectBudget,null);
  assert.deepEqual(revised.manifest.levels[1],issued.manifest.levels[1]);assert.deepEqual(revised.manifest.levels[1].unselectedRoomIds,['U']);
  for(const d of [issued,revised,unpriced]){
    const f=new Map(d.files.map(f=>[f.name,f.content]));assert.equal(f.size,d.files.length);
    assert.deepEqual(JSON.parse(f.get('manifest.json')),d.manifest);
    for(const item of d.manifest.files)assert.equal(await sha256(f.get(item.name)),item.sha256);
    for(const sheet of d.manifest.sheets){assert.ok(f.get(sheet.dxf).includes('$INSUNITS\n70\n4'));assert.ok(f.get(sheet.svg).includes('<svg'));assert.ok(f.get(sheet.dxf).includes('INPUT SHA256 '+d.manifest.association.inputSHA256));}
    assert.equal(new Set(d.manifest.sheets.map(s=>s.sheetId)).size,d.manifest.sheets.length);
    assert.deepEqual(new Set(d.manifest.sheets.map(s=>s.spaceId)),new Set(['R0','R1']));
  }
  await assert.rejects(deliverCoordinatedPolygonFinishes({...after,rooms:before.rooms}),/mismatch/);
  const oldZip=await archiveCoordinatedPolygonFinishes(before),nextZip=await archiveCoordinatedPolygonFinishes(after),missingZip=await archiveCoordinatedPolygonFinishes(missing);
  const receive=(z,association=z.association)=>receiveCoordinatedPolygonFinishArchive(z.bytes,{expectedArchiveSHA256:z.archiveSHA256,expectedAssociation:association});
  for(const [z,d] of [[oldZip,issued],[nextZip,revised],[missingZip,unpriced]]){
    const receipt=await receive(z);assert.deepEqual(receipt.manifest,d.manifest);assert.equal(receipt.verifiedFileCount,d.files.length);
    assert.equal(receipt.readyForConstruction,false);assert.equal(receipt.engineeringApproved,false);
  }
  await assert.rejects(receive(oldZip,nextZip.association),/association mismatch/);
  await assert.rejects(receive(missingZip,nextZip.association),/association mismatch/);
  const changedFiles=revised.files.map(f=>f.name==='room-budget.csv'?{...f,content:f.content+'changed'}:f);
  const tampered=createDesignArchive(changedFiles);
  await assert.rejects(receive({...nextZip,bytes:tampered}),/digest mismatch/);
  await assert.rejects(receive({...nextZip,bytes:tampered,archiveSHA256:await sha256(tampered)}),/member digest mismatch/);
  const extra=createDesignArchive([...revised.files,{name:'unlisted.txt',content:'unlisted'}]);
  await assert.rejects(receive({...nextZip,bytes:extra,archiveSHA256:await sha256(extra)}),/member count mismatch/);
  if(process.env.TA_FINISH_ARCHIVE_CAPTURE)writeFileSync(process.env.TA_FINISH_ARCHIVE_CAPTURE+'/'+c.name+'.zip',nextZip.bytes);
  console.log(JSON.stringify({archive:c.name,bytes:nextZip.bytes.length,sha:nextZip.archiveSHA256,verifiedFiles:revised.files.length}));
  console.log(JSON.stringify({case:c.name,old:a.total,next:b.total,levels:b.levels,missing:m.knownSubtotal,sheets:revised.manifest.sheets.length,files:revised.files.length}));
});
