import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFireWaterReviewSchedule,buildFireWaterSystemDrawings} from '../../dist/core/fire/fire-water-review-schedule.js';
const s='PUBLIC SYNTHETIC: explicit example, not statutory limits';
export function fixture(){
 const floors=[2,5,8,11];
 const nodes=[{id:'R',name:'R',kind:'reservoir',elevationM:0,headM:38,source:s},...floors.map((z,i)=>({id:'N'+(i+1),name:'N'+(i+1),kind:'junction',elevationM:z,demandM3S:0,minimumPressurePa:0,maximumPressurePa:1e6,limitSource:s,emitter:null,source:s}))];
 const links=floors.map((z,i)=>({id:'P'+(i+1),name:'P'+(i+1),kind:'resistance',from:'R',to:'N'+(i+1),coefficientHeadPerFlowPower:200000,exponent:2,source:s}));
 const outlets=floors.map((z,i)=>({id:'O'+(i+1),nodeId:'N'+(i+1),emitter:{coefficientM3SPerHeadPower:.001,exponent:.5,thresholdHeadM:0,source:s},minimumFlowM3S:.002,minimumPressurePa:100000,limitSource:s}));
 return {fireInput:{network:{basis:{source:s},fluid:{densityKgM3:1000,dynamicViscosityPaS:.001,gravityMS2:9.81,source:s},solver:{maximumIterations:150,flowToleranceM3S:1e-12,headToleranceM:1e-8},nodes,links},supply:{nodeId:'R',availableUsableVolumeM3:200,maximumSupplyFlowM3S:.05,source:s},outlets,scenarios:[{id:'normal-all',activeOutletIds:outlets.map(o=>o.id),durationS:1800,source:s},{id:'upper-only',activeOutletIds:['O4'],durationS:7200,source:s}]},outletLevels:floors.map((z,i)=>({outletId:'O'+(i+1),levelId:'L'+(i+1),source:s}))};
}
export function checks(build,check){
 const x=fixture(),before=JSON.stringify(x),a=build(x),q=[2,5,8,11].map(z=>Math.sqrt((38-z)/1200000)),close=(u,v,t)=>Math.abs(u-v)<=t;
 check(a.status==='pass-given-inputs','baseline given-inputs only');
 check(JSON.stringify(x)===before,'input immutable');
 check(a.outletRows.length===8&&a.linkRows.length===8&&a.levelRows.length===8&&a.scenarioRows.length===2,'four floors and two scenarios covered');
 for(let i=0;i<4;i++){
  const o=a.outletRows.find(r=>r.scenarioId==='normal-all'&&r.outletId==='O'+(i+1));
  check(close(o.flowM3S,q[i],1e-9)&&close(o.pressurePa,q[i]**2*1e6*9810,.01),'independent flow and pressure floor '+i);
  const p=a.linkRows.find(r=>r.scenarioId==='normal-all'&&r.linkId==='P'+(i+1));
  check(close(p.flowM3S,q[i],1e-9)&&close(p.computedHeadLossM,200000*q[i]**2,1e-6),'independent link '+i);
 }
 const total=q.reduce((s,v)=>s+v,0);
 check(close(a.scenarioRows[0].actualSupplyM3S,total,1e-9),'all outlets mass');
 check(close(a.scenarioRows[0].requiredVolumeM3,total*1800,1e-5),'all outlet volume');
 check(close(a.scenarioRows[1].requiredVolumeM3,q[3]*7200,1e-5),'upper outlet volume');
 check(a.maximumRequiredVolumeM3===Math.max(...a.scenarioRows.map(r=>r.requiredVolumeM3)),'alternative scenarios not summed');
 check(a.outletRows.filter(r=>r.scenarioId==='upper-only'&&r.selection==='inactive').every(r=>r.flowM3S===null&&r.pressurePa===null),'inactive outlet not presented as a calculation');
 check(a.scenarioRows.every(r=>Math.abs(r.globalContinuityResidualM3S)<1e-10&&r.energyResidualM<1e-8),'mass energy residual');
 check(a.files.length===4&&a.files.every(f=>f.content.startsWith('\ufeff')&&f.content.endsWith('\r\n')),'four editable UTF8 CSVs');
 check(a.files.find(f=>f.name==='fire-outlets.csv').content.includes('"normal-all","O1","N1","L1"'),'actual association preserved in CSV');
 check(!a.engineeringApproved&&!a.sourceModelBound&&!a.readyForConstruction,'no approval or BIM claim');
 const y=fixture();y.fireInput.supply.availableUsableVolumeM3=25;const b=build(y);
 check(b.status==='fail'&&b.scenarioRows.every(r=>r.storageStatus==='fail'),'storage failure despite unchanged outlet flows');
 check(b.outletRows.every((r,i)=>r.flowM3S===a.outletRows[i].flowM3S),'storage-only revision preserves hydraulic result');
 const z=fixture();z.outletLevels.pop();const c=build(z);
 check(c.status==='requires-review'&&c.missingLevelOutletIds.join(',')==='O4','missing level explicit, not invented');
 check(c.outletRows.filter(r=>r.outletId==='O4').every(r=>r.levelId===null&&r.flowM3S!==null),'missing association does not block valid calculation');
 const w=fixture();w.fireInput.scenarios=[w.fireInput.scenarios[1]];const d=build(w);
 check(d.status==='requires-review'&&d.untestedOutletIds.length===3&&d.outletRows.filter(r=>r.selection==='never-tested').length===3,'untested outlets retained');
 const n=fixture();n.fireInput.network.solver.maximumIterations=1;const e=build(n);
 check(e.status==='fail'&&e.outletRows.filter(r=>r.selection==='active').every(r=>r.flowM3S===null&&r.hydraulicState==='nonconverged'),'nonconvergence cannot become actual outlet flow');
 let rejected=false;try{const k=fixture();k.outletLevels.push(k.outletLevels[0]);build(k)}catch(e){rejected=/duplicate/.test(e.message)}check(rejected,'duplicate association rejected');
 rejected=false;try{const k=fixture();k.outletLevels[0].outletId='unknown';build(k)}catch(e){rejected=/unknown/.test(e.message)}check(rejected,'unknown association rejected');
 return {a,b,c,d,e,reference:q};
}
test('four-level fire water review, analytic branches, revised storage, partial association and solver failure',()=>checks(buildFireWaterReviewSchedule,(ok,label)=>assert.ok(ok,label)));

