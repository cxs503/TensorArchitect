import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {coordinateAuthoredCeilingTerminals as coordinate,recalculateAuthoredCeilingTerminalRevision as recalc} from '../../dist/core/mep-layout/authored-ceiling-terminal.js';
const source='public synthetic geometry, measurement and rate conditions',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]}),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const c of [{use:'residential',w:3.6,v:4.4,d:4.2,t:.2,delta:.2},{use:'office',w:5.4,v:6.2,d:5.2,t:.24,delta:.4}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:2,width:28,depth:18,name:'Synthetic '+c.use});
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected room pairs',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]},t=c.t/2,x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 p.bim.systems.push({id:'AIR',name:'Synthetic air',discipline:'mechanical',description:source});
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',n=(j,k)=>pre+'N'+j+k,w=j=>pre+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,b,e] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...b),endNodeId:n(...e),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:pre+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0},{id:pre+'WIN',wallId:w(0),kind:'window',offset:1,width:1,height:1,sill:.9});
  for(let j=0;j<2;j++)a.rooms.push({id:pre+'R'+j,levelId:l.id,kind:c.use,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
  const elem=(id,category,geometry)=>({id,name:id,category,levelId:l.id,typeId:null,materialId:null,systemId:'AIR',phase:'new',locked:false,description:source,classification:null,properties:[],geometry});
  p.bim.elements.push(elem(pre+'DUCT','duct',{kind:'segment',section:'rectangle',start:[x[0]+t+.4,y[0]+t+2,3.05],end:[x[1]-t-.4,y[0]+t+2,3.05],width:.3,height:.2,wallThickness:.005}));
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p),digest=await hashJSON(p),pairs=[],routes=[];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',rooms=[];
  for(let j=0;j<2;j++){
   const o={expectedProjectSHA256:digest,expectedRevision:p.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(p,o);
   rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:p.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
  }
  pairs.push({openingId:pre+'D',rooms});routes.push({segmentId:pre+'DUCT',geometrySource:source,wrappingM:.02,wrappingSource:source,requiredClearanceM:.03,clearanceSource:source});
 }
 const before={project:p,finishOptions:{expectedProjectSHA256:digest,expectedRevision:p.revision,pairs},routes,terminals:[]};
 const b=await coordinate(before); assert.ok(b.manifest.levels.every(l=>l.scopeClear));
 const current=structuredClone(before);current.project.bim.authoring.openings.find(o=>o.id==='L1-WIN').width+=c.delta;current.project.revision++;current.project=normalizeBuildingProject(current.project);
 await assert.rejects(coordinate(current),/stale project/);
 async function bind(i){const d=await hashJSON(i.project);i.finishOptions.expectedProjectSHA256=d;i.finishOptions.expectedRevision=i.project.revision;for(const pair of i.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=d;o.expectedRevision=i.project.revision;}}
 await bind(current);const result=await recalc({previous:before,current,expectedPreviousInputsSHA256:await hashJSON(before)}),r=result.revision;
 // Independent closed-form difference: net wall face -height*delta, head+sill reveal +2*depth*delta; floor/ceiling/skirting unchanged.
 const delta=-10*c.delta+30*2*t*c.delta;near(r.knownSubtotalDelta,delta);
 const changed=r.rooms.filter(x=>x.changed).map(x=>x.spaceId);console.log(JSON.stringify({use:c.use,expectedDelta:delta,actualDelta:r.knownSubtotalDelta,changed}));
 assert.deepEqual(changed,['L1-R0']);const room=r.rooms.find(x=>x.spaceId==='L1-R0');near(room.finishKnownSubtotalDelta,delta);assert.equal(room.finishChanged,true);assert.equal(room.worldGeometryChanged,false);assert.equal(room.coordinationTransition,'clear-unchanged');
 assert.equal(JSON.stringify(p),original);assert.ok(result.manifest.levels.every(l=>l.scopeClear));
 // Sequential duct change on same window revision: no new finish quantities, coordination total blocked.
 const duct=structuredClone(current);const g=duct.project.bim.elements.find(e=>e.id==='L1-DUCT').geometry;g.start[2]=g.end[2]=2.55;duct.project.revision++;duct.project=normalizeBuildingProject(duct.project);await bind(duct);
 const next=await recalc({previous:current,current:duct,expectedPreviousInputsSHA256:await hashJSON(current)});near(next.revision.knownSubtotalDelta,0);assert.equal(next.revision.currentCoordinatedSelectedFinishTotal,null);assert.ok(next.revision.rooms.every(x=>!x.finishChanged));assert.ok(next.revision.rooms.filter(x=>x.spaceId.startsWith('L0')).every(x=>!x.changed));
 // Null rate remains explicitly unpriced and does not become zero total.
 const missing=structuredClone(before);missing.finishOptions.pairs[1].rooms[0].selections.find(s=>s.wallId==='L1-W0').rates.wall=null;const m=await coordinate(missing);assert.equal(m.manifest.coordinatedSelectedFinishTotal,null);assert.ok(m.manifest.levels[1].rooms[0].finishMeasurement.lines.some(l=>l.wallId==='L1-W0'&&l.role==='wall'&&l.amount===null));
 console.log(JSON.stringify({use:c.use,ductReview:true,missingRatePreserved:true,originalUnchanged:true}));
}
