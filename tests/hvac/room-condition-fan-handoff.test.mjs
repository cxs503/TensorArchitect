import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {draftFanDuctLossEvidence} from '../../dist/core/project-tasks/fan-tree-production.js';
import {buildRoomConditionBatch} from '../../dist/core/hvac/room-condition-batch.js';
import {buildRoomConditionFanHandoff as solve,verifyRoomConditionFanHandoff as verify} from '../../dist/core/hvac/room-condition-fan-handoff.js';
const S='Public synthetic assumptions only, not installation or statutory evidence';
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
const pv=.65*610.94*Math.exp(17.625*14/(243.04+14)),w=.621945*pv/(101325-pv),v=287.055*(14+273.15)/(101325-pv);
async function fixture(){
 const p=createBuildingProject({floorCount:4});p.schemaVersion=2;p.bim=emptyBimData();const b=p.buildings[0],systemId='SYS-AIR';p.bim.systems=[{id:systemId,name:'Synthetic supply',discipline:'mechanical',description:S}];
 const add=(id,category,geometry,levelId)=>p.bim.elements.push({id,name:id,category,levelId,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:.4,depth:.4,height:.4,rotation:0});
 const world=(a,l)=>[a[0]+b.x,a[1]+b.y,a[2]+l.elevation],ducts=[],terminals=[],rooms=[];
 const seg=(id,parentId,start,end,l,lossK)=>{add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01},l.id);ducts.push({id,parentId,direction:'start-to-end',lossK,minFlowM3S:0,maxFlowM3S:10,source:S});};
 const l0=p.levels[0],start=[.9,.7,2.2],j=[1.5,.7,2.2];add('fan','equipment',box(.5,.5),l0.id);seg('trunk','fan',start,j,l0,5);
 for(const [i,l] of p.levels.entries()){
  const parent=i?'riser'+i:'trunk';if(i){const prev=p.levels[i-1];seg(parent,i===1?'trunk':'riser'+(i-1),j,[j[0],j[1],j[2]+l.elevation-prev.elevation],prev,3);}
  for(const r of p.spaces.filter(r=>r.levelId===l.id)){
   const n=rooms.length,t='t'+n,d='d'+n,x=r.x+r.width/2-.2,y=r.y+r.depth/2-.2,port=[x,y+.2,2.2];add(t,'equipment',box(x,y),l.id);seg(d,parent,j,port,l,1000);terminals.push({id:t,ductId:d,portM:world(port,l),portSource:S,lossK:1000,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.01,source:S,limitSource:S});rooms.push({spaceId:r.id,terminalId:t,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'outside',conductanceWK:10,temperatureC:34,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:.01,minimumSupplySource:S,mappingSource:S});
  }
 }
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),fanInput={project,expectedProjectSHA256,systemId,geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start,l0),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+w)/v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:.6},{flowM3S:10,totalPressurePa:100,totalEfficiency:.6}]},ducts,terminals};
 for(const e of await draftFanDuctLossEvidence(fanInput))ducts.find(d=>d.id===e.id).lossEvidence={kind:'external-prescription',basisSHA256:e.basisSHA256,reviewRecord:S};
 const batchInput={project,expectedProjectSHA256,conditions:[{conditionId:'base',conditionSource:S,supply,rooms},{conditionId:'peak',conditionSource:S,supply,rooms:rooms.map(r=>({...structuredClone(r),internalSensibleW:200}))}]};return {batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),fanConditions:['base','peak'].map(conditionId=>({conditionId,fanInput:structuredClone(fanInput)}))};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const parallel=ks=>1/ks.reduce((s,k)=>s+1/Math.sqrt(k),0)**2;