export function drawingFixture(){
 const reviewInput=fixture();
 return {reviewInput,layoutNodes:[{nodeId:'R',positionMm:[0,0],source:s},...reviewInput.fireInput.network.nodes.slice(1).map((n,i)=>({nodeId:n.id,positionMm:[3000,3000*(i+1)],source:s}))]};
}
export function drawingChecks(build,check){
 const x=drawingFixture(),a=build(x),near=(u,v)=>Math.abs(u-v)<1e-9;
 const parse=dxf=>{
  const p=dxf.trimEnd().split('\n'),out=[];let active=false,ent=null;
  for(let i=0;i<p.length;i+=2){const [k,v]=[p[i],p[i+1]];if(k==='2'&&v==='ENTITIES'){active=true;continue;}if(!active)continue;if(k==='0'){if(ent)out.push(ent);ent=v==='ENDSEC'?null:{type:v,fields:{}};if(v==='ENDSEC')break;}else if(ent)ent.fields[k]=v;}
  return out;
 };
 check(a.files.length===3&&a.drawings.length===2,'two scenario DXFs and register');
 check(a.drawings.every(d=>d.drawnLinkCount===4&&d.blockedLinkCount===0),'all four links drawn per scenario');
 const dxf=a.files[0].content,entities=parse(dxf),lines=entities.filter(e=>e.type==='LINE');
 check(dxf.includes('$INSUNITS\n70\n4\n')&&lines.length===4,'native mm DXF and four lines');
 check(lines.some(e=>e.fields['10']==='0'&&e.fields['20']==='0'&&e.fields['11']==='3000'&&e.fields['21']==='12000'),'actual declared coordinates read back');
 check(a.register.filter(v=>v.scenarioId==='normal-all').every((v,i)=>near(v.flowM3S,Math.sqrt((38-[2,5,8,11][i])/1200000))),'independent analytic flow in link register');
 check(entities.some(e=>e.type==='TEXT'&&e.fields['1'].includes('SCHEMATIC ONLY'))&&entities.some(e=>e.type==='TEXT'&&e.fields['1'].includes('NOT FOR CONSTRUCTION')),'review limits visible on drawing');
 check(a.files[1].content.includes('O1 inactive Q(m3/s)=UNKNOWN'),'inactive outlet is not a calculated discharge');
 const bInput=drawingFixture();bInput.layoutNodes[4].positionMm=[4200,14000];const b=build(bInput);
 check(parse(b.files[0].content).some(e=>e.type==='LINE'&&e.fields['11']==='4200'&&e.fields['21']==='14000'),'revised drawing coordinates');
 check(b.register.every((v,i)=>v.flowM3S===a.register[i].flowM3S),'drawing-only revision leaves hydraulic result unchanged');
 const cInput=drawingFixture();cInput.layoutNodes.pop();const c=build(cInput);
 check(c.status==='requires-review'&&c.drawings.every(d=>d.drawnLinkCount===3&&d.blockedLinkCount===1),'missing position isolates affected link');
 check(c.register.filter(v=>v.linkId==='P4').every(v=>v.drawingStatus==='missing-node-position'&&v.toXmm===null),'unknown location is not fabricated');
 const dInput=drawingFixture();dInput.layoutNodes[4].positionMm=[0,0];const d=build(dInput);
 check(d.status==='requires-review'&&d.register.filter(v=>v.linkId==='P4').every(v=>v.drawingStatus==='coincident-node-position'),'degenerate link not drawn');
 const eInput=drawingFixture();eInput.reviewInput.fireInput.network.solver.maximumIterations=1;const e=build(eInput);
 check(e.status==='fail'&&e.register.every(v=>v.flowM3S===null)&&e.files[0].content.includes('UNKNOWN'),'nonconvergence retains topology without fabricated flow');
 let rejected=false;try{const k=drawingFixture();k.layoutNodes.push(k.layoutNodes[0]);build(k)}catch(e){rejected=/duplicate/.test(e.message)}check(rejected,'duplicate positions rejected');
 check(!a.sourceModelBound&&!a.physicalRoutingVerified&&!a.engineeringApproved&&!a.readyForConstruction,'no physical or engineering approval');
 return {a,b,c,d,e};
}
test('fire system drawings: real scenario replay, native CAD readback, revision and missing geometry isolation',()=>drawingChecks(buildFireWaterSystemDrawings,(ok,label)=>assert.ok(ok,label)));

