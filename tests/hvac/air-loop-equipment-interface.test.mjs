import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {make} from './combined-air-loop.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {buildRoomAirReturnRoute} from '../../dist/core/hvac/room-air-return-route.js';
import {buildOutdoorExhaustRoute} from '../../dist/core/hvac/outdoor-exhaust-route.js';
import {buildAirLoopEquipmentInterface as solve} from '../../dist/core/hvac/air-loop-equipment-interface.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
const S='Public synthetic geometry, not manufacturer or statutory data';
async function fixture(){
 const c=await make(0,true),ri=c.returnPressureInput.returnInput,f=ri.roomServiceInput.fanInput,p=structuredClone(f.project),l=p.levels.find(x=>x.id==='L01'),b=p.buildings.find(x=>x.id===l.buildingId),origin=[b.x,b.y,l.elevation];
 const get=k=>p.bim.elements.find(e=>e.id===k),coil=get('coil'),recirc=get('recirc');coil.geometry.x=3;coil.geometry.y=1;recirc.geometry.x=2;recirc.geometry.y=2;recirc.geometry.rotation=90;
 p.bim.elements.push({...structuredClone(coil),id:'mixer',name:'mixer',geometry:{...coil.geometry,x:3,y:2}});
 const pt=(k,x,y,z)=>{const e=get(k),g=e.geometry,ll=p.levels.find(v=>v.id===e.levelId),bb=p.buildings.find(v=>v.id===ll.buildingId),t=g.rotation*Math.PI/180;return [bb.x+g.x+Math.cos(t)*x-Math.sin(t)*y,bb.y+g.y+Math.sin(t)*x+Math.cos(t)*y,ll.elevation+g.z+z];};
 const cases=[['collector-exhaust',pt('return-box',.2,0,.2),pt('EA-device',.4,.2,.2)],['collector-recirc',pt('return-box',0,.2,.2),pt('recirc',0,.2,.2)],['recirc-mixer',pt('recirc',.4,.2,.2),pt('mixer',0,.2,.2)],['outdoor-mixer',pt('OA-device',.4,.2,.2),pt('mixer',.4,.2,.2)],['mixer-coil',pt('mixer',.2,0,.2),pt('coil',.2,.4,.2)],['coil-fan',pt('coil',0,.2,.2),pt('fan',0,.2,.2)]];
 const connections=cases.map(([id,from,to],i)=>{const objectId='interface-duct-'+i,start=from.map((v,j)=>v-origin[j]),end=to.map((v,j)=>v-origin[j]);p.bim.elements.push({...structuredClone(coil),id:objectId,name:objectId,category:'duct',geometry:{kind:'segment',start,end,section:'rectangle',width:.3,height:.2,wallThickness:.01}});return {id,from:{pointM:from,source:S},to:{pointM:to,source:S},ducts:[{objectId,objectContextSHA256:'pending',direction:'start-to-end',source:S}]};});
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);c.loopInput.expectedProjectSHA256=f.expectedProjectSHA256;
 for(const o of [...c.loopInput.internal,...c.loopInput.recirculation])o.objectSHA256=await hashJSON(f.project.bim.elements.find(e=>e.id===o.objectId));
 const r=await buildRoomAirReturnRoute(ri);c.returnPressureInput.returnInputSHA256=r.results.association.inputSHA256;
 const er=await buildOutdoorExhaustRoute(c.externalPressureInput.routeInput);for(const condition of c.externalPressureInput.pathConditions)condition.routeInputSHA256=er.results.association.inputSHA256;
 for(const conn of connections){const d=conn.ducts[0],object=f.project.bim.elements.find(e=>e.id===d.objectId),level=f.project.levels.find(e=>e.id===object.levelId),building=f.project.buildings.find(e=>e.id===level.buildingId),system=f.project.bim.systems.find(e=>e.id===object.systemId);d.objectContextSHA256=await hashJSON({object,level,building,system});}
 return {combinedInput:c,mixerObjectId:'mixer',connections};
}
test('six current equipment interfaces have centerlines and remain pressure-provisional',async()=>{const x=await fixture(),y=await solve(x),r=y.results.equipmentInterfaces;assert.equal(r.interfaces.length,6);assert.equal(r.allCenterlinesConnected,true);assert.equal(r.pressureComplete,false);assert.equal(y.status,'requires-correction');assert.equal(y.readyForConstruction,false);assert.equal(y.results.association.inputSHA256,await hashJSON(x));const expected=[Math.sqrt(3.7**2+3.7**2+3.6**2),Math.sqrt(1.3**2+1.3**2+3.6**2),Math.sqrt(1.2**2+.2**2),Math.sqrt(1**2+1**2),.6,Math.sqrt(2.5**2+.5**2)];let max=0;for(let i=0;i<6;i++){const a=r.interfaces[i];max=Math.max(max,Math.abs(a.lengthM-expected[i]),a.maxGapM,Math.abs(a.segments[0].innerAreaM2-.28*.18));assert.ok(Math.abs(a.lengthM-expected[i])<1e-9,a.id+" "+a.lengthM+" "+expected[i]);assert.ok(a.maxGapM<1e-9);assert.equal(a.pressureStatus,'not-demonstrated');}console.log('interface reference',JSON.stringify({lengths:r.interfaces.map(x=>x.lengthM),maxError:max,uncovered:y.results.uncoveredSpaceIds.length,flow:y.results.fan.operatingPoint.flowM3S}));
 if(process.env.TA_INTERFACE_OUTPUT){const dir=process.env.TA_INTERFACE_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/input.json',JSON.stringify(x,null,2)+'\n');writeFileSync(dir+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(dir+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));const sheets=createProductionSheets(y,{projectName:'Synthetic air-loop interfaces',discipline:'hvac',taskId:'air-loop-equipment-interface',revision:1,inputSHA256:y.results.association.inputSHA256});for(const f of productionSheetFiles(sheets)){const name=f.name.split('/').at(-1);writeFileSync(dir+'/'+name,f.content);}console.log('reference sheets',sheets.length);}
});
test('missing and disconnected interfaces cannot pass; stale, duplicate and reused objects rejected',async()=>{let x=await fixture();x.connections.pop();let y=await solve(x);assert.equal(y.results.equipmentInterfaces.interfaces.at(-1).geometryStatus,'missing');assert.equal(y.status,'requires-correction');x=await fixture();x.connections[0].ducts[0].direction='end-to-start';y=await solve(x);assert.equal(y.results.equipmentInterfaces.interfaces[0].geometryStatus,'disconnected');assert.equal(y.results.equipmentInterfaces.allCenterlinesConnected,false);const bad=[x=>x.connections[0].ducts[0].objectContextSHA256='stale',x=>x.connections.push(x.connections[0]),x=>x.connections[0].from.pointM[0]+=.5,x=>x.connections[0].from.pointM=x.combinedInput.returnPressureInput.returnInput.collector.portM,x=>x.connections[1].ducts[0]=x.connections[0].ducts[0],x=>x.mixerObjectId='fan'];for(const change of bad){x=await fixture();change(x);await assert.rejects(()=>solve(x));}});

import {assessEquipmentStructure} from '../../dist/core/hvac/equipment-structure-coordination.js';
function structureCoordinationReference(assess){
 const g={kind:'box',x:0,y:0,z:0,width:1,depth:1,height:1,rotation:0};
 const e=(id,category,levelId,geometry,phase='new')=>({id,category,levelId,geometry,phase});
 const p={buildings:[{id:'B',x:10,y:20},{id:'C',x:10,y:20}],levels:[{id:'L1',buildingId:'B',elevation:3},{id:'L2',buildingId:'B',elevation:6},{id:'L3',buildingId:'C',elevation:3}],bim:{elements:[e('unit','equipment','L1',g),e('beam','beam','L2',{...g,z:-1.8}),e('column','column','L1',{...g,x:2}),e('touch','slab','L1',{...g,z:1}),e('unsupported','column','L1',{kind:'segment',start:[0,0,0],end:[0,0,1],section:'circle',diameter:.2,wallThickness:0}),e('demolished','beam','L1',g,'demolished'),e('other','beam','L3',g)]}};
 const margin=[0,1.25,0,0,0,.3],r=assess(p,[{objectId:'unit',marginsM:margin}]),row=k=>r.rows.find(v=>v.structureObjectId===k);
 const check=(ok,k)=>{if(!ok)throw Error(k);},near=(a,b)=>Math.abs(a-b)<1e-9;
 check(r.rows.length===4&&r.coverage.bodyCompared===3&&r.coverage.maintenanceCompared===3,'same-building live authored pair coverage');
 check(near(row('beam').bodyAxisOverlapM,-.2)&&near(row('beam').maintenanceAxisOverlapM,.1),'cross-level beam');
 check(near(row('column').bodyAxisOverlapM,-1)&&near(row('column').maintenanceAxisOverlapM,.25),'column maintenance');
 check(near(row('touch').bodyAxisOverlapM,0)&&row('touch').bodyStatus==='potential-contact-or-overlap','contact retained');
 check(near(row('beam').maintenanceCandidatePointM[2],4.25),'world candidate elevation');
 check(row('unsupported').bodyStatus==='blocked-geometry'&&r.coverage.unsupportedStructuralObjects[0]==='unsupported','unsupported explicit');
 const revised=JSON.parse(JSON.stringify(p));revised.bim.elements.find(v=>v.id==='beam').geometry.z=-1.5;
 const q=assess(revised,[{objectId:'unit',marginsM:margin}]);check(near(q.rows.find(v=>v.structureObjectId==='beam').maintenanceAxisOverlapM,-.2),'revision recomputation');
 const missing=assess(p,[{objectId:'unit',marginsM:null}]);check(missing.coverage.bodyCompared===3&&missing.coverage.maintenanceCompared===0,'missing margin isolation');
 const empty=assess({...p,bim:{elements:[p.bim.elements[0]]}},[{objectId:'unit',marginsM:margin}]);check(empty.coverage.equipmentWithoutObstacles[0]==='unit'&&!empty.readyForConstruction,'empty scope');
 return {baseline:r,revised:q,missing:missing.coverage,empty:empty.coverage};
}
test('authored structural obstacle bounds: cross-level, maintenance, contact, revision and missing coverage',()=>{structureCoordinationReference(assessEquipmentStructure);});

import {assessDuctStructure} from '../../dist/core/hvac/duct-structure-coordination.js';
function ductStructureReference(assess){
 const p={levels:[{id:'L1',buildingId:'B'},{id:'L2',buildingId:'B'},{id:'L3',buildingId:'C'}]};
 const d={ductObjectId:'D',ductLevelId:'L1',ductContextSHA256:'synthetic',insulationStatus:'explicit-insulation',boundKind:'insulated-conservative-bound',boundMinM:[0,0,3],boundMaxM:[3,.4,3.4]};
 const s=(id,level,min,max)=>({structureObjectId:id,structureLevelId:level,category:'beam',boundMinM:min,boundMaxM:max,geometryReason:min?null:'unsupported'});
 const beam=s('beam','L2',[1,-1,3.3],[2,1,3.8]),touch=s('touch','L1',[0,0,3.4],[1,1,4]),other=s('other','L3',[0,0,3],[1,1,4]),unknown=s('unknown','L1',null,null);
 const r=assess(p,[d,{...d,equipmentObjectId:'another'}],[beam,touch,other,unknown,{...beam,equipmentObjectId:'another'}]),get=(result,id)=>result.rows.find(x=>x.structureObjectId===id),near=(a,b)=>Math.abs(a-b)<1e-9,check=(v,msg)=>{if(!v)throw Error(msg);};
 check(r.coverage.expectedPairs===3&&r.coverage.ducts===1&&r.coverage.geometryCompared===2,'same building cross-level dedup');
 check(near(get(r,'beam').axisOverlapM,.1)&&near(get(r,'beam').candidatePointM[2],3.35),'beam overlap and location');
 check(get(r,'touch').status==='potential-contact-or-overlap'&&near(get(r,'touch').axisOverlapM,0),'contact');
 check(get(r,'unknown').status==='blocked-geometry','unsupported');
 const raised={...beam,boundMinM:[1,-1,3.6],boundMaxM:[2,1,4.1]},rev=assess(p,[d],[raised]);
 check(near(rev.rows[0].axisOverlapM,-.2)&&rev.rows[0].status==='separated-outer-bound','revised beam');
 const bare={...d,insulationStatus:'blocked-missing-insulation',boundKind:'bare-conservative-bound'},missing=assess(p,[bare],[{...raised,structureObjectId:'separate'},beam]);
 check(get(missing,'beam').status==='potential-bare-contact-or-overlap'&&get(missing,'beam').candidatePointM!==null,'bare candidate retained');
 check(get(missing,'beam').insulationConfirmed===false&&missing.coverage.insulationUnconfirmed===2&&get(missing,'separate').status==='blocked-insulation','bare separation blocked');
 const empty=assess(p,[d],[other]);check(empty.coverage.ductsWithoutObstacles[0]==='D'&&!empty.readyForConstruction,'empty scope');
 let refused=false;try{assess(p,[d,{...d,boundMaxM:[3,.4,4]}],[beam]);}catch(e){refused=e instanceof RangeError;}check(refused,'inconsistent repeated rows');
 return {checksPassed:9,baseline:r,revised:rev,missing,empty:empty.coverage};
}
test('duct structure projection: dedup, cross-level coordinates, contact, revised and missing insulation',()=>{ductStructureReference(assessDuctStructure);});

import {projectDuctStructureReviewSheet} from '../../dist/core/hvac/duct-structure-review-sheet.js';
import {productionSheetFiles as coordinationSheetFiles} from '../../dist/core/production-drawings.js';
function ductStructureSheetReference(projectSheet,filesFor,assess){
 const p={levels:[{id:'L1',buildingId:'B'},{id:'L2',buildingId:'B'}]};
 const d={ductObjectId:'D',ductLevelId:'L1',ductContextSHA256:'synthetic',insulationStatus:'explicit-insulation',boundKind:'insulated-conservative-bound',boundMinM:[0,0,3],boundMaxM:[3,.4,3.4]};
 const beam={structureObjectId:'beam',structureLevelId:'L2',category:'beam',boundMinM:[1,-1,3.3],boundMaxM:[2,1,3.8],geometryReason:null};
 const make=(s,rev)=>({association:{projectSHA256:rev.repeat(64),ductStructureInputSHA256:rev.repeat(64)},...assess(p,[d],[s])});
 const a=make(beam,'a'),b=make({...beam,boundMinM:[1,-1,3.6],boundMaxM:[2,1,4.1]},'b'),c=make({...beam,boundMinM:null,boundMaxM:null,geometryReason:'unsupported'},'c');
 const sheet=projectSheet(a,'D','beam'),revised=projectSheet(b,'D','beam'),blocked=projectSheet(c,'D','beam');
 const check=(ok,msg)=>{if(!ok)throw Error(msg);},near=(x,y)=>Math.abs(x-y)<1e-8;
 const refs=sheet.sourceReferences,plan=refs.find(x=>x.view==='XY plan projection'&&x.objectId==='D'),elev=refs.find(x=>x.view==='XZ elevation projection'&&x.candidatePointM);
 const den=Number(sheet.scaleLabel.split(':').at(-1));
 check(den===19,'independent common paper scale');
 check(near(plan.paperMaxMM[0]-plan.paperMinMM[0],3000/19),'editable duct length');
 check(near(elev.paperPointMM[1],85+350/19),'candidate elevation');
 check(sheet.primitives.filter(x=>x.type==='circle').length===2,'two candidate marks');
 check(revised.primitives.every(x=>x.type!=='circle')&&revised.sourceInputSHA256==='b'.repeat(64),'revised separation and version');
 check(blocked.sourceReferences.filter(x=>x.objectId==='beam').length===0&&blocked.primitives.some(x=>x.value==='Unplotted geometry: GEOMETRY'),'blocked geometry visible');
 const files=filesFor([sheet]),dxf=files.find(x=>x.name.endsWith('.dxf')).content,svg=files.find(x=>x.name.endsWith('.svg')).content;
 const pairs=dxf.trimEnd().split('\n');let count=0,lines=0;for(let i=0;i<pairs.length;i+=2){if(pairs[i]==='0'&&pairs[i+1]==='CIRCLE')count++;if(pairs[i]==='0'&&pairs[i+1]==='LINE')lines++;}
 check(count===2&&lines===sheet.primitives.filter(x=>x.type==='line').length&&dxf.includes('TA_SYSTEM')&&dxf.includes('TA_GEOMETRY'),'DXF native entities readback');
 check(svg.includes('Candidate XYZ (m): 1.5, 0.2, 3.35')&&svg.includes('<metadata>'),'SVG candidate and references');
 let rejected=false;try{projectSheet(a,'absent','beam');}catch(e){rejected=e instanceof RangeError;}check(rejected,'missing pair rejected');
 check(!sheet.engineeringApproved&&!sheet.readyForConstruction,'no acceptance');
 return {checksPassed:10,baseline:sheet,revised,blocked,files,revisedFiles:filesFor([revised]),blockedFiles:filesFor([blocked]),inputReceipts:[a,b,c]};
}
test('editable duct structure review sheet: independent scale, candidate elevation, native entities and revision',()=>{ductStructureSheetReference(projectDuctStructureReviewSheet,coordinationSheetFiles,assessDuctStructure);});

import {projectDuctStructureFloorAtlas} from '../../dist/core/hvac/duct-structure-floor-atlas.js';
function floorAtlasReference(projectAtlas,filesFor,assess){
 const levels=[1,2,3,4].map(i=>({id:'L'+i,buildingId:'B'})),p={levels};
 const ducts=levels.map((l,i)=>({ductObjectId:'D'+(i+1),ductLevelId:l.id,ductContextSHA256:'synthetic',insulationStatus:'explicit-insulation',boundKind:'insulated-conservative-bound',boundMinM:[0,0,3+4*i],boundMaxM:[3,.4,3.4+4*i]}));
 const beam=(id,level,z)=>({structureObjectId:id,structureLevelId:level,category:'beam',boundMinM:[1,-1,z],boundMaxM:[2,1,z+.5],geometryReason:null});
 const structures=[beam('B1','L2',3.3),beam('B2','L2',7.6),beam('B3','L3',11.4),{...beam('B4','L4',15.3),boundMinM:null,boundMaxM:null,geometryReason:'unsupported'}];
 const make=(s,v,d=ducts)=>({association:{projectSHA256:v.repeat(64),ductStructureInputSHA256:v.repeat(64)},...assess(p,d,s)});
 const ids=levels.map(l=>l.id),a=make(structures,'a'),b=make([{...structures[0],boundMinM:[1,-1,3.6],boundMaxM:[2,1,4.1]},...structures.slice(1)],'b'),c=make([],'c');
 const atlas=projectAtlas(a,ids),revised=projectAtlas(b,ids),empty=projectAtlas(c,ids);
 const check=(v,m)=>{if(!v)throw Error(m);},near=(x,y)=>Math.abs(x-y)<1e-8;
 check(atlas.sheets.length===4&&atlas.index.floors.every(f=>f.pairCount===4),'four floor sixteen pair coverage');
 check(atlas.index.floors.reduce((n,f)=>n+f.candidateCount,0)===2,'cross-floor candidate and touching');
 check(atlas.index.floors.every(f=>f.plottedObjects===4&&f.unplottedObjects[0].id==='B4'&&f.blockedPairCount===1),'dedup and missing geometry');
 const f=atlas.index.floors[0],pair=f.pairs.find(x=>x.structureId==='B1');
 check(pair.structureLevelId==='L2'&&near(pair.axisOverlapM,.1)&&near(pair.candidatePointM[2],3.35),'cross-floor coordinate');
 const sheet=atlas.sheets[0],den=Number(sheet.scaleLabel.split(':').at(-1)),d=sheet.sourceReferences.find(x=>x.view==='XY plan projection'&&x.objectId==='D1');
 check(near(d.paperMaxMM[0]-d.paperMinMM[0],3000/den),'independent plotted length');
 check(revised.index.floors[0].candidateCount===0&&revised.index.floors[2].candidateCount===1&&revised.sheets[0].sourceInputSHA256==='b'.repeat(64),'revision isolation');
 check(empty.index.unpairedDuctIds.length===4&&empty.sheets.every(s=>s.primitives.some(x=>x.value==='NO PAIRED OBJECTS - coverage not established.')),'empty coverage not pass');
 const files=filesFor(atlas.sheets);
 check(files.length===8,'eight editable files');
 for(const [i,s] of atlas.sheets.entries()){
  const dxf=files[2*i].content,svg=files[2*i+1].content,lines=dxf.trimEnd().split('\n');let circles=0,segments=0;for(let j=0;j<lines.length;j+=2){if(lines[j]==='0'&&lines[j+1]==='CIRCLE')circles++;if(lines[j]==='0'&&lines[j+1]==='LINE')segments++;}
  check(circles===2*atlas.index.floors[i].candidateCount&&segments===s.primitives.filter(x=>x.type==='line').length&&svg.includes('<metadata>'),'native DXF entity coverage / SVG metadata');
 }
 let rejected=false;try{projectAtlas({...a,rows:[...a.rows,a.rows[0]],coverage:{...a.coverage,expectedPairs:17}},ids);}catch(e){rejected=e instanceof RangeError;}check(rejected,'duplicate pair rejected');
 check(!atlas.readyForConstruction&&!atlas.index.engineeringApproved,'no construction approval');
 return {atlas,revised:revised.index,empty:empty.index,files,inputs:{project:p,ducts,structures,baseline:a,revised:b,empty:c}};
}
test('four-floor duct structure review atlas: pair coverage, cross-level locations, editable files and revision',()=>{floorAtlasReference(projectDuctStructureFloorAtlas,coordinationSheetFiles,assessDuctStructure);});