async function refresh(x){x.batchReceipt=await buildRoomConditionBatch(x.batchInput);}
test('44 rooms, four levels, actual risers and independent quadratic equivalent resistance',async()=>{
 const x=await fixture(),y=await solve(x);assert.equal(y.conditions.length,2);
 let k=2000/121;for(let i=0;i<3;i++)k=parallel([2000/121,3+k]);k+=5;const q=Math.sqrt(100/k);
 for(const c of y.conditions){assert.equal(c.status,'calculated',c.reason);const d=c.delivery.results,a=d.fan.analysis;assert.equal(d.roomRows.length,44);assert.equal(d.association.bindings.length,44);assert.equal(d.allProjectRoomObjectsMapped,true);near(a.equivalentLossK,k);near(a.fan.operatingPoint.flowM3S,q);near(a.fan.operatingPoint.fanTotalPressurePa,100);near(a.interfaceResiduals.maxNormalized,0);near(d.roomRows.reduce((s,r)=>s+r.actualFlowM3S,0),q);assert.ok(d.fan.segments.filter(s=>s.objectId.startsWith('riser')).length===3);assert.ok(c.delivery.diagrams.some(d=>d.id==='fan-tree-xz'));assert.ok(c.delivery.tables.some(t=>t.id==='fan-tree-duct-loss-evidence'));assert.equal(c.delivery.readyForConstruction,false);}
 await verify(x,y);console.log(JSON.stringify({rooms:44,conditions:2,ducts:48,risers:3,independentK:k,flowM3S:q,pressurePa:100,actualFlow:y.conditions[0].delivery.results.fan.analysis.fan.operatingPoint.flowM3S}));
});
test('missing room blocks only that condition, missing fan and stale geometry retained',async()=>{
 const x=await fixture();delete x.batchInput.conditions[0].rooms[0].boundaries;await refresh(x);let y=await solve(x);assert.equal(y.conditions[0].status,'blocked-room-coverage');assert.equal(y.conditions[0].coverage.loadCalculated,43);assert.equal(y.conditions[0].delivery,null);assert.equal(y.conditions[1].status,'calculated');x.fanConditions.pop();y=await solve(x);assert.equal(y.conditions[1].status,'blocked-fan-input');
 const z=await fixture();z.fanConditions[0].fanInput.ducts[0].lossK+=1;y=await solve(z);assert.equal(y.conditions[0].status,'blocked-network-input');assert.match(y.conditions[0].reason,/过期/);assert.equal(y.conditions[1].status,'calculated');
});
test('load edit recomputes and rejects old receipt; wrong mapping and stale project do not run network',async()=>{
 const x=await fixture(),y=await solve(x);x.batchInput.conditions[0].rooms[0].internalSensibleW+=30000;await assert.rejects(()=>solve(x),/stale/);await refresh(x);await assert.rejects(()=>verify(x,y),/stale/);let z=await solve(x);assert.equal(z.conditions[0].status,'requires-correction');assert.equal(z.conditions[1].status,'calculated');
 const a=await fixture();const rs=a.batchInput.conditions[0].rooms;[rs[0].terminalId,rs[1].terminalId]=[rs[1].terminalId,rs[0].terminalId];await refresh(a);z=await solve(a);assert.equal(z.conditions[0].status,'blocked-network-input');assert.match(z.conditions[0].reason,/outside declared room/);a.fanConditions[1].fanInput.expectedProjectSHA256='stale';z=await solve(a);assert.equal(z.conditions[1].status,'blocked-network-input');assert.match(z.conditions[1].reason,/current room model/);
});
test('actual duct geometry revision invalidates resistance review and can be explicitly re-reviewed',async()=>{
 const x=await fixture(),y=await solve(x),p=structuredClone(x.batchInput.project);p.bim.elements.find(e=>e.id==='d0').geometry.width=.65;p.revision++;
 x.batchInput.project=normalizeBuildingProject(p);x.batchInput.expectedProjectSHA256=await hashJSON(x.batchInput.project);await assert.rejects(()=>solve(x),/stale/);await refresh(x);
 for(const f of x.fanConditions){f.fanInput.project=structuredClone(x.batchInput.project);f.fanInput.expectedProjectSHA256=x.batchInput.expectedProjectSHA256;}
 const blocked=await solve(x);assert.ok(blocked.conditions.every(c=>c.status==='blocked-network-input'&&c.reason.includes('过期')));
 // Only synthetic externally prescribed K: explicit review of revised geometry, not automatic production renewal.
 for(const f of x.fanConditions){const evidence=(await draftFanDuctLossEvidence(f.fanInput)).find(d=>d.id==='d0');f.fanInput.ducts.find(d=>d.id==='d0').lossEvidence={kind:'external-prescription',basisSHA256:evidence.basisSHA256,reviewRecord:S+'; revised width reviewed for synthetic fixture'};}
 const z=await solve(x);assert.ok(z.conditions.every(c=>c.status==='calculated'));assert.notEqual(z.association.projectSHA256,y.association.projectSHA256);near(z.conditions[0].delivery.results.fan.segments.find(d=>d.objectId==='d0').innerAreaM2,.63*.38);await assert.rejects(()=>verify(x,y),/stale/);await verify(x,z);
});