import {assessFireWaterBimRoutes} from '../../dist/core/fire/fire-water-bim-routes.js';
export function routeFixture(){
 const reviewInput=fixture(),network=reviewInput.fireInput.network;
 network.fluid.dynamicViscosityPaS=.02;
 const project={buildings:[{id:'B',x:10,y:20}],levels:[0,3,6,9].map((e,i)=>({id:'L'+(i+1),buildingId:'B',elevation:e})),bim:{systems:[{id:'F',discipline:'plumbing'}],elements:[]}};
 const nodes=network.nodes.map(n=>({nodeId:n.id,buildingId:'B',positionM:n.kind==='reservoir'?[10,20,0]:[13,20,n.elevationM],source:s}));
 network.links=network.links.map(l=>({id:l.id,name:l.name,kind:'pipe',from:l.from,to:l.to,lengthM:99,diameterM:.1,roughnessM:.0001,minorLossCoefficient:0,maxVelocityMS:3,source:s}));
 for(const o of reviewInput.fireInput.outlets){o.emitter.coefficientM3SPerHeadPower=.000005;o.minimumFlowM3S=.00001;}
 const links=network.links.map((l,i)=>{
  const level=project.levels[i],origin=[10,20,level.elevation],local=n=>nodes.find(v=>v.nodeId===n).positionM.map((x,k)=>x-origin[k]);
  project.bim.elements.push({id:'BIM-'+l.id,category:'pipe',phase:'new',systemId:'F',levelId:level.id,geometry:{kind:'segment',section:'circle',start:local(l.from),end:local(l.to),diameter:.03,wallThickness:.005}});
  return {linkId:l.id,objectId:'BIM-'+l.id,direction:'start-to-end',source:s};
 });
 return {project,routes:{reviewInput,systemId:'F',serviceSource:s,endpointToleranceM:1e-6,nodes,links}};
}
export function routeChecks(build,check){
 const x=routeFixture(),run=f=>build(f.project,f.routes),a=run(x),close=(u,v,t)=>Number.isFinite(u)&&Math.abs(u-v)<t;
 const expected=(z,d)=>{const L=Math.hypot(3,z),b=128*.02*L/(1000*9.81*Math.PI*d**4),k=.000005;return 2*(38-z)/(b+Math.sqrt(b*b+4*(38-z)/(k*k)));};
 const outlet=(r,i)=>r.modelReview.outletRows.find(o=>o.scenarioId==='normal-all'&&o.outletId==='O'+(i+1));
 check(a.geometryComplete&&a.modelReview!==null&&a.routeRows.length===4,'four actual mapped pipe geometries');
 check(a.routeRows.every((r,i)=>close(r.actualLengthM,Math.hypot(3,[2,5,8,11][i]),1e-12)&&close(r.actualDiameterM,.02,1e-12)),'actual 3D lengths and internal diameter');
 check(a.routeRows[3].fromPositionM.join(',')==='10,20,0'&&a.routeRows[3].toPositionM.join(',')==='13,20,11','building and level coordinates');
 check(a.routeRows.every(r=>r.declaredLengthM===99&&r.declaredDiameterM===.1),'declared inputs retained separately');
 for(let i=0;i<4;i++)check(close(outlet(a,i).flowM3S,expected([2,5,8,11][i],.02),1e-9),'independent laminar flow '+i);
 check(a.modelReview!==a.declaredReview&&a.modelReview.linkRows.some((v,i)=>Math.abs(v.flowM3S-a.declaredReview.linkRows[i].flowM3S)>1e-10),'actual model replay not relabelled declared result');
 check(x.routes.reviewInput.fireInput.network.links.every(l=>l.lengthM===99&&l.diameterM===.1),'input unchanged');
 const y=routeFixture();y.project.bim.elements[3].geometry.diameter=.026;const b=run(y);
 check(close(b.routeRows[3].actualDiameterM,.016,1e-12)&&close(outlet(b,3).flowM3S,expected(11,.016),1e-9)&&outlet(b,3).flowM3S<outlet(a,3).flowM3S,'diameter revision actually recalculated');
 check([0,1,2].every(i=>close(outlet(b,i).flowM3S,outlet(a,i).flowM3S,1e-10)),'independent branches stable');
 const z=routeFixture();z.project.bim.elements[3].geometry.end[0]+=.02;const c=run(z);
 check(!c.geometryComplete&&c.modelReview===null&&c.routeRows[3].issues.includes('endpoint-mismatch'),'misaligned pipe blocks model replay');
 check(c.routeRows.slice(0,3).every(r=>r.status==='mapped-straight-pipe')&&c.declaredReview.outletRows.length===8,'independent geometry and declared result retained');
 const w=routeFixture();w.routes.links.pop();const d=run(w);
 check(d.unmappedObjectIds.join(',')==='BIM-P4'&&d.modelReview===null,'unmapped active physical pipe reported');
 const h=routeFixture();h.routes.nodes[4].positionM[2]+=.01;const e=run(h);
 check(e.routeRows[3].issues.includes('hydraulic-node-elevation-mismatch')&&e.modelReview===null,'hydraulic elevation mismatch rejected');
 check(a.files.length===5&&c.files.length===1&&!a.sourceModelBound&&!a.engineeringApproved&&!a.readyForConstruction,'editable route register without approval');
 return {a,b,c,d,e,reference:[2,5,8,11].map(z=>expected(z,.02)),revisedReference:expected(11,.016),fixture:x};
}
test('fire BIM pipe routes: actual 3D dimensions, laminar reference, revision and partial mapping',()=>routeChecks(assessFireWaterBimRoutes,(ok,label)=>assert.ok(ok,label)));

