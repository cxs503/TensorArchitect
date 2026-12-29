import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {compareWindowFinishRevision} from '../../dist/core/interiors/window-finish-revision.js';
import {createWindowFinishSheets} from '../../dist/core/interiors/window-finish-sheets.js';
import {writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const source='independent synthetic interface inputs; not native acceptance';
const quote=value=>({value,source,region:'synthetic',date:'2026-12-29'});
for(const c of [{id:'residential',L:6,H:3,T:.2,z:3.6,anchor:'end',raw:1.25,width:1,newWidth:1.5,sill:1,h:1.2,starts:[3.75,3.25]},
  {id:'office',L:10,H:4,T:.32,z:8.4,anchor:'ratio',raw:.4,width:2,newWidth:3,sill:.8,h:2,starts:[3.2,2.8]}])test(c.id+' anchored window revision reaches finish and native CAD geometry',async()=>{
  const beforeProject={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:c.id,revision:1,buildings:[{id:'B',x:12,y:7}],levels:[{id:'L',buildingId:'B',elevation:c.z}],walls:[],openings:[],bim:{types:[],assignments:[],authoring:{nodes:[{id:'N0',buildingId:'B',x:0,y:0},{id:'N1',buildingId:'B',x:c.L,y:0}],walls:[{id:'W',levelId:'L',startNodeId:'N0',endNodeId:'N1',heightMode:'fixed',height:c.H,thickness:c.T}],rooms:[{id:'R',levelId:'L',profile:[[0,0],[c.L,0],[c.L,4],[0,4]],holes:[],boundary:[{wallId:'W',reverse:false}]}],openings:[{id:'F',wallId:'W',kind:'window',anchor:c.anchor,offset:c.raw,width:c.width,sill:c.sill,height:c.h},{id:'D',wallId:'W',kind:'door',anchor:'start',offset:.2,width:.8,sill:0,height:2.5}]}}};
  const afterProject=structuredClone(beforeProject);afterProject.revision++;afterProject.bim.authoring.openings[0].width=c.newWidth;
  const projects=[beforeProject,afterProject],coord=[],native=[];
  for(const [i,p] of projects.entries()){
    const apertures=p.bim.authoring.openings.map(o=>{const start=o.id==='F'?c.starts[i]:o.offset;return {openingId:o.id,wallId:o.wallId,kind:o.kind,widthM:o.width,heightM:o.height,offsetM:start,segmentM:[[start,0],[start+o.width,0]]};});
    coord.push({format:'tensorarchitect-room-opening-coordination/1',stage:'review-only',engineeringApproved:false,readyForConstruction:false,projectId:p.id,projectRevision:p.revision,projectSHA256:await hashJSON(p),rooms:[{spaceId:'R',levelId:'L',areaM2:4*c.L,geometryStatus:'provisional',apertures}]});
    const a=apertures[0];native.push({sourceSHA256:(i?'b':'a').repeat(64),handlePath:['synthetic-window'],widthM:a.widthM,segmentM:a.segmentM,netAreaM2:4*c.L,issues:[]});
  }
  const nativeReview={kind:'window-revision-review/1',projectId:c.id,levelId:'L',roomId:'R',openingId:'F',frameId:'synthetic',units:'m',sourceReplayVerified:true,twoEndedRoomSupport:true,candidateOnly:true,engineeringApproved:false,height:{state:'confirmed',valueM:c.h,source},previousSourceSHA256:native[0].sourceSHA256,before:native[0],after:native[1]};
  const input={beforeProject,afterProject,beforeCoordination:coord[0],afterCoordination:coord[1],nativeReview,expectedNativeReviewSHA256:await hashJSON(nativeReview),expectedBeforeCoordinationSHA256:await hashJSON(coord[0]),expectedAfterCoordinationSHA256:await hashJSON(coord[1]),nativeToModelOffsetM:[0,0],frameSource:source,finish:{wallId:'W',side:'left',bottomM:0,topM:c.H,skirtingHeightM:.1,measurementSource:source,currency:'CNY',revealDetails:[{openingId:'F',depthM:{start:.05,end:.05,head:.05,sill:.05},source},{openingId:'D',depthM:{start:.05,end:.05,head:.05,sill:0},source}],rates:{wall:quote(50),skirting:quote(100),reveal:null}}};
  const snapshot=JSON.stringify(input),r=await compareWindowFinishRevision(input),digest=await hashJSON(input);
  near(r.netFaceDeltaM2,-(c.newWidth-c.width)*c.h);near(r.candidateBudget.knownSubtotalDelta,50*r.netFaceDeltaM2);assert.equal(r.candidateBudget.totalDelta,null);assert.equal(r.budget.totalDelta,null);
  assert.deepEqual(r.before.finish.patches.filter(p=>p.openingId==='D'),r.after.finish.patches.filter(p=>p.openingId==='D'));
  for(const [i,side] of ['before','after'].entries()){
    const p=projects[i],width=p.bim.authoring.openings[0].width,result=createWindowFinishSheets(r,p,side,digest),[plan,section]=result.index.sheets.slice(-2);
    near(plan.diagram.cut.solidIntervalsM[1][1],c.starts[i]);near(plan.diagram.cut.solidIntervalsM[2][0],c.starts[i]+width);near(section.diagram.cut.fixedM,c.starts[i]+width/2);
    near(section.diagram.cut.worldOriginM[0],12+c.starts[i]+width/2);near(plan.sourceReferences[0].dimensions[0].lengthMm,1000*width);
    const reveal=r[side].finish.patches.find(p=>p.openingId==='F'&&p.edge==='start');near(reveal.vertices[0][0],12+c.starts[i]);
    assert.equal(result.index.readyForConstruction,false);assert.equal(result.files.length,14);
    if(process.env.TA_ANCHOR_DIR){const dir=join(process.env.TA_ANCHOR_DIR,c.id,side);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'index.json'),JSON.stringify(result.index));for(const f of result.files)writeFileSync(join(dir,f.name.split('/').at(-1)),f.content);}
  }
  assert.equal(JSON.stringify(input),snapshot);
  const wrong=structuredClone(input);wrong.afterCoordination.rooms[0].apertures[0].offsetM=c.raw;wrong.expectedAfterCoordinationSHA256=await hashJSON(wrong.afterCoordination);await assert.rejects(compareWindowFinishRevision(wrong),/span mismatch/);
  const stale=structuredClone(afterProject);stale.revision++;assert.throws(()=>createWindowFinishSheets(r,stale,'after',digest),/foreign/);
  const invalid=structuredClone(afterProject);invalid.bim.authoring.openings[0].offset=-1;assert.throws(()=>createWindowFinishSheets(r,invalid,'after',digest),/invalid or unsupported aperture/);
});
import './window-layer-cuts.test.mjs';
