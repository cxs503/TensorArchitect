import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {coordinateAuthoredCeilingTerminals,recalculateAuthoredCeilingTerminalRevision} from '../../dist/core/mep-layout/authored-ceiling-terminal.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
assert.equal(process.argv.length,3,'usage: node scripts/project-acceptance/replay-finish-service-revision.mjs NEW_DIRECTORY');
const out=path.resolve(process.argv[2]);fs.mkdirSync(out);
const source='public synthetic explicitly declared geometry and rates',near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b),rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const summary=[];
for(const c of [{use:'residential',kind:'residential',w:3.6,v:4.4,d:4.2,t:.2,ductWidth:.3},{use:'office',kind:'office',w:5.4,v:6.2,d:5.2,t:.24,ductWidth:.5}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:2,width:28,depth:18,name:'Synthetic '+c.use});
 // Discard the default office layout completely; authored walls, room inner faces, shared doors and program are independently defined below.
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected authored room pairs only',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]}, t=c.t/2, x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 p.bim.systems.push({id:'AIR',name:'Synthetic air',discipline:'mechanical',description:source});
 for(const [i,l] of p.levels.entries()){
  const prefix='L'+i+'-',n=(j,k)=>prefix+'N'+j+k,w=j=>prefix+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,beg,end] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...beg),endNodeId:n(...end),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:prefix+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0});
  for(let j=0;j<2;j++)a.rooms.push({id:prefix+'R'+j,levelId:l.id,kind:c.kind,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
  const element=(id,category,geometry)=>({id,name:id,category,levelId:l.id,typeId:null,materialId:null,systemId:'AIR',phase:'new',locked:false,description:source,classification:null,properties:[],geometry});
  p.bim.elements.push(element(prefix+'DUCT','duct',{kind:'segment',section:'rectangle',start:[x[0]+t+.4,y[0]+t+2,3.05],end:[x[1]-t-.4,y[0]+t+2,3.05],width:c.ductWidth,height:.2,wallThickness:.005}));
  p.bim.elements.push(element(prefix+'EQ','equipment',{kind:'box',x:x[0]+t+1,y:y[0]+t+.7,z:2.57,width:.4,depth:.4,height:.3,rotation:0}));
 }
 p=normalizeBuildingProject(p);const initial=JSON.stringify(p),digest=await hashJSON(p),pairs=[],routes=[],terminals=[];
 for(const [i,l] of p.levels.entries()){
  const prefix='L'+i+'-',rooms=[];
  for(let j=0;j<2;j++){
   const o={expectedProjectSHA256:digest,expectedRevision:p.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(p,o);
   const ceiling=face(2.6,50);if(j===0)ceiling.exclusions.push({id:prefix+'OPEN',x:.9,y:.6,width:.6,depth:.6,source});
   rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling,requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'W6'?[{openingId:prefix+'D',depthM:{start:t,end:t,head:t,sill:0},source}]:[]})))});
  }
  pairs.push({openingId:prefix+'D',rooms});routes.push({segmentId:prefix+'DUCT',geometrySource:source,wrappingM:.02,wrappingSource:source,requiredClearanceM:.03,clearanceSource:source});terminals.push({spaceId:prefix+'R0',openingId:prefix+'OPEN',equipmentId:prefix+'EQ',geometrySource:source,requiredEdgeGapM:.05,gapSource:source});
 }
 const previous={project:p,finishOptions:{expectedProjectSHA256:digest,expectedRevision:p.revision,pairs},routes,terminals},before=await coordinateAuthoredCeilingTerminals(previous);
 assert.ok(before.manifest.levels.every(l=>l.scopeClear),JSON.stringify(before.manifest.levels.map(l=>l.rooms.map(r=>r.issues))));
 const current=structuredClone(previous),g=current.project.bim.elements.find(e=>e.id==='L1-DUCT').geometry;g.start[2]=g.end[2]=2.55;current.project.revision++;current.project=normalizeBuildingProject(current.project);
 await assert.rejects(coordinateAuthoredCeilingTerminals(current),/stale project/);
 const nextSHA=await hashJSON(current.project);current.finishOptions.expectedProjectSHA256=nextSHA;current.finishOptions.expectedRevision=current.project.revision;for(const pair of current.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=nextSHA;o.expectedRevision=current.project.revision;}
 const next=await recalculateAuthoredCeilingTerminalRevision({previous,current,expectedPreviousInputsSHA256:await hashJSON(previous)}),r=next.revision;
 assert.ok(next.manifest.levels[0].scopeClear);assert.equal(next.manifest.levels[1].scopeClear,false);assert.equal(r.currentCoordinatedSelectedFinishTotal,null);assert.equal(r.knownSubtotalDelta,0);assert.equal(r.coordinatedSelectedFinishDelta,null);assert.ok(r.rooms.filter(x=>x.levelId===p.levels[0].id).every(x=>!x.changed));assert.ok(r.rooms.some(x=>x.spaceId==='L1-R0'&&x.coordinationTransition==='introduced-review'));assert.equal(JSON.stringify(p),initial);
 for(const l of next.manifest.levels){near(l.rooms[0].ceilingNetM2,c.w*c.d-.36);near(l.rooms[1].ceilingNetM2,c.v*c.d);}
 const missing=structuredClone(current);delete missing.routes[0].geometrySource;await assert.rejects(coordinateAuthoredCeilingTerminals(missing));
 const dir=path.join(out,c.use);fs.mkdirSync(dir);for(const [label,input,result] of [['before',previous,before],['after',current,next]]){const ifc=exportBIMIFC(input.project);assert.deepEqual(importBIMIFC(ifc).project,input.project);fs.writeFileSync(path.join(dir,label+'.ifc'),ifc);fs.writeFileSync(path.join(dir,label+'.json'),JSON.stringify(result.manifest,null,2));for(const f of result.files){assert.equal(await sha256(f.content),f.sha256);fs.writeFileSync(path.join(dir,label+'-'+f.name),f.content);}}
 summary.push({use:c.use,rooms:4,selectedFinishSubtotal:before.manifest.knownSubtotal,afterKnownSubtotal:next.manifest.knownSubtotal,afterCoordinatedTotal:r.currentCoordinatedSelectedFinishTotal,affectedRooms:r.rooms.filter(x=>x.changed).map(x=>x.spaceId),firstLevelUnchanged:true,originalUnchanged:true,staleRejected:true,missingRejected:true,ifcRoundTrips:2,dxf:4});
}
console.log(JSON.stringify(summary,null,2));