import {assessFireWaterBimDrawings} from '../../dist/core/fire/fire-water-bim-routes.js';
export function projectionChecks(build,check){
 const run=(f,projection='xz')=>build(f.project,{routes:f.routes,projection}),x=routeFixture(),a=run(x);
 const lines=dxf=>{const v=dxf.trimEnd().split('\n'),out=[];let inEntities=false,e=null;for(let i=0;i<v.length;i+=2){const [k,b]=[v[i],v[i+1]];if(k==='2'&&b==='ENTITIES'){inEntities=true;continue;}if(!inEntities)continue;if(k==='0'){if(e?.type==='LINE')out.push(e.fields);if(b==='ENDSEC')break;e={type:b,fields:{}};}else if(e)e.fields[k]=b;}return out;};
 const normal=a.files.find(f=>f.name==='fire-bim-xz-1.dxf').content;
 check(a.drawings.length===2&&a.files.length===8,'actual two model scenario drawings and registers');
 check(a.drawings.every(d=>d.drawnCenterlineCount===4&&!d.blockedRouteCount),'four projected centerlines each scenario');
 check(normal.includes('$INSUNITS\n70\n4\n')&&lines(normal).length===4,'actual editable mm DXF four lines');
 check(lines(normal).some(e=>Number(e['10'])===10000&&Number(e['20'])===0&&Number(e['11'])===13000&&Number(e['21'])===11000),'world XZ endpoints read back');
 check(a.register.every(r=>r.flowM3S===a.review.modelReview.linkRows.find(l=>l.scenarioId===r.scenarioId&&l.linkId===r.linkId).flowM3S),'model flow only');
 const top=r=>r.register.find(l=>l.scenarioId==='normal-all'&&l.linkId==='P4');
 const y=routeFixture();y.project.bim.elements[3].geometry.diameter=.026;const b=run(y);
 check(top(b).actualDiameterM<top(a).actualDiameterM&&top(b).flowM3S<top(a).flowM3S,'diameter revision updates model calculation');
 check(top(b).toVMm===top(a).toVMm&&top(b).toUMm===top(a).toUMm,'diameter-only revision preserves centerline');
 const z=routeFixture();z.project.bim.elements[3].geometry.end[0]+=.02;const c=run(z);
 check(c.drawings.every(d=>d.drawnCenterlineCount===3&&d.blockedRouteCount===1),'partial geometry preserved');
 check(c.register.every(r=>r.flowM3S===null&&r.hydraulicState==='model-replay-blocked'),'no declared flow fallback');
 check(c.files.find(f=>f.name==='fire-bim-xz-1.dxf').content.includes('UNKNOWN'),'unknown flow visible');
 const p=routeFixture();p.routes.nodes[4].positionM[0]=10;p.project.bim.elements[3].geometry.end[0]=0;const d=run(p,'xy');
 check(d.drawings.every(v=>v.drawnCenterlineCount===3&&v.pointProjectionCount===1&&!v.blockedRouteCount),'vertical pipe visible as point projection in plan');
 check(top(d).status==='point-projection'&&top(d).actualLengthM===11,'point projection retains nonzero true length');
 let bad=false;try{run(x,'auto')}catch(e){bad=/projection/.test(e.message)}check(bad,'explicit projection required');
 check(!a.sourceModelBound&&!a.engineeringApproved&&!a.readyForConstruction,'no engineering approval');
 return {a,b,c,d,fixture:x};
}
test('fire BIM physical centerline projections: model hydraulic replay, world mm DXF readback, partial and vertical route',()=>projectionChecks(assessFireWaterBimDrawings,(ok,label)=>assert.ok(ok,label)));


