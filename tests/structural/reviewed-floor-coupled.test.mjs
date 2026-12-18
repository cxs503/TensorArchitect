import test from 'node:test';
import {checkReviewedCoupledTopology} from '../../dist/core/structural/reviewed-floor-coupled.js';

const clone=v=>JSON.parse(JSON.stringify(v));
const check=(v,m)=>{if(!v)throw new Error(m);};
function reject(fn,rx){
 let e;try{fn();}catch(err){e=err;}
 check(e instanceof Error&&rx.test(e.message),'Expected '+rx+', got '+String(e));
}
function fixture(height=3,revision=1){
 const sha=revision===1?'a'.repeat(64):'b'.repeat(64),nodes=[],members=[],floors=[];
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)nodes.push({id:'N'+i+j,position:[4*j,0,i*height],restraints:Array(6).fill(i===0),supportSource:'Explicit synthetic DOFs',connectionSource:'Explicit synthetic joint'});
 for(let i=1;i<=4;i++){
  const levelId='L'+i,beamObjectIds=[],columnObjectIds=[];
  for(let j=0;j<2;j++){const objectId='C'+i+j;columnObjectIds.push(objectId);members.push({id:'M-'+objectId,objectId,from:'N'+(i-1)+j,to:'N'+i+j,localY:[0,1,0]});}
  const objectId='B'+i;beamObjectIds.push(objectId);members.push({id:'M-'+objectId,objectId,from:'N'+i+'0',to:'N'+i+'1',localY:[0,1,0]});
  floors.push({levelId,beamObjectIds,columnObjectIds});
 }
 const audit={format:'tensorarchitect-floor-connectivity-audit',schemaVersion:1,projectSHA256:sha,sourceRevision:revision,topologyReviewClear:true,issues:[],nodes,members,floors};
 const frame={sourceRevision:revision,sourceModelHash:sha,nodes:nodes.map(n=>({id:n.id,position:n.position,restraints:n.restraints,prescribed:Array(6).fill(0)})),members};
 const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:['G','Q'].map(id=>({id,request:{format:'tensorarchitect-multi-surface-frame',schemaVersion:1,expectedSourceModelSHA256:sha,expectedSourceRevision:revision,model:{frame:clone(frame)}}}))};
 return {audit,request};
}
test('four-storey exact topology, both primitive cases and revised geometry',()=>{
 const f=fixture(),before=JSON.stringify(f),r=checkReviewedCoupledTopology(f.audit,f.request);
 check(r.reviewedNodes===10&&r.reviewedMembers===12&&r.primitiveCaseIds.length===2&&r.floors.length===4,'wrong mapping');
 check(r.engineeringApproved===false&&JSON.stringify(f)===before,'mutated input or approval');
 const g=fixture(3.2,2),next=checkReviewedCoupledTopology(g.audit,g.request);
 check(next.sourceRevision===2&&g.audit.nodes[8].position[2]===12.8,'revision not retained');
 reject(()=>checkReviewedCoupledTopology(g.audit,f.request),/Stale/);
});
test('changed topology, supports, member orientation or identity in either case fail closed',()=>{
 const mutations=[
  [f=>f.audit.issues.push({code:'missing-expected-beam'}),/Unresolved/],
  [f=>{f.audit.nodes[0].supportSource='';},/Explicit reviewed support/],
  [f=>f.request.cases[1].request.model.frame.nodes.pop(),/coverage/],
  [f=>{f.request.cases[0].request.model.frame.nodes[0].restraints[0]=false;},/support differs/],
  [f=>{f.request.cases[1].request.model.frame.nodes[2].position[2]+=.01;},/support differs/],
  [f=>{f.request.cases[0].request.model.frame.nodes[0].prescribed[0]=.01;},/support differs/],
  [f=>{f.request.cases[1].request.model.frame.members[0].objectId='WRONG';},/member differs/],
  [f=>{f.request.cases[0].request.model.frame.members[0].localY=[1,0,0];},/member differs/],
  [f=>{f.request.cases[1].request.model.frame.members[0].from='N01';},/member differs/],
  [f=>{f.request.cases[0].request.model.frame.members[1].id=f.request.cases[0].request.model.frame.members[0].id;},/Duplicate/],
  [f=>{f.request.cases[1].request.model.frame.sourceModelHash='c'.repeat(64);},/Stale/]
 ];
 for(const [mutate,rx] of mutations){const f=fixture();mutate(f);reject(()=>checkReviewedCoupledTopology(f.audit,f.request),rx);}
});

