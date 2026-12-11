import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoupledProductionExample} from '../../dist/core/structural/coupled-production-tools.js';
import {solveWallPlateFrameCoupling,solvePlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
import {replayCoupledFootings} from '../../dist/core/structural/coupled-footing-replay.js';
import {hashJSON} from '../../dist/core/production-data.js';
const source='Public synthetic support mapping and uniform soil spring reference',modelHash='a'.repeat(64);
const near=(a,b,t=1e-8,s=Math.max(1,Math.abs(b)))=>assert.ok(Math.abs(a-b)<=t*s,`${a} != ${b}`);
const support=(kind,nodeId)=>({kind,nodeId});
function fixture(wall=true){
 const model=createCoupledProductionExample({wall});model.frame.sourceRevision=8;model.frame.sourceModelHash=modelHash;
 return {format:'tensorarchitect-coupled-footing-replay',schemaVersion:1,model,expectedSourceModelSHA256:modelHash,expectedSourceRevision:8,expectedCoupledInputSHA256:'',expectedCalculationSHA256:'',footings:[{id:'F1',objectId:'BIM-F1',centerM:[1,1,0],lengthM:4,widthM:4,subgradeModulusNPerM3:20e6,sources:{geometry:source,soil:source,mapping:source,loadScope:'Superstructure only, explicitly excludes self-weight and overburden'},supports:[0,1,2,3].map(i=>support('frame','B'+i))}]};
}
async function bind(p){p.expectedCoupledInputSHA256=await hashJSON(p.model);p.expectedCalculationSHA256=await hashJSON(p.model.wall?solveWallPlateFrameCoupling(p.model):solvePlateFrameCoupling(p.model));return p;}
function valid(r){assert.equal(r.status,'partial-one-way-contact');assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);for(const f of r.footings){assert.ok(f.transferredResultantResidual<=1e-10);assert.ok(f.contact.execution.relativeEnergyResidual<=1e-10);}}
test('coupled whole-model force/moment transfer and rectangular full contact analytical pressure',async()=>{
 let max=0;for(const wall of [false,true]){const p=await bind(fixture(wall)),before=JSON.stringify(p),r=await replayCoupledFootings(p),f=r.footings[0],P=wall?6000:4000,ey=wall?-1/3:0;
  valid(r);assert.equal(JSON.stringify(p),before);assert.equal(r.calculationSHA256,p.expectedCalculationSHA256);assert.equal(r.sourceRevision,8);assert.equal(r.unselectedReactions.length,0);assert.equal(f.supportActions.length,4);
  near(f.forceN[2],P);near(f.momentNm[0],P*ey);near(f.momentNm[1],0);near(f.eccentricityXM,0);near(f.eccentricityYM,ey);near(f.contact.pressure.maxPa,P/16*(1+6*Math.abs(ey)/4));near(f.contact.settlement.centerM,P/(16*20e6));max=Math.max(max,f.transferredResultantResidual);
 }console.log('whole-model transfer max',max);
});
test('base moment and shifted footing center preserve exact vertical wrench and partial triangular contact',async()=>{
 const p=fixture(false);p.model.frame.loadCases[0].nodalLoads=[{nodeId:'B0',forces:[0,0,-2000],moments:[0,1000,0]}];p.footings[0].centerM=[-.1,1,0];p.footings[0].lengthM=4.4;
 // Independent equilibrium: pressure 4 kN centered at (1,1), point load 2 kN at (0,0), applied +My=1 kNm.
 const P=6000,ex=(4000*1.1+2000*.1+1000)/P,ey=-2000/P;
 const a=await replayCoupledFootings(await bind(p)),f=a.footings[0];valid(a);near(f.eccentricityXM,ex);near(f.eccentricityYM,ey);assert.equal(f.contact.contactStatus,'partial-contact');
 const q=structuredClone(p),shift=[10,-7,3];q.model.frame.nodes.forEach(n=>n.position=n.position.map((v,i)=>v+shift[i]));q.model.plate.nodes.forEach(n=>{n.xM+=shift[0];n.yM+=shift[1]});q.model.elevationM+=shift[2];q.footings[0].centerM=q.footings[0].centerM.map((v,i)=>v+shift[i]);const b=await replayCoupledFootings(await bind(q));valid(b);near(b.footings[0].eccentricityXM,ex);near(b.footings[0].eccentricityYM,ey);near(b.footings[0].contact.pressure.maxPa,f.contact.pressure.maxPa);
 // Single centered plate resultant with x offset: exact triangular compression-only strip.
 const t=fixture(false);t.footings[0].centerM=[-.2,1,0];t.footings[0].lengthM=4.6;const g=(await replayCoupledFootings(await bind(t))).footings[0];const L=3*(2.3-1.2);near(g.eccentricityXM,1.2);near(g.contact.contactAreaM2,4*L);near(g.contact.pressure.maxPa,8000/(4*L));console.log('triangular contact area / max pressure',g.contact.contactAreaM2,g.contact.pressure.maxPa);
});
test('independent wall and plate restraints included once, shared aliases rejected',async()=>{
 const p=fixture(true);p.model.wall.subdivisionsU=2;p.model.wall.nodes=[];for(let j=0;j<=1;j++)for(let i=0;i<=2;i++)p.model.wall.nodes.push({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[0,0],supportSource:source,loadSource:source});p.model.wallConnections=p.model.wallConnections.map(v=>({...v,wallNodeId:v.wallNodeId.replace(/^W1:/,'W2:')}));
 p.footings[0].supports.push(support('wall','W1:0'));const r=await replayCoupledFootings(await bind(p));valid(r);near(r.footings[0].forceN[2],6000);near(r.footings[0].momentNm[0],-2000);assert.equal(r.footings[0].supportActions.length,5);assert.ok(Math.abs(r.footings[0].supportActions.find(n=>n.kind==='wall').reaction[2])>1);
 const q=structuredClone(p);q.footings[0].supports.push(support('wall','W0:0'));await assert.rejects(()=>replayCoupledFootings(q),/shared alias/);
 const a=fixture(false);a.model.plate.nodes.push({id:'P4',xM:4,yM:0,fixed:[true,true,true],supportSource:source},{id:'P5',xM:4,yM:2,fixed:[true,true,true],supportSource:source});a.model.plate.elements.push({id:'Q2',nodeIds:['P1','P4','P5','P2'],pressurePa:1000,source});a.footings.push({...structuredClone(a.footings[0]),id:'F2',objectId:'BIM-F2',centerM:[4,1,3],supports:[support('plate','P4'),support('plate','P5')]});const b=await replayCoupledFootings(await bind(a));valid(b);near(b.footings.reduce((s,f)=>s+f.forceN[2],0),8000);assert.equal(b.unselectedReactions.length,0);const plate=b.footings[1];assert.ok(plate.supportActions.every(n=>n.kind==='plate'));assert.ok(Math.abs(plate.momentNm[1])>1);
});
test('unselected reactions explicit and duplicate mapping or unsupported load rejected',async()=>{
 const p=fixture(false);p.footings[0].supports=[support('frame','B0')];p.footings[0].centerM=[0,0,0];const r=await replayCoupledFootings(await bind(p));valid(r);near(r.footings[0].forceN[2],1000);assert.equal(r.unselectedReactions.length,3);near(r.unselectedReactions.reduce((s,n)=>s+n.reaction[2],0),3000);
 for(const change of [v=>v.expectedSourceModelSHA256='b'.repeat(64),v=>v.expectedSourceRevision++,v=>v.expectedCalculationSHA256='b'.repeat(64),v=>v.expectedCoupledInputSHA256='b'.repeat(64),v=>v.footings[0].supports.push(support('frame','B0')),v=>v.footings[0].supports.push(support('plate','P0')),v=>v.footings[0].supports.push(support('frame','T0')),v=>v.footings[0].centerM[2]=1,v=>v.footings[0].centerM[0]=10,v=>v.footings[0].sources.soil='',v=>v.footings[0].subgradeModulusNPerM3=0]){const q=await bind(fixture(false));change(q);await assert.rejects(()=>replayCoupledFootings(q));}
 for(const change of [v=>v.model.frame.loadCases[0].nodalLoads=[{nodeId:'B0',forces:[10,0,0],moments:[0,0,0]}],v=>v.model.frame.loadCases[0].nodalLoads=[{nodeId:'B0',forces:[0,0,0],moments:[0,0,10]}],v=>v.model.plate.elements[0].pressurePa=-1000]){const q=fixture(false);change(q);await bind(q);await assert.rejects(()=>replayCoupledFootings(q));}
});
