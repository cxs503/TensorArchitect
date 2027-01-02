import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {createDesignArchive,readBCFArchive} from '../../dist/core/bim-exchange.js';
import {compareWindowFinishRevision} from '../../dist/core/interiors/window-finish-revision.js';
import {createWindowFinishSheets,createPinnedWindowFinishSheets,receivePinnedWindowFinishSheets,receivePinnedWindowFinishArchive} from '../../dist/core/interiors/window-finish-sheets.js';
import {writeFileSync,mkdirSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const source='independent synthetic layer source';
for(const c of [{id:'residential',L:6,H:3,z:3.6,parts:[.1,.12,.03],width:1,newWidth:1.5,h:1.2,side:'left'},
  {id:'office',L:9,H:4,z:8.4,parts:[.08,.16,.06,.02],width:1.8,newWidth:2.4,h:2,side:'right'}])test(c.id+' typed host layer revision reaches quantity and CAD cuts',async()=>{
  const layers=c.parts.map((thickness,i)=>({name:'Layer '+i,materialId:'M'+i,function:i===0?'insulation':i===1?'structure':'finish',thickness}));
  const type={id:'WT',category:'wall',construction:{layers}};
  const p0={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:c.id,revision:1,buildings:[{id:'B',x:12,y:7}],levels:[{id:'L',buildingId:'B',elevation:c.z}],walls:[],openings:[],bim:{types:[type],materials:layers.map(l=>({id:l.materialId})),assignments:c.side==='right'?[{objectId:'W',typeId:'WT'}]:[],authoring:{nodes:[{id:'N0',buildingId:'B',x:0,y:0},{id:'N1',buildingId:'B',x:c.L,y:0}],walls:[{id:'W',levelId:'L',startNodeId:'N0',endNodeId:'N1',heightMode:'fixed',height:c.H,thickness:.2,...(c.side==='left'?{typeId:'WT'}:{})}],rooms:[{id:'R',levelId:'L',profile:[[0,0],[c.L,0],[c.L,4],[0,4]],holes:[],boundary:[{wallId:'W',reverse:c.side==='right'}]}],openings:[{id:'F',wallId:'W',kind:'window',anchor:'start',offset:2,width:c.width,sill:.8,height:c.h},{id:'D',wallId:'W',kind:'door',anchor:'start',offset:.2,width:.8,sill:0,height:2.1}]}}};
  const p1=structuredClone(p0);p1.revision++;p1.bim.authoring.openings[0].width=c.newWidth;
  const projects=[p0,p1],coord=[],native=[];
  for(const [i,p] of projects.entries()){
    const apertures=p.bim.authoring.openings.map(o=>({openingId:o.id,wallId:o.wallId,kind:o.kind,widthM:o.width,heightM:o.height,offsetM:o.offset,segmentM:[[o.offset,0],[o.offset+o.width,0]]}));
    coord.push({format:'tensorarchitect-room-opening-coordination/1',stage:'review-only',engineeringApproved:false,readyForConstruction:false,projectId:p.id,projectRevision:p.revision,projectSHA256:await hashJSON(p),rooms:[{spaceId:'R',levelId:'L',areaM2:4*c.L,geometryStatus:'provisional',apertures}]});
    native.push({sourceSHA256:(i?'b':'a').repeat(64),handlePath:['synthetic-window'],widthM:apertures[0].widthM,segmentM:apertures[0].segmentM,netAreaM2:4*c.L,issues:[]});
  }
  const nativeReview={kind:'window-revision-review/1',projectId:c.id,levelId:'L',roomId:'R',openingId:'F',frameId:'synthetic',units:'m',sourceReplayVerified:true,twoEndedRoomSupport:true,candidateOnly:true,engineeringApproved:false,height:{state:'confirmed',valueM:c.h,source},previousSourceSHA256:native[0].sourceSHA256,before:native[0],after:native[1]};
  const input={beforeProject:p0,afterProject:p1,beforeCoordination:coord[0],afterCoordination:coord[1],nativeReview,expectedNativeReviewSHA256:await hashJSON(nativeReview),expectedBeforeCoordinationSHA256:await hashJSON(coord[0]),expectedAfterCoordinationSHA256:await hashJSON(coord[1]),nativeToModelOffsetM:[0,0],frameSource:source,finish:{wallId:'W',side:c.side,bottomM:0,topM:c.H,skirtingHeightM:.1,measurementSource:source,currency:'CNY',revealDetails:[{openingId:'F',depthM:{start:.05,end:.05,head:.05,sill:.05},source},{openingId:'D',depthM:{start:.05,end:.05,head:.05,sill:0},source}],rates:{wall:{value:50,source,region:'synthetic',date:'2026-12-29'},skirting:null,reveal:null}}};
  const saved=JSON.stringify(input),result=await compareWindowFinishRevision(input),digest=await hashJSON(input),T=c.parts.reduce((s,v)=>s+v,0);
  near(result.netFaceDeltaM2,-(c.newWidth-c.width)*c.h);assert.equal(result.budget.totalDelta,null);
  assert.deepEqual(result.before.finish.patches.filter(p=>p.openingId==='D'),result.after.finish.patches.filter(p=>p.openingId==='D'));
  const receivedPackages=[];
  for(const [i,side] of ['before','after'].entries()){
    const width=i?c.newWidth:c.width,area=c.L*c.H-width*c.h-.8*2.1,draw=createWindowFinishSheets(result,projects[i],side,digest),[plan,section]=draw.index.sheets.slice(-2),host=draw.index.hostConstruction;
    const pinned=await createPinnedWindowFinishSheets(result,input,side,digest);
    // Receive actual persisted sheets and reject independent index/file substitutions.
    const receiveDir=mkdtempSync(join(tmpdir(),'ta-window-receive-'));
    try{
      writeFileSync(join(receiveDir,'index.json'),JSON.stringify(pinned.index));
      for(const f of pinned.files)writeFileSync(join(receiveDir,f.name.split('/').at(-1)),f.content);
      const received={index:JSON.parse(readFileSync(join(receiveDir,'index.json'),'utf8')),files:pinned.files.map(f=>({name:f.name,mime:f.mime,content:readFileSync(join(receiveDir,f.name.split('/').at(-1)))}))};
      receivedPackages.push(received);
      const receipt=await receivePinnedWindowFinishSheets(result,input,side,digest,received);
      assert.equal(receipt.state,'producer-replayed-exact-bytes');assert.equal(receipt.files.length,pinned.files.length);
      assert.equal(receipt.projectSHA256,result[side].projectSHA256);assert.equal(receipt.inputSHA256,digest);assert.equal(receipt.targetClientReceivingVerified,false);assert.equal(receipt.quantityEligible,false);
      for(const f of receipt.files)assert.equal(f.sha256,await sha256(received.files.find(a=>a.name===f.name).content));
      for(const mutate of [
        r=>{r.index.projectRevision++;},r=>{r.index.materialSchedule.table.rows[0].netVolumeM3+=1;},
        r=>{r.files[0].content[0]^=1;},r=>{r.files.find(f=>f.mime==='image/svg+xml').content[0]^=1;},
        r=>{r.files.pop();},r=>{r.files.push(structuredClone(r.files[0]));},
        r=>{r.files[0].mime='text/plain';},r=>{r.files[0].name='../foreign.dxf';},
        r=>{r.files[0].name=r.files[0].name.replace(/\.dxf$/,'.other.dxf');}
      ]){
        const bad=structuredClone(received);mutate(bad);
        await assert.rejects(receivePinnedWindowFinishSheets(result,input,side,digest,bad));
      }
      await assert.rejects(receivePinnedWindowFinishSheets(result,input,side,'0'.repeat(64),received),/pinned input digest mismatch/);
      const unchanged=await receivePinnedWindowFinishSheets(result,input,side,digest,received);assert.deepEqual(unchanged,receipt);
    }finally{rmSync(receiveDir,{recursive:true,force:true});}
    assert.deepEqual(pinned.files,draw.files);assert.equal(pinned.index.sourceReplay.state,'replayed-candidate');
    assert.equal(pinned.index.sourceReplay.inputSHA256,digest);assert.equal(pinned.index.sourceReplay.quantityEligible,false);
    assert.deepEqual(pinned.index.sourceReplay.revealSourceReceipt,result[side].finish.revealSourceReceipt);
    assert.deepEqual(pinned.index.sourceReplay.budget,result[side].finish.budget);assert.deepEqual(pinned.index.sourceReplay.quantities,result[side].finish.quantities);assert.equal(draw.index.sourceReplay,undefined);
    near(host.netHostAreaM2,area);assert.equal(host.quantityEligible,false);assert.equal(draw.index.readyForConstruction,false);
    near(draw.index.worldFrame.faceOffsetM,(c.side==='left'?1:-1)*T/2);
    let v=-T/2;host.layers.forEach((l,j)=>{assert.equal(l.materialId,'M'+j);near(l.v0M,v);v+=c.parts[j];near(l.v1M,v);near(l.netVolumeM3,area*c.parts[j]);});
    for(const s of [plan,section]){
      const {cut,dimensions}=s.diagram,ref=s.sourceReferences[0],isPlan=cut.fixedAxis==='z';
      assert.equal(cut.constructionLayers.length,c.parts.length);assert.equal(s.diagram.lines.length,cut.solidIntervalsM.length*(4+c.parts.length-1));
      assert.equal(cut.layerDimensions.length,c.parts.length);
      const anchor=cut.solidIntervalsM.at(-1)[1];let normal=-T/2;
      for(const [j,link] of cut.layerDimensions.entries()){
        assert.equal(link.layerIndex,j);assert.equal(link.typeId,'WT');assert.equal(link.materialId,'M'+j);near(link.thicknessM,c.parts[j]);
        const d=dimensions[link.dimensionIndex],r=ref.dimensions[link.dimensionIndex];
        const point=v=>isPlan?[anchor,v]:[v,anchor];
        assert.deepEqual(d.a,point(normal));normal+=c.parts[j];assert.deepEqual(d.b,point(normal));
        assert.deepEqual(r.a,d.a);assert.deepEqual(r.b,d.b);near(r.lengthMm,c.parts[j]*1000);
        assert.ok(isPlan?d.offset<0:d.offset>0);
      }
      near(normal,T/2);
    }
    const revealSheets=draw.index.sheets.filter(s=>s.diagram.openingId==='F'&&s.diagram.edge);
    assert.equal(revealSheets.length,4);
    for(const {diagram:d} of revealSheets){
      const receipt=d.geometryReceipt;
      assert.equal(receipt.source,source);near(receipt.depthM,.05);
      near(receipt.edgeLengthM,['start','end'].includes(d.edge)?c.h:width);
      near(receipt.edgeLengthM*receipt.depthM,d.areaM2);
      assert.equal(receipt.quantityEligible,false);
    }
    const schedule=draw.index.materialSchedule;
    assert.equal(schedule.wallId,'W');assert.equal(schedule.typeId,'WT');assert.equal(schedule.levelId,'L');
    assert.deepEqual(schedule.openingIds,['F','D']);assert.equal(schedule.quantityEligible,false);
    near(schedule.grossAreaM2,c.L*c.H);near(schedule.deductedAreaM2,width*c.h+.8*2.1);near(schedule.netAreaM2,area);
    assert.equal(schedule.table.rows.length,c.parts.length);
    schedule.table.rows.forEach((r,j)=>{assert.equal(r.layer,j+1);assert.equal(r.materialId,'M'+j);near(r.thicknessMm,1000*c.parts[j]);near(r.grossVolumeM3,c.L*c.H*c.parts[j]);near(r.deductedVolumeM3,(width*c.h+.8*2.1)*c.parts[j]);near(r.netVolumeM3,area*c.parts[j]);near(r.grossVolumeM3-r.deductedVolumeM3,r.netVolumeM3);});
    assert.equal(schedule.sheets.length,1);
    assert.deepEqual([...new Set(schedule.sheets[0].sourceReferences.map(r=>r.rowIndex))],c.parts.map((_,j)=>j));
    assert.equal(draw.files.filter(f=>f.name.includes('-material-')).length,2);
    assert.equal(draw.files.length,16);
    if(process.env.TA_LAYER_DIR){const dir=join(process.env.TA_LAYER_DIR,c.id,side);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'index.json'),JSON.stringify(draw.index));for(const f of draw.files)writeFileSync(join(dir,f.name.split('/').at(-1)),f.content);}
  }
  await assert.rejects(receivePinnedWindowFinishSheets(result,input,'after',digest,receivedPackages[0]),/received sheet index differs/);

  // Round-trip both revision inventories through the real bounded ZIP codec.
  // This is a professional supplement, not the integration-owned full archive.
  const archiveDir=mkdtempSync(join(tmpdir(),'ta-window-zip-'));
  try{
    const root='room-coordination/window-finish/';
    const archiveFiles=receivedPackages.flatMap((pkg,i)=>[...pkg.files,{name:root+['before','after'][i]+'-sheets.json',mime:'application/json',content:JSON.stringify(pkg.index)}]);
    const path=join(archiveDir,'window-supplement.zip');
    const archive=createDesignArchive(archiveFiles);writeFileSync(path,archive);
    const actual=readFileSync(path);assert.equal(await sha256(actual),await sha256(archive));
    const extract=async bytes=>{
      const entries=await readBCFArchive(bytes);
      assert.equal(entries.size,archiveFiles.length);
      return ['before','after'].map((side,i)=>({index:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(entries.get(root+side+'-sheets.json'))),
        files:receivedPackages[i].files.map(f=>({name:f.name,mime:f.mime,content:entries.get(f.name)}))}));
    };
    const restored=await extract(actual);
    for(const [i,side] of ['before','after'].entries()){
      const receipt=await receivePinnedWindowFinishSheets(result,input,side,digest,restored[i]);
      assert.equal(receipt.files.length,16);assert.equal(receipt.targetClientReceivingVerified,false);
    }
    // Repack with correct ZIP CRC, but wrong content under the correct new name.
    const bad=structuredClone(archiveFiles),target=bad.find(f=>f.name===receivedPackages[1].files[0].name);
    target.content=receivedPackages[0].files[0].content;
    const repacked=await extract(createDesignArchive(bad));
    await assert.rejects(receivePinnedWindowFinishSheets(result,input,'after',digest,repacked[1]),/received sheet differs/);
    // A changed after-index cannot be made current by a fresh archive CRC.
    const mixed=structuredClone(archiveFiles);
    mixed.find(f=>f.name===root+'after-sheets.json').content=JSON.stringify(receivedPackages[0].index);
    const mixedPackages=await extract(createDesignArchive(mixed));
    await assert.rejects(receivePinnedWindowFinishSheets(result,input,'after',digest,mixedPackages[1]),/received sheet index differs/);
    assert.equal(await sha256(readFileSync(path)),await sha256(archive));
    console.log('professional supplement ZIP',c.id,'entries',archiveFiles.length,'bytes',archive.length,'SHA256',await sha256(archive));
  }finally{rmSync(archiveDir,{recursive:true,force:true});}
  assert.equal(JSON.stringify(input),saved);
  // The integration caller must pass the full decoded inventory, not a filtered list.
  {
    const root='room-coordination/window-finish/';
    const other={name:'other-discipline/unchanged.txt',mime:'text/plain',content:'unrelated synthetic member'};
    const members=[...receivedPackages.flatMap((pkg,i)=>[...pkg.files,{name:root+['before','after'][i]+'-sheets.json',mime:'application/json',content:JSON.stringify(pkg.index)}]),other];
    const dir=mkdtempSync(join(tmpdir(),'ta-window-complete-archive-'));
    try{
      const path=join(dir,'delivery.zip');writeFileSync(path,createDesignArchive(members));
      const bytes=readFileSync(path),originalHash=await sha256(bytes),entries=await readBCFArchive(bytes);
      const receipt=await receivePinnedWindowFinishArchive(result,input,digest,entries);
      assert.equal(receipt.state,'both-revisions-replayed-exact-bytes');
      assert.equal(receipt.inputSHA256,digest);assert.equal(receipt.wholeBuildingVerified,false);assert.equal(receipt.targetClientReceivingVerified,false);
      assert.deepEqual(receipt.receipts.map(r=>[r.side,r.projectRevision,r.files.length]),[['before',1,16],['after',2,16]]);
      assert.deepEqual(await receivePinnedWindowFinishArchive(result,input,digest,entries),receipt);
      assert.equal(new TextDecoder().decode(entries.get(other.name)),other.content);
      const afterFile=receivedPackages[1].files[0],beforeIndex=root+'before-sheets.json',afterIndex=root+'after-sheets.json';
      const cases=[
        [a=>a.push({...afterFile,name:root+'after-sheets/unexpected.dxf'}),/inventory mismatch/],
        [a=>a.push({...afterFile,name:root+'after-sheets/unexpected.txt'}),/unexpected archive sheet type/],
        [a=>a.push({...afterFile,name:root+'after-sheets-shadow.dxf'}),/unexpected archive sheet path/],
        [a=>a.splice(a.findIndex(f=>f.name===beforeIndex),1),/missing archive sheet index/],
        [a=>a.splice(a.findIndex(f=>f.name===afterFile.name),1),/inventory mismatch/],
        [a=>{a.find(f=>f.name===afterIndex).content=JSON.stringify(receivedPackages[0].index);},/received sheet index differs/],
        [a=>{a.find(f=>f.name===afterIndex).content='not JSON';},/JSON|Unexpected/],
        [a=>{a.find(f=>f.name===afterFile.name).name=afterFile.name.replace('after-sheets','AFTER-SHEETS');},/unexpected archive sheet path|交付文件与目录冲突/]
      ];
      for(const [mutate,pattern] of cases){const changed=structuredClone(members);mutate(changed);const decoded=await readBCFArchive(createDesignArchive(changed));await assert.rejects(receivePinnedWindowFinishArchive(result,input,digest,decoded),pattern);}
      await assert.rejects(receivePinnedWindowFinishArchive(result,input,'f'.repeat(64),entries),/pinned input digest mismatch/);
      assert.equal(await sha256(readFileSync(path)),originalHash);assert.equal(JSON.stringify(input),saved);
      console.log('complete inventory',c.id,'entries',entries.size,'bytes',bytes.length,'negatives',cases.length+1,'SHA256',originalHash);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
  const badInput=structuredClone(input);badInput.finish.revealDetails[0].depthM.head+=.01;
  await assert.rejects(createPinnedWindowFinishSheets(result,badInput,'after',digest),/pinned input digest mismatch/);
  for(const mutate of [
    f=>{const p=f.patches.find(p=>p.role==='reveal'&&p.openingId==='F'&&p.edge==='head');const sign=c.side==='left'?1:-1;p.vertices[2][1]-=sign*.02;p.vertices[3][1]-=sign*.02;p.areaM2+=c.newWidth*.02;const e=f.revealSourceReceipt.edges.find(e=>e.openingId==='F'&&e.edge==='head');e.declaredDepthM+=.02;e.areaM2+=c.newWidth*.02;},
    f=>{f.patches.find(p=>p.role==='reveal'&&p.openingId==='F').source='other source';},
    f=>{f.quantities.find(q=>q.role==='wall').amount+=1;f.budget.knownSubtotal+=1;},
    f=>{f.budget.total=0;},
    f=>{delete f.revealSourceReceipt;},
    f=>{f.sourceProjectKey='a'.repeat(64);}
  ]){
    const altered=structuredClone(result);mutate(altered.after.finish);
    await assert.rejects(createPinnedWindowFinishSheets(altered,input,'after',digest),/pinned finish source mismatch|foreign/);
  }
  // Full pinned replay must reject metadata and the opposite revision, not only selected patches.
  for(const mutate of [
    r=>r.roomId='other',r=>r.frameId='other',r=>r.openingId='D',
    r=>r.before.sourceSHA256='c'.repeat(64),r=>r.after.coordinationSHA256='c'.repeat(64),
    r=>r.before.finish.quantities[0].areaM2+=1,r=>r.budget.totalDelta=0,
    r=>r.after.finish.budget.total=0,r=>r.after.finish.revealSourceReceipt.edges[0].declaredDepthM+=.01,
    r=>r.quantityEligible=true
  ]){
    const altered=structuredClone(result);mutate(altered);
    await assert.rejects(createPinnedWindowFinishSheets(altered,input,'after',digest),/pinned finish source mismatch/);
  }
  const foreign=structuredClone(result);foreign.after.projectSHA256='f'.repeat(64);
  await assert.rejects(createPinnedWindowFinishSheets(foreign,input,'after',digest),/pinned project digest mismatch/);
  for(const mutate of [p=>p.bim.materials.pop(),p=>p.bim.types[0].construction.layers[0].thickness=0,p=>p.bim.types.pop()]){
    const bad=structuredClone(input);for(const side of ['before','after']){mutate(bad[side+'Project']);bad[side+'Coordination'].projectSHA256=await hashJSON(bad[side+'Project']);bad['expected'+side[0].toUpperCase()+side.slice(1)+'CoordinationSHA256']=await hashJSON(bad[side+'Coordination']);}
    await assert.rejects(compareWindowFinishRevision(bad),/typed or demolished host/);
  }
  const stale=structuredClone(p1);stale.bim.types[0].construction.layers[0].name='stale';assert.throws(()=>createWindowFinishSheets(result,stale,'after',digest),/stale host construction/);
  const wrong=structuredClone(p1);wrong.revision++;assert.throws(()=>createWindowFinishSheets(result,wrong,'after',digest),/foreign/);
  // A revision number is not a geometry pin. Width, position, sill and sibling
  // aperture changes must not mix new cuts with prior quantity/finish patches.
  for(const mutate of [p=>p.bim.authoring.openings[0].width+=.25,
    p=>p.bim.authoring.openings[0].offset+=.15,p=>p.bim.authoring.openings[0].sill+=.1,
    p=>p.bim.authoring.openings[1].width+=.1]){
    const sameRevision=structuredClone(p1);mutate(sameRevision);
    assert.equal(sameRevision.revision,p1.revision);
    assert.notEqual(await hashJSON(sameRevision),result.after.projectSHA256);
    assert.throws(()=>createWindowFinishSheets(result,sameRevision,'after',digest),/stale host sheet geometry/);
  }
  for(const mutate of [h=>h.netHostAreaM2+=1,h=>h.layers[0].netVolumeM3+=.1,h=>h.layers[0].netVolumeM3=Infinity,h=>h.quantityEligible=true]){
    const tampered=structuredClone(result);mutate(tampered.after.finish.hostConstruction);
    assert.throws(()=>createWindowFinishSheets(tampered,p1,'after',digest),/stale host material quantities/);
  }
  for(const mutate of [
    p=>p.vertices.forEach(v=>v[0]+=.1),
    p=>p.vertices.forEach(v=>v[2]+=.1),
    p=>{const y=p.vertices[0][1];p.vertices.forEach(v=>v[1]=2*y-v[1]);},
    p=>p.source='',
    p=>p.areaM2+=.01,
    p=>p.vertices[2][0]+=.01
  ]){
    const altered=structuredClone(result);
    mutate(altered.after.finish.patches.find(p=>p.role==='reveal'&&p.openingId==='F'));
    assert.throws(()=>createWindowFinishSheets(altered,p1,'after',digest),/invalid reveal geometry or source/);
  }
  const duplicate=structuredClone(result);
  duplicate.after.finish.patches.push(structuredClone(duplicate.after.finish.patches.find(p=>p.role==='reveal'&&p.openingId==='F')));
  assert.throws(()=>createWindowFinishSheets(duplicate,p1,'after',digest),/duplicate reveal edge/);
  const legacy=structuredClone(result);delete legacy.after.hostSheetSource;
  assert.throws(()=>createWindowFinishSheets(legacy,p1,'after',digest),/stale host sheet geometry/);
  assert.equal(JSON.stringify(input),saved);
});