import '../../scripts/structural/verify-reviewed-coupled-input.mjs';
import {buildReviewedCoupledRequest} from '../../dist/core/structural/reviewed-floor-coupled.js';
import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
import {hashJSON} from '../../dist/core/production-data.js';
const src='Public synthetic axial series reference, not engineering approval';
const near=(a,b,t=1e-8)=>check(Math.abs(a-b)<=t*Math.max(1e-12,Math.abs(b)),a+' != '+b);
async function fourStoreyConditions(height=3,revision=1){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[],floors=[];
 const node=(i,j)=>'N'+i+j;
 for(let i=0;i<=4;i++)xy.forEach(([x,y],j)=>nodes.push({id:node(i,j),position:[x,y,i*height],restraints:Array(6).fill(i===0),supportSource:src,connectionSource:src}));
 for(let i=1;i<=4;i++){
  const beamObjectIds=[],columnObjectIds=[];
  for(let j=0;j<4;j++){
   const c='C'+i+j,b='B'+i+j;columnObjectIds.push(c);beamObjectIds.push(b);
   members.push({id:'M-'+c,objectId:c,from:node(i-1,j),to:node(i,j),localY:[1,0,0]},{id:'M-'+b,objectId:b,from:node(i,j),to:node(i,(j+1)%4),localY:[0,0,1]});
  }
  floors.push({levelId:'L'+i,beamObjectIds,columnObjectIds});
 }
 const audit={format:'tensorarchitect-floor-connectivity-audit',schemaVersion:1,sourceRevision:revision,projectSHA256:(revision===1?'a':'b').repeat(64),topologyReviewClear:true,issues:[],nodes,members,floors};
 const memberProperties=members.map(m=>({objectId:m.objectId,materialId:'M',sectionId:'S',source:src}));
 const frame={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},materials:[{id:'M',E:30e9,G:12.5e9,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}]};
 function primitive(id,P){
  const plates=[],walls=[],nodalLoads=[];
  for(let i=1;i<=4;i++){
   for(const j of [0,1])nodalLoads.push({nodeId:node(i,j),forces:[0,0,-P],moments:[0,0,0]});
   const plate={format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],j)=>({id:'P'+j,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:P,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}};
   plates.push({id:'P'+i,objectId:'SLAB'+i,model:plate,elevationM:i*height,elevationSource:src,connections:xy.map((_,j)=>({surfaceNodeId:'P'+j,frameNodeId:node(i,j),source:src}))});
   const wallNodes=[],connections=[];
   for(let v=0;v<=1;v++)for(let u=0;u<=1;u++){
    const wid='W'+u+':'+v;wallNodes.push({id:wid,fixed:[i===1&&v===0,i===1&&v===0],force:[0,0],supportSource:src,loadSource:src});
    connections.push({surfaceNodeId:wid,frameNodeId:node(i-1+v,u),source:src});
   }
   walls.push({id:'W'+i,objectId:'WALL'+i,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis:'+X',originM:[0,0,(i-1)*height],lengthM:2,heightM:height,subdivisionsU:1,subdivisionsV:1,EPa:30e9,nu:0,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes:wallNodes},connections});
  }
  const footings=xy.map(([x,y],j)=>({id:'F'+j,objectId:'BASE'+j,nodeId:node(0,j),centerM:[x,y,0],lengthM:1,widthM:1,subgradeModulusNPerM3:j<2?40e6:20e6,source:src}));
  return {id,source:src,loadCase:{id,source:src,nodalLoads},plates,walls,footings};
 }
 const conditions={expectedAuditSHA256:await hashJSON(audit),frame,memberProperties,zeroPrescribedSource:src,cases:[primitive('G',1000),primitive('Q',500)],combinations:[{id:'U',source:'Explicit synthetic coefficients',factors:[{caseId:'G',factor:1.2},{caseId:'Q',factor:1.6}]}]};
 return {audit,conditions};
}
test('four-storey reviewed topology generates coupled load input and solves axial series reference',async()=>{
 const {audit,conditions}=await fourStoreyConditions();
 const {request,memberPropertySources}=await buildReviewedCoupledRequest(audit,conditions);
 check(memberPropertySources.length===32,'missing properties');
 const r=(await solveMultiSurfaceLoadCombinations(request)).results[0].result;
 let total=0;
 for(const f of r.footings){const j=Number(f.nodeId.slice(-1));near(f.centerReaction[0],j<2?16000:8000);total+=f.centerReaction[0];}
 near(total,48000);
 for(const n of r.frameNodes){const level=Number(n.id[1]);const sum=Array.from({length:level},(_,k)=>4-k).reduce((a,b)=>a+b,0);near(n.displacement[2],-.0004-sum*2e-6);}
 for(const m of r.frameMembers.filter(m=>m.objectId.startsWith('C')))near(m.localEndForces[0],(5-Number(m.objectId[1]))*2000);
 check(Math.max(r.execution.freeBackwardError,r.execution.forceResidual,r.execution.momentResidual,r.execution.energyResidual)<=1e-8,'failed equilibrium');
 check(r.engineeringApproved===false,'unexpected approval');
 const revised=await fourStoreyConditions(3.2,2);
 let e;try{await buildReviewedCoupledRequest(revised.audit,conditions);}catch(err){e=err;}
 check(e instanceof Error&&/Stale engineering conditions/.test(e.message),'stale conditions accepted');
 const updated=await buildReviewedCoupledRequest(revised.audit,revised.conditions);
 const rr=(await solveMultiSurfaceLoadCombinations(updated.request)).results[0].result;
 near(rr.frameNodes.find(n=>n.id==='N40').displacement[2],-.0004-10*2000*3.2/(30e9*.1));
 check(updated.request.cases[0].request.expectedModelSHA256!==request.cases[0].request.expectedModelSHA256,'revision failed to invalidate model');
});
test('coupled condition input cannot inject topology, unknown assignments or unsupported load types',async()=>{
 const changes=[c=>{c.frame.nodes=[];},c=>{c.memberProperties[0].sectionId='UNKNOWN';},c=>{c.cases[0].loadCase.gravity={};},c=>{delete c.cases[1].plates;},c=>{c.cases[0].loadCase.id='OTHER';}];
 for(const mutate of changes){const {audit,conditions}=await fourStoreyConditions();mutate(conditions);let e;try{await buildReviewedCoupledRequest(audit,conditions);}catch(err){e=err;}check(e instanceof Error,'invalid input accepted');}
});