import {assessCrossService,crossServiceReviewFiles,buildCrossServiceCoordination,buildCrossServiceReviewFiles} from '../../dist/core/hvac/cross-service-envelope.js';
function crossServiceReference(assess,render){
 const levels=[0,1,2,3].map(i=>({id:'L'+(i+1),buildingId:'B',elevation:4*i}));
 const elements=[],add=(id,category,l,start,end,diameter)=>elements.push({id,category,levelId:levels[l].id,phase:'new',geometry:{kind:'segment',section:'circle',start,end,diameter}});
 for(let i=0;i<4;i++){add('D'+i,'duct',i,[0,0,3],[3,0,3],.4);add('P'+i,'pipe',i,[1,-1,3.25],[1,1,3.25],.2);add('T'+i,'cabletray',i,[2,-1,2],[2,1,2],.2);}
 elements[11].geometry={kind:'box'};
 const p={levels,buildings:[{id:'B',x:10,y:20}],bim:{elements}};
 const a=elements.filter(e=>e.id!=='P2').map(e=>({objectId:e.id,contextCurrent:true,radialAllowanceM:0,source:'Synthetic explicit allowance'}));
 const make=(p,a,version)=>({association:{projectSHA256:version.repeat(64),inputSHA256:version.repeat(64)},levelIds:levels.map(l=>l.id),...assess(p,a)});
 const baseline=make(p,a,'a'),get=(r,x,y)=>r.pairs.find(v=>v.aId===x&&v.bId===y||v.aId===y&&v.bId===x);
 const check=(x,m)=>{if(!x)throw Error(m);},near=(x,y)=>Math.abs(x-y)<1e-8;
 check(baseline.coverage.expectedPairs===48&&baseline.coverage.geometryCompared===40,'pair coverage and unsupported geometry');
 check(near(get(baseline,'D0','P0').overlapM,.05)&&near(get(baseline,'D0','P0').candidatePointM[2],3.175),'independent overlap elevation');
 check(get(baseline,'D2','P2').status==='potential-bare-contact-or-overlap','missing allowance candidate retained');
 check(get(baseline,'D0','P2').status==='blocked-allowance','missing allowance cannot clear');
 check(get(baseline,'D0','T3').status==='blocked-geometry','unsupported geometry isolated');
 const revised=JSON.parse(JSON.stringify(p));revised.bim.elements.find(x=>x.id==='P0').geometry.start[2]=3.5;revised.bim.elements.find(x=>x.id==='P0').geometry.end[2]=3.5;
 const rev=make(revised,a,'b');check(near(get(rev,'D0','P0').overlapM,-.2)&&get(rev,'D0','P0').status==='separated-outer-bound','revision changes only selected geometry');
 const stale=make(p,a.map(x=>x.objectId==='P0'?{...x,contextCurrent:false}:x),'c');check(get(stale,'D0','P0').status==='potential-bare-contact-or-overlap','stale allowance cannot approve');
 const out=render(baseline);check(out.files.length===6&&out.index.length===4&&out.index[3].unplottedObjectIds.includes('T3'),'four CAD files and missing geometry index');
 const dxf=out.files[1].content.split('\n');let line=null;for(let i=0;i<dxf.length-1;i+=2){if(dxf[i]==='0'&&dxf[i+1]==='LINE'){line={};for(let j=i+2;j<dxf.length-1&&dxf[j]!=='0';j+=2)line[dxf[j]]=dxf[j+1];if(line[8]==='TA_SYSTEM')break;}}
 check(line&&near(Number(line[11])-Number(line[10]),3000)&&near(Number(line[10]),10000),'native DXF 1:1 world coordinates');
 check(out.files[0].content.includes('potential-bare-contact-or-overlap')&&!out.readyForConstruction,'editable pair CSV and no approval');
 let rejected=false;try{assess(p,[...a,a[0]]);}catch(e){rejected=e instanceof RangeError;}check(rejected,'duplicate records rejected');
 return {checksPassed:11,inputs:{project:p,allowances:a,revisedProject:revised},baseline,revised:rev.coverage,stale:stale.coverage,index:out.index,files:out.files};
}
test('cross service envelopes, four levels, revision, missing conditions and native 1:1 DXF',()=>crossServiceReference(assessCrossService,crossServiceReviewFiles));
test('cross service production wrapper binds normalized model, stale allowance and receipt versions',async()=>{
 const p=createBuildingProject({floorCount:4});p.schemaVersion=2;p.bim=emptyBimData();
 const level=p.levels[0].id;
 for(const [id,category,start,end,diameter] of [['D','duct',[1,1,2],[4,1,2],.4],['P','pipe',[2,.5,2.25],[2,1.5,2.25],.2],['T','cabletray',[3,.5,1],[3,1.5,1],.2]]){
  p.bim.elements.push({id,name:id,category,levelId:level,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'segment',section:'circle',start,end,diameter,wallThickness:0}});
 }
 const project=normalizeBuildingProject(p),allowances=[];
 for(const e of project.bim.elements){const l=project.levels.find(x=>x.id===e.levelId),b=project.buildings.find(x=>x.id===l.buildingId);allowances.push({objectId:e.id,objectContextSHA256:await hashJSON({object:e,level:l,building:b,system:null}),radialAllowanceM:0,source:S});}
 const raw={project,expectedProjectSHA256:await hashJSON(project),allowances};
 const receipt=await buildCrossServiceCoordination(raw);
 assert.equal(receipt.coverage.expectedPairs,3);assert.equal(receipt.coverage.potentialPairs,1);
 assert.equal((await buildCrossServiceReviewFiles(raw,receipt)).files.length,6);
 const stale=structuredClone(raw);stale.allowances[0].objectContextSHA256='0'.repeat(64);
 const missing=await buildCrossServiceCoordination(stale);assert.equal(missing.objects[0].allowanceStatus,'stale');
 await assert.rejects(()=>buildCrossServiceReviewFiles(stale,receipt),/stale or altered/);
 await assert.rejects(()=>buildCrossServiceCoordination({...raw,expectedProjectSHA256:'0'.repeat(64)}),/stale project/);
});