import {buildFireWaterBimRoutes,buildFireWaterBimDrawings} from '../../dist/core/fire/fire-water-bim-routes.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';

export function snapshotFixture(){
 const f=routeFixture(),p=f.project;
 const project={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'SYNTH-PROJECT',name:'Public synthetic four-level fire snapshot',revision:1,brief:{use:'office',intent:'Public synthetic numerical fixture',location:''},site:{id:'SITE',name:'Synthetic site',width:60,depth:60,northDegrees:0,setbacks:{north:0,south:0,east:0,west:0}},buildings:p.buildings.map(b=>({...b,name:b.id,width:20,depth:20,locked:false})),levels:p.levels.map(l=>({...l,name:l.id,height:3,slabThickness:.2,locked:false})),program:[],spaces:[],walls:[],openings:[],constraints:{maxHeight:45,maxFloorAreaRatio:2,maxCoverage:.5,minCorridorWidth:1.5},appearance:{wall:'#e8e1d5',roof:'#5f706b',glazing:'#9fb8bc',accent:'#b56e4b'},provenance:{kind:'validation-example',reference:'Public synthetic fixture',note:'Not for construction',geometryReviewed:false},issues:[],versions:[],designRuns:[],bim:{schemaVersion:1,materials:[],types:[],elements:p.bim.elements.map(e=>({...e,name:e.id})),assignments:[],systems:p.bim.systems.map(s=>({...s,name:s.id})),issues:[],suppressedDerivedIds:[],settings:{clashTolerance:.001,clearance:.05,currency:'CNY'}}};
 return {project,routes:f.routes};
}
export async function snapshotChecks(buildRoutes,buildDrawings,check){
 const make=async drawing=>{const f=snapshotFixture(),expectedProjectSHA256=await hashJSON(normalizeBuildingProject(f.project));return drawing?{project:f.project,expectedProjectSHA256,drawing:{routes:f.routes,projection:'xz'}}:{...f,expectedProjectSHA256};};
 const outcomes=[];
 for(const [kind,build,drawing] of [['routes',buildRoutes,false],['drawings',buildDrawings,true]]){
  const base=await make(drawing),expected=await build(base);
  check(expected.sourceModelBound&&expected.association.inputSHA256===await hashJSON(base),'baseline input digest '+kind);
  const changing=await make(drawing),pending=build(changing);
  changing.project.bim.elements[3].geometry.diameter=.026;
  changing.expectedProjectSHA256='0'.repeat(64);
  const routes=drawing?changing.drawing.routes:changing.routes;
  routes.reviewInput.fireInput.network.nodes[0].headM=35;
  if(drawing)changing.drawing.projection='xy';
  let actual=null,error=null;try{actual=await pending;}catch(e){error=String(e.message);}
  check(actual!==null&&JSON.stringify(actual)===JSON.stringify(expected),'caller mutation after dispatch must not affect output or digest '+kind);
  const changed=await make(drawing);changed.project.bim.elements[3].geometry.diameter=.026;
  // Observe rejection before awaiting the fresh hash: either digest may settle first in native Node.
  const stale=build(changed).then(()=>false,e=>/stale project/.test(e.message));
  changed.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(changed.project));
  const staleRejected=await stale;
  check(staleRejected,'stale digest rejected '+kind);
  const revised=await build(changed),a=drawing?expected.review:expected,b=drawing?revised.review:revised;
  check(a.geometryComplete&&b.geometryComplete&&b.routeRows[3].actualDiameterM<a.routeRows[3].actualDiameterM,'fresh geometry revision '+kind);
  const top=r=>r.modelReview.outletRows.find(x=>x.scenarioId==='normal-all'&&x.outletId==='O4').flowM3S;
  check(top(b)<top(a)&&revised.association.projectSHA256!==expected.association.projectSHA256&&revised.association.inputSHA256!==expected.association.inputSHA256,'fresh revision recomputes flow and digests '+kind);
  outcomes.push({kind,originalFlowM3S:top(a),revisedFlowM3S:top(b),originalAssociation:expected.association,revisedAssociation:revised.association,fileCount:expected.files.length,mutationError:error});
 }
 return outcomes;
}
test('async fire BIM builders bind the same snapshot across awaits, reject stale digests and replay fresh revisions',()=>snapshotChecks(buildFireWaterBimRoutes,buildFireWaterBimDrawings,(ok,label)=>assert.ok(ok,label)));

