import assert from 'node:assert/strict';
import test from 'node:test';
import {mapReviewedCoupledFrameTopology as map} from '../../dist/core/structural/reviewed-coupled-input.js';
function fixture(height=3,revision=1){
 const nodes=[],members=[];
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)nodes.push({id:'N'+i+j,position:[4*j,0,i*height],restraints:Array(6).fill(i===0),supportSource:'synthetic support',connectionSource:'synthetic joint'});
 for(let i=1;i<=4;i++){
  for(let j=0;j<2;j++)members.push({id:'M-C'+i+j,objectId:'C'+i+j,from:'N'+(i-1)+j,to:'N'+i+j,localY:[0,1,0]});
  members.push({id:'M-B'+i,objectId:'B'+i,from:'N'+i+'0',to:'N'+i+'1',localY:[0,1,0]});
 }
 const audit={format:'tensorarchitect-floor-connectivity-audit',schemaVersion:1,projectSHA256:(revision===1?'a':'b').repeat(64),sourceRevision:revision,topologyReviewClear:true,issues:[],nodes,members};
 const props=members.map(m=>({objectId:m.objectId,materialId:'M',sectionId:'S',source:'explicit synthetic assignment'}));
 return {audit,props};
}
test('four floors exact source mapping and revision regeneration',()=>{
 const f=fixture(),before=JSON.stringify(f),r=map(f.audit,f.props,'synthetic zero motion');
 assert.equal(r.nodes.length,10);assert.equal(r.members.length,12);assert.equal(r.members[11].objectId,'B4');assert.equal(r.nodes[8].position[2],12);
 assert.deepEqual(r.nodes[0].restraints,Array(6).fill(true));assert.deepEqual(r.nodes[8].prescribed,Array(6).fill(0));assert.equal(JSON.stringify(f),before);
 r.nodes[0].position[0]=9;assert.equal(f.audit.nodes[0].position[0],0);
 const g=fixture(3.2,2);assert.equal(map(g.audit,g.props,'explicit').nodes[8].position[2],12.8);
});
test('missing, extra, duplicate, unsupported and unsourced mapping fail closed',()=>{
 const bad=[f=>f.props.pop(),f=>f.props.push({...f.props[0]}),f=>{f.props[1]={...f.props[0]}},f=>{f.props[0].objectId='wrong'},f=>{f.props[0].source=''},f=>{f.props[0].from='N01'},f=>f.audit.issues.push({code:'missing-beam'}),f=>{f.audit.nodes[0].supportSource=''},f=>{f.audit.nodes[0].restraints[0]=null},f=>{f.audit.members[0].from='unknown'},f=>{f.audit.members[1].objectId=f.audit.members[0].objectId}];
 for(const mutate of bad){const f=fixture();mutate(f);assert.throws(()=>map(f.audit,f.props,'explicit'));}
 const f=fixture();assert.throws(()=>map(f.audit,f.props,''),/zero prescribed/);
});