import {sectionReviewFiles,buildCrossServiceSectionFiles} from '../../dist/core/hvac/cross-service-section.js';
function sectionReference(assess,render){
 const levels=[0,1,2,3].map(i=>({id:'L'+(i+1),buildingId:'B',elevation:4*i}));
 const elements=[];
 for(let i=0;i<4;i++){
  const levelId=levels[i].id;
  elements.push({id:'D'+i,category:'duct',levelId,phase:'new',geometry:{kind:'segment',section:'rectangle',start:[0,0,3],end:[3,0,3],width:.4,height:.2,wallThickness:0}});
  elements.push({id:'P'+i,category:'pipe',levelId,phase:'new',geometry:{kind:'segment',section:'circle',start:[0,.1,3.05],end:[3,.1,3.05],diameter:.2,wallThickness:0}});
  elements.push({id:'T'+i,category:'cabletray',levelId,phase:'new',geometry:{kind:'segment',section:'rectangle',start:[0,1,2.5],end:[3,1,2.5],width:.3,height:.1,wallThickness:0}});
  elements.push({id:'B'+i,category:'beam',levelId,phase:'new',geometry:{kind:'box',x:1,y:-.5,z:3.1,width:1,depth:1,height:.3,rotation:0}});
  elements.push({id:'E'+i,category:'equipment',levelId,phase:'new',geometry:{kind:'box',x:1,y:2,z:1,width:1,depth:1,height:1,rotation:0}});
 }
 elements[19].geometry={kind:'unsupported'};
 const project={levels,buildings:[{id:'B',x:10,y:20}],bim:{elements}};
 const allowances=elements.filter(e=>['duct','pipe','cabletray'].includes(e.category)&&e.id!=='P2').map(e=>({objectId:e.id,contextCurrent:true,radialAllowanceM:0,source:'Public synthetic explicit allowance'}));
 const cuts=[{buildingId:'B',axis:'x',positionM:11.5},{buildingId:'B',axis:'y',positionM:20}];
 const make=(p,revision)=>({association:{projectSHA256:revision.repeat(64),inputSHA256:revision.repeat(64)},...assess(p,allowances)});
 const baseline=make(project,'a'),result=render(project,baseline,cuts),r=(out,i,id)=>out.records.find(x=>x.section===i&&x.objectId===id);
 const check=(x,m)=>{if(!x)throw Error(m);};const near=(x,y)=>Math.abs(x-y)<1e-8;
 const ext=(row,k)=>{const q=row.meshSegmentsM.flat().map(v=>v[k]);return [Math.min(...q),Math.max(...q)];};
 check(result.index.length===2&&result.files.length===3&&result.records.length===40,'two full building sections and register');
 check(result.index[0].levelIds.length===4&&result.index[0].meshCut===19,'four floors and missing object retained');
 check(r(result,1,'E3').meshStatus==='blocked-geometry'&&result.index[0].meshBlockedIds.includes('E3'),'unsupported geometry isolated');
 check(r(result,1,'P2').allowanceStatus==='missing'&&result.index[0].unconfirmedAllowanceIds.includes('P2'),'unknown allowance stays visible');
 const dy=ext(r(result,1,'D0'),1),dz=ext(r(result,1,'D0'),2);
 check(near(dy[0],19.8)&&near(dy[1],20.2)&&near(dz[0],2.9)&&near(dz[1],3.1),'independent rectangular duct cross section');
 const bz=ext(r(result,1,'B3'),2);check(near(bz[0],15.1)&&near(bz[1],15.4),'fourth floor world beam elevation');
 check(r(result,2,'T0').meshStatus==='no-cut-lines'&&r(result,2,'E0').meshStatus==='no-cut-lines','off-plane objects not projected into cut');
 check(r(result,1,'P0').tessellation?.segments===32,'faceted pipe limitation recorded');
 check(result.index[0].candidateCount===4&&result.index[1].candidateCount===4,'outer candidate on each station');
 const revised=JSON.parse(JSON.stringify(project));revised.bim.elements.find(e=>e.id==='P0').geometry.start[2]=3.6;revised.bim.elements.find(e=>e.id==='P0').geometry.end[2]=3.6;
 const changed=render(revised,make(revised,'b'),cuts);
 check(changed.index[0].candidateCount===3&&near(ext(r(changed,1,'P0'),2)[0],3.5),'revised pipe cut and candidate recompute');
 const dxf=result.files[0].content.split('\n');let found=false;
 for(let i=0;i<dxf.length-1;i+=2){if(dxf[i]!=='0'||dxf[i+1]!=='LINE')continue;let v={};for(let j=i+2;j<dxf.length-1&&dxf[j]!=='0';j+=2)v[dxf[j]]=dxf[j+1];if(v[8]==='TA_SYSTEM'&&near(Math.abs(Number(v[11])-Number(v[10])),400)&&near(Number(v[20]),2900)&&near(Number(v[21]),2900))found=true;}
 check(found,'native 1:1 mm duct section line');
 let duplicate=false;try{render(project,baseline,[cuts[0],cuts[0]]);}catch(e){duplicate=e instanceof RangeError;}check(duplicate,'duplicate cut rejected');
 check(result.files[2].content.includes('blocked-geometry')&&!result.readyForConstruction,'coverage register and no construction approval');
 return {checksPassed:13,inputs:{project,allowances,cuts,revisedProject:revised},baselineIndex:result.index,revisedIndex:changed.index,files:result.files,revisedFiles:changed.files};
}
test('four floor authored mesh section, independent dimensions, candidate change and native DXF',()=>sectionReference(assessCrossService,sectionReviewFiles));
test('cross-service section binds real normalized current receipt and rejects stale revision',async()=>{
 const p=createBuildingProject({floorCount:4});p.schemaVersion=2;p.bim=emptyBimData();
 const l=p.levels[0],b=p.buildings.find(x=>x.id===l.buildingId);
 p.bim.elements.push({id:'D-cut',name:'D-cut',category:'duct',levelId:l.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'segment',section:'rectangle',start:[1,1,2],end:[4,1,2],width:.4,height:.2,wallThickness:0}});
 const project=normalizeBuildingProject(p),e=project.bim.elements[0],level=project.levels.find(x=>x.id===e.levelId),building=project.buildings.find(x=>x.id===level.buildingId);
 const raw={project,expectedProjectSHA256:await hashJSON(project),allowances:[{objectId:e.id,objectContextSHA256:await hashJSON({object:e,level,building,system:null}),radialAllowanceM:.05,source:S}]};
 const receipt=await buildCrossServiceCoordination(raw),cuts=[{buildingId:building.id,axis:'x',positionM:building.x+2}];
 const result=await buildCrossServiceSectionFiles(raw,receipt,cuts);
 assert.equal(result.index[0].meshCut,1);assert.equal(result.index[0].outerCuts,1);assert.match(result.sectionSHA256,/^[0-9a-f]{64}$/);
 const altered=structuredClone(receipt);altered.coverage.expectedPairs++;
 await assert.rejects(()=>buildCrossServiceSectionFiles(raw,altered,cuts),/stale or altered/);
 assert.notEqual((await buildCrossServiceSectionFiles(raw,receipt,[{...cuts[0],positionM:building.x+3}])).sectionSHA256,result.sectionSHA256);
});

test('caller mutation immediately after dispatch cannot change any condition input or result',async()=>{
 const expectedInput=await fixture(),expected=await solve(expectedInput);
 const mutable=await fixture(),pending=solve(mutable);
 // The async batch digest yields; mutate the separate fan input before the continuation resumes.
 mutable.fanConditions[0].fanInput.ducts[0].lossK+=1;
 mutable.fanConditions[1].fanInput.project.revision+=1;
 const actual=await pending;
 assert.deepEqual(actual,expected);
 assert.equal(actual.conditions[0].status,'calculated');
 assert.equal(actual.conditions[1].status,'calculated');
 await verify(expectedInput,actual);
});

