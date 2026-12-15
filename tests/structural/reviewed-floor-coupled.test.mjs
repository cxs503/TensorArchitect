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
