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