test('condition-specific fixed fan speeds follow affinity scaling and invalidate the receipt',async()=>{
 const x=await fixture();
 x.fanConditions[0].fanSpeedRatio=.85;x.fanConditions[0].fanSpeedSource=S;
 x.fanConditions[1].fanSpeedRatio=1.15;x.fanConditions[1].fanSpeedSource=S;
 const y=await solve(x),a=y.conditions[0],b=y.conditions[1];
 assert.equal(a.status,'calculated',a.reason);assert.equal(b.status,'calculated',b.reason);
 assert.equal(a.fanSpeed.mode,'affinity-scaled-fixed-speed');assert.equal(b.fanSpeed.mode,'affinity-scaled-fixed-speed');
 const pa=a.delivery.results.fan.analysis.fan.operatingPoint,pb=b.delivery.results.fan.analysis.fan.operatingPoint;
 near(pb.flowM3S/pa.flowM3S,1.15/.85);
 near(pb.fanTotalPressurePa/pa.fanTotalPressurePa,(1.15/.85)**2);
 assert.ok(b.coverage.totalRequiredFlowM3S>a.coverage.totalRequiredFlowM3S);
 await verify(x,y);
 const stale=structuredClone(y);x.fanConditions[1].fanSpeedRatio=1.1;
 await assert.rejects(()=>verify(x,stale),/stale or altered/);
 const bad=await fixture();bad.fanConditions[1].fanSpeedRatio=1.6;bad.fanConditions[1].fanSpeedSource=S;
 const blocked=await solve(bad);assert.equal(blocked.conditions[0].status,'calculated');assert.equal(blocked.conditions[1].status,'blocked-network-input');
 const missing=await fixture();missing.fanConditions[1].fanSpeedRatio=1.1;
 const missingResult=await solve(missing);assert.equal(missingResult.conditions[1].status,'blocked-network-input');
 console.log(JSON.stringify({ratios:[.85,1.15],flows:[pa.flowM3S,pb.flowM3S],pressures:[pa.fanTotalPressurePa,pb.fanTotalPressurePa],coverage:[a.coverage.totalRequiredFlowM3S,b.coverage.totalRequiredFlowM3S]}));
});

import {buildRoomConditionAnnualFanAccount,verifyRoomConditionAnnualFanAccount,buildRoomConditionAnnualFanSchedules} from '../../dist/core/hvac/room-condition-fan-handoff.js';
async function annualRoomFanFixture(yearUTC=2024){
 const handoffInput=await fixture();
 const peak=handoffInput.fanConditions[1].fanInput.fan;
 peak.curve=peak.curve.map(p=>({...p,totalPressurePa:64}));
 const n=(Date.UTC(yearUTC+1,0,1)-Date.UTC(yearUTC,0,1))/3600000;
 return {handoffInput,yearUTC,systemId:'SYS-AIR',fanObjectId:'fan',scheduleSource:S,
  conditionIdsByHour:Array.from({length:n},(_,i)=>i%2?'peak':'base'),
  driveConditions:[{conditionId:'base',efficiency:.8,source:S},{conditionId:'peak',efficiency:.9,source:S}]};
}
test('same-model four-floor room conditions drive actual annual fan electricity, independent quadratic reference',async t=>{
 const x=await annualRoomFanFixture(),pending=buildRoomConditionAnnualFanAccount(x),original=structuredClone(x);
 x.conditionIdsByHour[0]=null;
 const a=await pending;
 let k=2000/121;for(let i=0;i<3;i++)k=parallel([2000/121,3+k]);k+=5;
 const watts=(p,eff)=>p*Math.sqrt(p/k)/(.6*eff);
 near(a.conditions[0].electricPowerW,watts(100,.8));near(a.conditions[1].electricPowerW,watts(64,.9));
 near(a.annualKWh,(watts(100,.8)+watts(64,.9))*4392/1000);
 assert.deepEqual(a.coverage,{expectedHours:8784,knownHours:8784,unknownHours:0,unmetHours:0,metHours:8784});
 assert.equal(a.conditions[0].coverage.expectedRooms,44);assert.equal(a.association.fanObjectId,'fan');
 assert.equal(a.hourly[0].conditionId,'base');assert.equal(a.hourly.at(-1).startUTC,'2024-12-31T23:00:00.000Z');
 assert.equal(a.engineeringApproved,false);await verifyRoomConditionAnnualFanAccount(original,a);
 const files=await buildRoomConditionAnnualFanSchedules(original,a);
 assert.equal(files.hourlyCSV.trimEnd().split('\r\n').length,8785);assert.equal(files.conditionCSV.trimEnd().split('\r\n').length,3);
 await assert.rejects(verifyRoomConditionAnnualFanAccount(x,a),/stale or altered/);
 t.diagnostic(JSON.stringify({hours:8784,rooms:44,annualKWh:a.annualKWh,baseW:a.conditions[0].electricPowerW,peakW:a.conditions[1].electricPowerW}));
});
test('annual room-fan revision isolates incomplete rooms and missing schedule; valid unmet operation still consumes energy',async t=>{
 const x=await annualRoomFanFixture(2025),old=await buildRoomConditionAnnualFanAccount(x);
 x.conditionIdsByHour[0]=null;
 delete x.handoffInput.batchInput.conditions[1].rooms[0].boundaries;await refresh(x.handoffInput);
 const partial=await buildRoomConditionAnnualFanAccount(x);
 assert.equal(partial.coverage.knownHours,4379);assert.equal(partial.coverage.unknownHours,4381);assert.equal(partial.annualKWh,null);
 assert.equal(partial.conditions[1].coverage.loadCalculated,43);assert.equal(partial.hourly[1].fanKWh,null);assert.ok(partial.hourly[2].fanKWh>0);
 const schedules=await buildRoomConditionAnnualFanSchedules(x,partial);
 assert.match(schedules.hourlyCSV,/blocked-room-coverage/);await assert.rejects(verifyRoomConditionAnnualFanAccount(x,old),/stale or altered/);
 const y=await annualRoomFanFixture(2025);y.handoffInput.batchInput.conditions[1].rooms[0].internalSensibleW+=30000;await refresh(y.handoffInput);
 const unmet=await buildRoomConditionAnnualFanAccount(y);
 assert.equal(unmet.coverage.knownHours,8760);assert.equal(unmet.coverage.unmetHours,4380);assert.ok(unmet.annualKWh>0);assert.equal(unmet.serviceQualifiedAnnualKWh,null);
 y.driveConditions.pop();const missing=await buildRoomConditionAnnualFanAccount(y);assert.equal(missing.coverage.knownHours,4380);assert.equal(missing.annualKWh,null);
 y.conditionIdsByHour[0]='foreign';await assert.rejects(buildRoomConditionAnnualFanAccount(y),/unknown scheduled condition/);
 const z=await annualRoomFanFixture();z.fanObjectId='wrong';await assert.rejects(buildRoomConditionAnnualFanAccount(z),/different BIM fan/);
 t.diagnostic(JSON.stringify({partial:partial.coverage,unmet:unmet.coverage,knownUnmetKWh:unmet.annualKWh}));
});