test('reviewed coupled request binds the invocation snapshot during asynchronous edits',async()=>{
 const baseline=await fourStoreyConditions(),expected=await buildReviewedCoupledRequest(baseline.audit,baseline.conditions);
 const {audit,conditions}=await fourStoreyConditions();
 const pending=buildReviewedCoupledRequest(audit,conditions);
 // The first digest is asynchronous. A caller may edit the workspace in this interval.
 audit.nodes.find(n=>n.id==='N40').position[2]=15;
 conditions.frame.sections[0].A=.2;
 conditions.memberProperties[0].source='Edited assignment';
 conditions.cases[0].loadCase.nodalLoads[0].forces[2]=-9000;
 conditions.cases[1].plates[0].model.elements[0].pressurePa=1700;
 conditions.combinations[0].factors[0].factor=2;
 const actual=await pending;
 check(JSON.stringify(actual)===JSON.stringify(expected),'invocation snapshot was changed by caller');
 for(const c of actual.request.cases)check(c.request.expectedModelSHA256===await hashJSON(c.request.model),'model digest mismatch');
 // A subsequent explicit revision must still generate a new model.
 const revised=await fourStoreyConditions(3.2,2);
 const next=await buildReviewedCoupledRequest(revised.audit,revised.conditions);
 check(next.request.cases[0].request.expectedModelSHA256!==actual.request.cases[0].request.expectedModelSHA256,'revised model was not recomputed');
});

import {verifyReviewedCoupledAudit} from '../../dist/core/structural/reviewed-floor-coupled.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from '../../dist/core/structural/floor-connectivity-audit.js';