import {buildFireWaterReviewPackage,verifyFireWaterReviewPackage} from '../../dist/core/fire/fire-water-review-package.js';
import {createHash as fireFileHash} from 'node:crypto';
const reviewPackageInput=async()=>{const f=snapshotFixture();return {...f,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(f.project)),projections:['xy','xz','yz']};};
const fireMember=(r,n)=>r.files.find(f=>f.name===n).content;
const fireTable=(r,n)=>{const [header,...rows]=fireMember(r,n).trim().split('\r\n').map(l=>l.slice(1,-1).split('\",\"'));return rows.map(row=>Object.fromEntries(header.map((k,i)=>[k,row[i]])));};
const fireTop=r=>Number(fireTable(r,'fire-outlets.csv').find(v=>v.scenarioId==='normal-all'&&v.outletId==='O4').flowM3S);
const fireRef=d=>{const b=128*.02*Math.hypot(3,11)/(1000*9.81*Math.PI*d**4);return 54/(b+Math.sqrt(b*b+108/(.000005**2)));};

test('fire review package: four floors, two scenarios, three projections, independent file digests and receiving replay',async()=>{
 const input=await reviewPackageInput(),a=await buildFireWaterReviewPackage(input);
 assert.equal(a.coverage.mappedPipeCount,4);assert.equal(a.coverage.modelScenarioCount,2);assert.equal(a.drawings.length,6);
 assert.equal(a.files.length,15);assert.equal(a.fileIndex.length,14);assert.equal(new Set(a.files.map(f=>f.name)).size,15);
 assert.equal(a.association.inputSHA256,await hashJSON(input));
 for(const f of a.fileIndex){const bytes=Buffer.from(fireMember(a,f.name));assert.equal(f.bytes,bytes.length);assert.equal(f.sha256,fireFileHash('sha256').update(bytes).digest('hex'));}
 for(const d of a.drawings){assert.ok(fireMember(a,d.fileName).includes('$INSUNITS\n70\n4\n'));assert.ok(fireMember(a,d.registerFile).includes(d.fileName));}
 assert.ok(Math.abs(fireTop(a)-fireRef(.02))<1e-9);
 const v=await verifyFireWaterReviewPackage({input,files:[...a.files].reverse()});assert.equal(v.fileCount,15);assert.equal(v.byteCount,a.files.reduce((sum,f)=>sum+Buffer.byteLength(f.content),0));assert.ok(v.byteIdentityVerified&&!v.engineeringApproved&&!v.readyForConstruction);
 console.log('fire review baseline',JSON.stringify({files:v.fileCount,bytes:v.byteCount,flow:fireTop(a),reference:fireRef(.02)}));
});