import {accountRoomFanGridCarbon,buildRoomFanCarbonPackage,verifyRoomFanCarbonPackage} from '../../dist/core/energy/room-fan-carbon-handoff.js';
async function roomFanCarbonFixture(year=2024){
 const annualInput=await annualRoomFanFixture(year),annualReceipt=await buildRoomConditionAnnualFanAccount(annualInput);
 const start=Date.UTC(year,0,1),end=Date.UTC(year+1,0,1);
 const stamp=i=>new Date(start+i*3600000).toISOString();
 const accounting={format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic-four-floor',name:'Synthetic ledger',basis:{source:S},
 boundary:{floorAreaM2:1000,areaSource:S,weatherKey:'synthetic',weatherSource:S,useProfileKey:'synthetic',useProfileSource:S,thermalServiceKey:'synthetic',thermalServiceSource:S},
 period:{start:stamp(0),end:new Date(end).toISOString()},systems:{heating:{carrier:'none',source:S},cooling:{carrier:'electricity',source:S},photovoltaic:{maximumExportKW:2,source:S}},
 steps:annualReceipt.hourly.map((h,i)=>({id:'h'+i,start:stamp(i),end:stamp(i+1),source:S,heatingDemandKW:0,coolingDemandKW:6,heatingPerformanceRatio:null,coolingPerformanceRatio:3,performanceSource:S,electricLoadsKW:{fans:0,pumps:.5,lighting:1,equipment:.5,other:0},pvGenerationKW:i%2?5:1,gridCarbonKgCO2ePerKWh:.5,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:S}))};
 return {basis:'base-ledger-excludes-current-room-fan-all-energy-uses',boundarySource:S,expectedProjectSHA256:annualReceipt.association.projectSHA256,annualInput,annualReceipt,accounting};
}
test('four-floor room fan to annual grid and carbon, independent power and PV calculation',async t=>{
 const x=await roomFanCarbonFixture(),a=await accountRoomFanGridCarbon(x);
 let k=2000/121;for(let i=0;i<3;i++)k=parallel([2000/121,3+k]);k+=5;
 const base=100*Math.sqrt(100/k)/(.6*.8)/1000,peak=64*Math.sqrt(64/k)/(.6*.9)/1000;
 const expectedGrid=(4+base-1)*4392,expectedFan=(base+peak)*4392;
 near(a.summary.annualFanKWh,expectedFan);near(a.summary.annualTotals.gridImportKWh,expectedGrid);
 near(a.summary.annualTotals.operationalKgCO2e,expectedGrid*.5);
 assert.equal(a.summary.accountedHours,8784);assert.equal(a.summary.annualFanServiceQualified,true);assert.equal(a.summary.annualBuildingEnergyVerified,false);
 const p=await buildRoomFanCarbonPackage(x);assert.equal(p.files.length,3);assert.equal((await verifyRoomFanCarbonPackage({input:x,files:p.files})).fileCount,3);
 const altered=structuredClone(p.files);altered[0].content+='x';await assert.rejects(verifyRoomFanCarbonPackage({input:x,files:altered}),/exact replay/);
 t.diagnostic(JSON.stringify({fanKWh:a.summary.annualFanKWh,gridKWh:a.summary.annualTotals.gridImportKWh,carbon:a.summary.annualTotals.operationalKgCO2e,files:p.files.length,bytes:p.files.reduce((s,f)=>s+Buffer.byteLength(f.content),0)}));
});
test('room fan ledger isolates missing and unmet hours, rejects stale and duplicate energy',async t=>{
 const x=await roomFanCarbonFixture(2025),old=await buildRoomFanCarbonPackage(x);
 x.annualInput.conditionIdsByHour[0]=null;delete x.annualInput.handoffInput.batchInput.conditions[1].rooms[0].boundaries;await refresh(x.annualInput.handoffInput);
 await assert.rejects(accountRoomFanGridCarbon(x),/stale or altered/);
 x.annualReceipt=await buildRoomConditionAnnualFanAccount(x.annualInput);x.accounting.steps.splice(2,1);
 const partial=await accountRoomFanGridCarbon(x);assert.equal(partial.summary.accountedHours,4378);assert.equal(partial.summary.annualTotals,null);assert.equal(partial.summary.annualFanKWh,null);
 assert.equal(partial.rows[2].ledgerReason,'missing-base-hour');assert.ok(partial.rows[4].fanKWh>0);await assert.rejects(verifyRoomFanCarbonPackage({input:x,files:old.files}),/exact replay/);
 const y=await roomFanCarbonFixture(2025);y.annualInput.handoffInput.batchInput.conditions[1].rooms[0].internalSensibleW+=30000;await refresh(y.annualInput.handoffInput);
 y.annualReceipt=await buildRoomConditionAnnualFanAccount(y.annualInput);const unmet=await accountRoomFanGridCarbon(y);
 assert.equal(unmet.summary.accountedHours,8760);assert.equal(unmet.summary.fanCoverage.unmetHours,4380);assert.equal(unmet.summary.annualFanServiceQualified,false);assert.ok(unmet.summary.annualTotals.gridImportKWh>0);
 y.accounting.steps[0].electricLoadsKW.fans=1;await assert.rejects(accountRoomFanGridCarbon(y),/double counting/);
 y.accounting.steps[0].electricLoadsKW.fans=0;y.expectedProjectSHA256='wrong';await assert.rejects(accountRoomFanGridCarbon(y),/revision differs/);
 t.diagnostic(JSON.stringify({partial:partial.summary.accountedHours,unmet:unmet.summary.fanCoverage.unmetHours,knownUnmetFanKWh:unmet.summary.annualFanKWh}));
});

