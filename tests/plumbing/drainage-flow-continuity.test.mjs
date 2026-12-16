import test from 'node:test';
import assert from 'node:assert/strict';
import {assessDrainageContinuity,drainageContinuityCSV,drainageContinuityReviewFiles} from '../../dist/core/plumbing/drainage-flow-continuity.js';
function fixture(){
 const s='Public synthetic assumptions, not engineering acceptance';
 const project={buildings:[{id:'B',x:10,y:20}],levels:[{id:'L1',buildingId:'B',elevation:0},{id:'L2',buildingId:'B',elevation:3.6},{id:'L3',buildingId:'B',elevation:7.2},{id:'L4',buildingId:'B',elevation:10.8}],bim:{systems:[{id:'D',discipline:'plumbing'}],elements:[]}};
 const positions={A:[10,20,10.9],B:[10,24,10.9],J:[20,22,10.8],O:[30,22,10.7],C:[10,30,3.7],P:[20,30,3.6]};
 const mk=(objectId,from,to,levelId)=>{const z=project.levels.find(l=>l.id===levelId).elevation;const p=k=>positions[k].map((v,i)=>v-[10,20,z][i]);project.bim.elements.push({id:objectId,levelId,systemId:'D',category:'pipe',geometry:{kind:'segment',section:'circle',start:p(from),end:p(to),diameter:.22,wallThickness:.01}});return {objectId,from,to,direction:'start-to-end',geometrySource:s,serviceSource:s};};
 const pipes=[mk('P1','A','J','L4'),mk('P2','B','J','L3'),mk('P3','J','O','L2'),mk('P4','C','P','L1')];
 const topology={source:s,endpointToleranceM:1e-6,nodes:Object.entries(positions).map(([nodeId,positionM])=>({nodeId,positionM,buildingId:'B',kind:['O','P'].includes(nodeId)?'outlet':'junction',source:s})),pipes};
 const condition=(conditionId,a,b)=>({conditionId,conditionSource:s,inflows:Object.keys(positions).map(nodeId=>({nodeId,flowM3s:({A:a,B:b,C:.002})[nodeId]??0,source:s})),hydraulics:pipes.map(({objectId})=>({objectId,manningN:.013,roughnessSource:s,maxFillRatio:.5,fillLimitSource:s}))});
 return {project,topology,conditions:[condition('normal',.005,.006),condition('peak',.01,.01)]};
}
function checks(assess,makeCSV,check){
 const f=fixture(),run=x=>assess(x.project,x.topology,x.conditions),r=run(f),n=r.ledgers[0],p=r.ledgers[1];
 const q=(l,k)=>l.pipes.find(x=>x.objectId===k).designDemandM3s;
 const row=(i,k,v=r)=>v.batch.conditions[i].rows.find(x=>x.objectId===k);
 const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-10;
 const cap=Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013;
 check(near(q(n,'P3'),.011),'branch sum');check(near(n.totalLocalM3s,.013),'local sum');check(near(n.totalOutletM3s,.013),'outlets counted once');check(near(n.globalDemandResidualM3s,0),'mass ledger');check(near(row(0,'P3').capacityM3s,cap),'independent half-full capacity');check(row(0,'P3').status==='solved','normal trunk');check(near(q(p,'P3'),.02),'peak trunk demand');check(row(1,'P3').status==='capacity-exceeded'&&row(1,'P3').depthM===null,'peak no invented depth');
 const rev=fixture();rev.project.bim.elements[2].geometry.diameter=.26;const revised=run(rev);check(row(1,'P3',revised).status==='solved','diameter revision');check(near(row(1,'P3',revised).capacityM3s,cap*1.2**(8/3)),'capacity revision reference');
 const missing=fixture();missing.conditions[0].inflows=missing.conditions[0].inflows.filter(x=>x.nodeId!=='B');const m=run(missing);check(q(m.ledgers[0],'P2')===null&&q(m.ledgers[0],'P3')===null,'missing inflow propagates');check(near(q(m.ledgers[0],'P1'),.005)&&near(q(m.ledgers[0],'P4'),.002),'independent branches continue');check(m.ledgers[0].totalOutletM3s===null,'no partial discharge as complete');
 const shifted=fixture();shifted.project.bim.elements[0].geometry.end[0]+=.02;const g=run(shifted);check(g.ledgers[0].pipes.find(x=>x.objectId==='P1').geometryIssue==='endpoint-mismatch','geometry mismatch');check(q(g.ledgers[0],'P3')===null,'mismatch propagates');check(row(0,'P4',g).status==='solved','unrelated branch solved');
 const bad=fixture();bad.topology.pipes.push({...bad.topology.pipes[0],objectId:'P4'});let rejected=false;try{run(bad)}catch(e){rejected=true;}check(rejected,'duplicate/split rejection');
 const cycle=fixture();cycle.topology.nodes.find(n=>n.nodeId==='O').kind='junction';cycle.topology.pipes[3]={...cycle.topology.pipes[3],from:'O',to:'A'};cycle.topology.nodes=cycle.topology.nodes.filter(n=>!['C','P'].includes(n.nodeId));for(const c of cycle.conditions)c.inflows=c.inflows.filter(n=>!['C','P'].includes(n.nodeId));rejected=false;try{run(cycle)}catch(e){rejected=/cyclic/.test(e.message);}check(rejected,'cycle rejection');
 const receipt={association:{projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-reference-not-a-hash'},...r};const csv=makeCSV(receipt);check(csv.split('\r\n').length-2===12,'editable node ledger rows');check(r.readyForConstruction===false,'no approval');
 return {referenceCapacityM3s:cap,normalDemandM3s:q(n,'P3'),peakDemandM3s:q(p,'P3'),normalOutletM3s:n.totalOutletM3s,peakOutletM3s:p.totalOutletM3s,revisedCapacityM3s:row(1,'P3',revised).capacityM3s,fixture:f,result:r,missing:m,shifted:g,revised,CSV:csv};
}

test('explicit multi-floor gravity demand continuity and revision',()=>{checks(assessDrainageContinuity,drainageContinuityCSV,(ok,label)=>assert.ok(ok,label));});

/** Independent numeric CAD entity readback, not the producer's primitives. */
function dxfLines(content){
 const a=content.trimEnd().split('\n'),out=[];let cur=null;
 for(let i=0;i<a.length;i+=2){const k=a[i],v=a[i+1];if(k==='0'){if(cur)out.push(cur);cur=v==='LINE'?{}:null;}else if(cur)cur[k]=v;}
 if(cur)out.push(cur);return out;
}
function profileChecks(assess,review,check){
 const assoc={projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-reference-not-a-hash'};
 const run=f=>review({association:assoc,...assess(f.project,f.topology,f.conditions)});
 const f=fixture(),r=run(f),near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-8;
 const row=(x,c,p)=>x.register.find(v=>v.conditionId===c&&v.objectId===p);
 const o=r.index.find(x=>x.conditionId==='normal'&&x.outletId==='O');
 const lines=dxfLines(r.files.find(x=>x.name===o.name).content);
 const root=10,branch=Math.sqrt(104);
 check(r.files.length===5&&r.index.length===4,'four profiles and register');
 check(r.register.length===8,'each condition pipe counted once');
 check(o.plottedObjectIds.length===3&&lines.length===3,'three native centreline entities');
 check(near(row(r,'normal','P3').upstreamStationM,root)&&row(r,'normal','P3').downstreamStationM===0,'trunk distance to outlet');
 check(near(row(r,'normal','P1').upstreamStationM,root+branch),'independent branch path length');
 check(near(row(r,'normal','P2').downstreamStationM,root),'common junction station');
 const trunk=lines.find(x=>near(+x['10'],10000)&&near(+x['11'],0));
 check(trunk&&near(+trunk['20'],10800)&&near(+trunk['21'],10700),'native mm centreline elevations and station');
 check(lines.every(l=>+l['10']>+l['11']),'downstream flow direction');
 check(row(r,'peak','P3').calculationStatus==='capacity-exceeded','peak status retained');
 check(row(r,'peak','P3').demandM3s===.02,'peak design demand');
 const revised=fixture();revised.project.bim.elements[2].geometry.diameter=.26;const rev=run(revised);
 check(row(rev,'peak','P3').calculationStatus==='solved','revision recomputed');
 check(near(row(rev,'peak','P3').innerDiameterM,.24),'revised diameter retained');
 check(near(row(rev,'peak','P3').upstreamStationM,root),'diameter change preserves station');
 const missing=fixture();missing.project.bim.elements[0].geometry.end[0]+=.02;const bad=run(missing);
 check(row(bad,'normal','P1').profileStatus==='blocked-route'&&row(bad,'normal','P1').upstreamStationM===null,'geometry mismatch not plotted');
 check(row(bad,'normal','P2').profileStatus==='plotted'&&row(bad,'normal','P4').profileStatus==='plotted','independent geometry preserved');
 check(row(bad,'normal','P3').profileStatus==='plotted'&&row(bad,'normal','P3').demandM3s===null,'known geometry unknown flow');
 const bo=bad.index.find(x=>x.conditionId==='normal'&&x.outletId==='O');
 check(dxfLines(bad.files.find(x=>x.name===bo.name).content).length===2,'actual blocked geometry omitted');
 check(bad.files.every(x=>!x.content.includes('NaN')),'no invalid numeric output');
 check(r.readyForConstruction===false&&r.engineeringApproved===false,'not approval');
 return {baseline:r,revised:rev,shifted:bad,fixture:f};
}
test('outlet-relative 1:1 native CAD profiles and blocked-route register',()=>{profileChecks(assessDrainageContinuity,drainageContinuityReviewFiles,(ok,label)=>assert.ok(ok,label));});