test('fire review package: revision replay, stale/altered/missing files and partial geometry isolation',async()=>{
 const input=await reviewPackageInput(),a=await buildFireWaterReviewPackage(input),revised=structuredClone(input);
 revised.project.bim.elements[3].geometry.diameter=.026;
 await assert.rejects(buildFireWaterReviewPackage(revised),/stale project/);
 revised.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(revised.project));
 const b=await buildFireWaterReviewPackage(revised);
 assert.ok(fireTop(b)<fireTop(a)&&Math.abs(fireTop(b)-fireRef(.016))<1e-9);assert.notEqual(a.association.projectSHA256,b.association.projectSHA256);
 await assert.rejects(verifyFireWaterReviewPackage({input:revised,files:a.files}),/file mismatch/);
 const changed=structuredClone(b.files);changed.find(f=>f.name==='fire-bim-xz-1.dxf').content+='\n';
 await assert.rejects(verifyFireWaterReviewPackage({input:revised,files:changed}),/file mismatch/);
 await assert.rejects(verifyFireWaterReviewPackage({input:revised,files:b.files.slice(1)}),/file mismatch/);
 await assert.rejects(verifyFireWaterReviewPackage({input:revised,files:[...b.files,b.files[0]]}),/重复/);
 const partial=structuredClone(revised);partial.routes.links.pop();const c=await buildFireWaterReviewPackage(partial);
 assert.equal(c.coverage.mappedPipeCount,3);assert.equal(c.coverage.modelScenarioCount,0);assert.equal(c.status,'requires-review');assert.equal(c.files.length,11);
 assert.ok(!c.files.some(f=>f.name==='fire-outlets.csv'));assert.ok(c.drawings.every(d=>d.hydraulicState==='model-replay-blocked'&&d.blockedRouteCount===1));
 assert.ok(fireMember(c,'fire-bim-xz-1.dxf').includes('UNKNOWN'));
 assert.ok((await verifyFireWaterReviewPackage({input:partial,files:c.files})).byteIdentityVerified);
 console.log('fire review revision',JSON.stringify({flow:fireTop(b),reference:fireRef(.016),partialFiles:c.files.length}));
});

test('fire review package: validated snapshot and explicit projection selection',async()=>{
 const input=await reviewPackageInput(),a=await buildFireWaterReviewPackage(input),pending=buildFireWaterReviewPackage(input);
 input.project.bim.elements[3].geometry.diameter=.026;input.projections.pop();input.routes.reviewInput.fireInput.network.nodes[0].headM=35;
 assert.deepEqual(await pending,a);
 const fresh=await reviewPackageInput();fresh.projections=['xy','xy'];await assert.rejects(buildFireWaterReviewPackage(fresh),/unique fire projections/);
 fresh.projections=['auto'];await assert.rejects(buildFireWaterReviewPackage(fresh),/unique fire projections/);
});

import './fire-water-multiscale-geometry-replay.test.mjs';