test('room fan carbon ledger provenance revision invalidates numerically identical old hourly CSV',async t=>{
 const x=await roomFanCarbonFixture(2025),a=await buildRoomFanCarbonPackage(x);
 const y=structuredClone(x);y.accounting.steps[0].carbonFactorSource+='; revised evidence';
 const b=await buildRoomFanCarbonPackage(y),sa=JSON.parse(a.files[1].content),sb=JSON.parse(b.files[1].content);
 assert.deepEqual(sa.annualTotals,sb.annualTotals);
 const parallel=ks=>1/ks.reduce((sum,k)=>sum+1/Math.sqrt(k),0)**2;
 let k=2000/121;for(let i=0;i<3;i++)k=parallel([2000/121,3+k]);k+=5;
 const base=100*Math.sqrt(100/k)/(.6*.8)/1000,peak=64*Math.sqrt(64/k)/(.6*.9)/1000;
 const fan=(base+peak)*4380,grid=(4+base-1)*4380,carbon=grid*.5;
 for(const [actual,expected] of [[sa.annualFanKWh,fan],[sa.annualTotals.gridImportKWh,grid],[sa.annualTotals.operationalKgCO2e,carbon]])assert.ok(Math.abs(actual-expected)<=1e-9*Math.max(1,Math.abs(expected)));
 assert.equal(sa.annualBuildingEnergyVerified,false);
 assert.equal(sa.association.projectSHA256,sb.association.projectSHA256);
 assert.equal(sa.association.annualInputSHA256,sb.association.annualInputSHA256);
 assert.notEqual(sa.association.inputSHA256,sb.association.inputSHA256);
 const mixed=[a.files[0],...b.files.slice(1)];
 let rejected=false;try{await verifyRoomFanCarbonPackage({input:y,files:mixed});}catch(e){if(!/exact replay/.test(e.message))throw e;rejected=true;}
 t.diagnostic(JSON.stringify({hours:sa.accountedHours,fanKWh:sa.annualFanKWh,gridKWh:sa.annualTotals.gridImportKWh,carbon:sa.annualTotals.operationalKgCO2e,oldCSVIdentical:a.files[0].content===b.files[0].content,mixedRejected:rejected,priorCombinedSHA256:sa.association.inputSHA256,newCombinedSHA256:sb.association.inputSHA256}));
 assert.equal(rejected,true,'mixed old hourly CSV and new ledger package must be rejected');
 for(const p of [a,b]){const lines=p.files[0].content.trim().split('\r\n');assert.equal(lines.length,8761);assert.ok(lines[0].endsWith('"inputSHA256"'));assert.ok(lines.slice(1).every(l=>l.endsWith('"'+p.manifest.association.inputSHA256+'"')));}
 assert.equal((await verifyRoomFanCarbonPackage({input:y,files:b.files})).fileCount,3);
});