// Public synthetic preview receipt; no fabricated actual BIM or whole-solve acceptance.
async function interiorGateFixture(height,revision,offset=null){
 const f=fixture(height,revision),a=f.audit;
 const p={format:'tensorarchitect-project-structural-preview',schemaVersion:1,project:{id:'PUBLIC-COUPLED-INTERIOR',revision,sha256:a.projectSHA256},candidates:[],unsupported:[],geometryDraft:{nodes:[],memberAssignments:[]}};
 const groups=a.nodes.map(n=>({nodeId:n.id,position:n.position.slice(),endpointIds:[],source:'Synthetic explicit joint'}));
 const byId=id=>groups.find(g=>g.nodeId===id);
 const add=(m,levelId,category)=>{
  const start=byId(m.from).position,end=byId(m.to).position,from=m.id+'-I',to=m.id+'-J';
  p.candidates.push({objectId:m.objectId,levelId,category,axis:{start:start.slice(),end:end.slice()}});
  p.geometryDraft.nodes.push({id:from,position:start.slice()},{id:to,position:end.slice()});
  p.geometryDraft.memberAssignments.push({id:m.id,objectId:m.objectId,from,to,materialId:null,sectionId:'S',localY:m.localY.slice()});
  byId(m.from).endpointIds.push(from);byId(m.to).endpointIds.push(to);
 };
 for(const m of a.members)add(m,'L'+m.objectId[1],m.objectId.startsWith('C')?'column':'beam');
 if(offset!==null){
  groups.push({nodeId:'MID',position:[2,offset,2*height],endpointIds:[],source:'Synthetic branch endpoint'});
  add({id:'M-BRANCH',objectId:'BRANCH',from:'MID',to:'N30',localY:[0,1,0]},'L2','beam');
 }
 p.previewSHA256=await hashJSON(p);
 const supports=groups.map(g=>({nodeId:g.nodeId,restraints:Array(6).fill(g.nodeId.startsWith('N0')),source:'Explicit synthetic DOFs'}));
 const input={expectedPreviewSHA256:p.previewSHA256,expectedProjectSHA256:p.project.sha256,toleranceM:1e-8,groups,supports,expectedBeams:a.floors.map((_,i)=>({levelId:'L'+(i+1),from:'N'+(i+1)+'0',to:'N'+(i+1)+'1',source:'Explicit synthetic frame schedule'}))};
 const audit=await verifyAndAuditFloorConnectivity(p,input,p.project.sha256);
 return {p,input,audit,digest:await hashJSON(audit)};
}
test('coupled receiving rejects unresolved exact or near interior joints in both revisions before solve',async()=>{
 for(const [height,revision] of [[3,1],[3.2,2]]){
  const clean=await interiorGateFixture(height,revision),ok=await verifyReviewedCoupledAudit(clean.p,clean.input,clean.digest);
  check(ok.auditSHA256===clean.digest&&ok.audit.topologyReviewClear,'normal reviewed topology rejected');
  for(const offset of [0,5e-9]){
   const f=await interiorGateFixture(height,revision,offset);
   // Reproduce the previous gate: basic audit is clear, digest valid, but no split.
   check(f.audit.topologyReviewClear&&f.audit.issues.length===0,'old graph audit was not clear');
   const receipt=await buildFloorConnectionReceiving(f.p,f.input,f.p.project.sha256);
   check(receipt.interiorContacts.length===1,'expected one interior contact');
   const c=receipt.interiorContacts[0];
   check(c.nodeId==='MID'&&c.targetObjectId==='B2'&&c.targetLevelId==='L2'&&Math.abs(c.stationM-2)<1e-12&&Math.abs(c.projectionM[2]-2*height)<1e-12,'incorrect contact location');
   let err;try{await verifyReviewedCoupledAudit(f.p,f.input,f.digest);}catch(e){err=e;}
   check(err instanceof Error&&/Unresolved interior contact: MID -> B2 \(L2\) at 2 m/.test(err.message),'unresolved joint not rejected or located: '+String(err));
  }
  const off=await interiorGateFixture(height,revision,.001);
  check((await verifyReviewedCoupledAudit(off.p,off.input,off.digest)).auditSHA256===off.digest,'off-axis geometry incorrectly rejected');
  let stale;try{await verifyReviewedCoupledAudit(clean.p,clean.input,'0'.repeat(64));}catch(e){stale=e;}
  check(stale instanceof Error&&/Stale reviewed topology digest/.test(stale.message),'stale review accepted');
  const missing=await interiorGateFixture(height,revision);
  missing.input.supports=missing.input.supports.filter(s=>s.nodeId!=='N40');
  missing.audit=await verifyAndAuditFloorConnectivity(missing.p,missing.input,missing.p.project.sha256);
  let unknown;try{await verifyReviewedCoupledAudit(missing.p,missing.input,await hashJSON(missing.audit));}catch(e){unknown=e;}
  check(unknown instanceof Error&&/Explicit free or restrained DOFs required at N40/.test(unknown.message),'unknown DOF accepted');
 }
});