// Workbench receives current object context even when no allowance has yet been supplied.
test('cross-service condition repair: missing and stale evidence, current object keys, local recompute and editable register',async()=>{
 for(const floorCount of [2,4]){
  const p=createBuildingProject({floorCount});p.schemaVersion=2;p.bim=emptyBimData();
  const diameter=floorCount===2?.4:.6;
  for(const [i,l] of p.levels.entries())for(const [prefix,category,start,end,d] of [['D','duct',[1,1,2],[4,1,2],diameter],['P','pipe',[2,.5,2+diameter/2+.05],[2,1.5,2+diameter/2+.05],.2],['T','cabletray',[3,.5,1],[3,1.5,1],.2]]){
   const id=prefix+i;p.bim.elements.push({id,name:id,category,levelId:l.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'segment',section:'circle',start,end,diameter:d,wallThickness:0}});
  }
  const project=normalizeBuildingProject(p),original=JSON.stringify(project);
  const context=async(p,id)=>{const object=p.bim.elements.find(e=>e.id===id),level=p.levels.find(l=>l.id===object.levelId),building=p.buildings.find(b=>b.id===level.buildingId);return hashJSON({object,level,building,system:null});};
  const allowance=async(p,id)=>({objectId:id,objectContextSHA256:await context(p,id),radialAllowanceM:0,source:S});
  const raw=async(project,allowances)=>({project,expectedProjectSHA256:await hashJSON(project),allowances});
  const others=await Promise.all(project.bim.elements.filter(e=>e.id!=='P0').map(e=>allowance(project,e.id)));
  const beforeInput=await raw(project,others),before=await buildCrossServiceCoordination(beforeInput),row=(r,id)=>r.objects.find(o=>o.objectId===id),pair=(r,a,b)=>r.pairs.find(v=>v.aId===a&&v.bId===b||v.aId===b&&v.bId===a),unrelated=r=>r.pairs.filter(v=>v.aId!=='P0'&&v.bId!=='P0');
  assert.equal(row(before,'P0').allowanceStatus,'missing');assert.equal(row(before,'P0').objectContextSHA256,null);
  assert.equal(row(before,'P0').currentObjectContextSHA256,await context(project,'P0'));
  const supplied={objectId:'P0',objectContextSHA256:row(before,'P0').currentObjectContextSHA256,radialAllowanceM:0,source:S};
  const repairedInput=await raw(project,[...others,supplied]),repaired=await buildCrossServiceCoordination(repairedInput);
  assert.equal(row(repaired,'P0').allowanceStatus,'explicit');assert.equal(pair(repaired,'D0','P0').status,'potential-contact-or-overlap');near(pair(repaired,'D0','P0').overlapM,.05);
  assert.deepEqual(unrelated(repaired),unrelated(before));
  const modified=structuredClone(project);modified.revision++;const g=modified.bim.elements.find(e=>e.id==='P0').geometry;g.start[2]+=.25;g.end[2]+=.25;
  const newProject=normalizeBuildingProject(modified),staleInput=await raw(newProject,repairedInput.allowances),stale=await buildCrossServiceCoordination(staleInput);
  assert.equal(row(stale,'P0').allowanceStatus,'stale');assert.equal(row(stale,'P0').objectContextSHA256,supplied.objectContextSHA256);assert.notEqual(row(stale,'P0').currentObjectContextSHA256,supplied.objectContextSHA256);assert.equal(row(stale,'P0').currentObjectContextSHA256,await context(newProject,'P0'));
  assert.equal(pair(stale,'D0','P0').status,'blocked-allowance');
  const nextInput=await raw(newProject,[...others,{...supplied,objectContextSHA256:row(stale,'P0').currentObjectContextSHA256}]),next=await buildCrossServiceCoordination(nextInput);
  assert.equal(pair(next,'D0','P0').status,'separated-outer-bound');near(pair(next,'D0','P0').overlapM,-.2);assert.deepEqual(unrelated(next),unrelated(repaired));
  const invalidInput=await raw(newProject,[...others,{...supplied,objectContextSHA256:row(stale,'P0').currentObjectContextSHA256,radialAllowanceM:-.1}]);
  const invalid=await buildCrossServiceCoordination(invalidInput);assert.equal(row(invalid,'P0').allowanceStatus,'invalid');assert.equal(pair(invalid,'D0','P0').status,'blocked-allowance');
  for(const [input,result] of [[beforeInput,before],[staleInput,stale],[nextInput,next],[invalidInput,invalid]]){
   const files=await buildCrossServiceReviewFiles(input,result),register=files.files.find(f=>f.name==='cross-service-objects.csv');assert.ok(register);assert.ok(register.content.includes('currentObjectContextSHA256')&&register.content.includes('radialAllowanceM')&&register.content.includes(row(result,'P0').currentObjectContextSHA256));
   assert.equal(register.content.trimEnd().split('\n').length,result.objects.length+1);assert.equal(result.readyForConstruction,false);
  }
  await assert.rejects(()=>buildCrossServiceReviewFiles(nextInput,repaired),/stale or altered/);
  assert.equal(JSON.stringify(project),original);
  console.log('cross-service condition repair',JSON.stringify({floorCount,objects:before.objects.length,pairs:before.pairs.length,missing:row(before,'P0').allowanceStatus,stale:row(stale,'P0').allowanceStatus,repaired:row(next,'P0').allowanceStatus,invalid:row(invalid,'P0').allowanceStatus,beforeOverlapM:pair(repaired,'D0','P0').overlapM,afterOverlapM:pair(next,'D0','P0').overlapM,unchangedPairs:unrelated(next).length,oldReceiptRejected:true}));
 }
});

test('cross-service calls snapshot in-flight model, allowance, receipt and section edits',async t=>{
 for(const floorCount of [2,4]){
  const p=createBuildingProject({floorCount});p.schemaVersion=2;p.bim=emptyBimData();
  for(const [i,l] of p.levels.entries())for(const [prefix,category,start,end,diameter] of [['D','duct',[1,1,2],[4,1,2],.4],['P','pipe',[2,.5,2.35],[2,1.5,2.35],.2]]){
   const id=prefix+i;p.bim.elements.push({id,name:id,category,levelId:l.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:{kind:'segment',section:'circle',start,end,diameter,wallThickness:0}});
  }
  const project=normalizeBuildingProject(p),building=project.buildings[0],allowances=[];
  for(const object of project.bim.elements){const level=project.levels.find(l=>l.id===object.levelId);allowances.push({objectId:object.id,objectContextSHA256:await hashJSON({object,level,building,system:null}),radialAllowanceM:0,source:S});}
  const raw={project,expectedProjectSHA256:await hashJSON(project),allowances},original=structuredClone(raw);
  const baseline=await buildCrossServiceCoordination(original),cut=[{buildingId:building.id,axis:'x',positionM:building.x+2}];
  const baselineFiles=await buildCrossServiceReviewFiles(original,baseline),baselineSection=await buildCrossServiceSectionFiles(original,baseline,cut);
  const pending=buildCrossServiceCoordination(raw);raw.allowances[0].radialAllowanceM=.1;raw.project.revision++;
  assert.deepEqual(await pending,baseline);
  raw.project=structuredClone(original.project);
  const revised=await buildCrossServiceCoordination(raw),find=r=>r.pairs.find(x=>x.aId==='D0'&&x.bId==='P0');
  near(find(baseline).overlapM,-.05);near(find(revised).overlapM,.05);
  assert.deepEqual(revised.pairs.filter(x=>x.aId!=='D0'&&x.bId!=='D0'),baseline.pairs.filter(x=>x.aId!=='D0'&&x.bId!=='D0'));
  await assert.rejects(buildCrossServiceReviewFiles(raw,baseline),/stale or altered/);
  const mutable=structuredClone(baseline),review=buildCrossServiceReviewFiles(original,mutable);mutable.coverage.expectedPairs++;
  assert.deepEqual(await review,baselineFiles);
  const moving=structuredClone(cut),section=buildCrossServiceSectionFiles(original,baseline,moving);moving[0].positionM=building.x+3;
  assert.deepEqual(await section,baselineSection);
  assert.notEqual((await buildCrossServiceSectionFiles(original,baseline,moving)).sectionSHA256,baselineSection.sectionSHA256);
  t.diagnostic(JSON.stringify({floorCount,pairs:baseline.pairs.length,baselineOverlapM:find(baseline).overlapM,revisedOverlapM:find(revised).overlapM,oldReceiptRejected:true,inFlightSnapshots:3}));
 }
});
