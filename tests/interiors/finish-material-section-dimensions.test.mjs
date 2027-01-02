import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFinishWallMaterialSections,buildFinishRevealMaterialSections} from '../../dist/core/interiors/finish-material-schedule.js';

function fixture(revision,span,depth,thicknesses){
  const bind={projectId:'synthetic-section-'+span,projectRevision:revision,projectSHA256:'synthetic-project-'+revision,optionsSHA256:'synthetic-options-'+revision,sourceBindingsSHA256:'synthetic-source-'+revision};
  const identity={levelId:'L1',spaceId:'R1',wallId:'W1'};
  const row={...identity,side:'left',edge:0,scheduleRowIndex:1,role:'wall',sourceObjectIds:['W1'],drawingFiles:['wall.dxf'],specificationStatus:'confirmed',specificationSource:'synthetic reviewed assembly',layers:thicknesses.map((thicknessMm,i)=>({materialId:'M'+i,description:'Synthetic layer',source:'synthetic',thicknessMm}))};
  const reveal={...row,scheduleRowIndex:2,role:'reveal',sourceObjectIds:['W1','O1'],drawingFiles:['reveal.dxf'],layers:[{materialId:'R',description:'Synthetic reveal',source:'synthetic',thicknessMm:3}]};
  const material={schema:'reviewed-finish-material-schedule/v1',...bind,rows:[row,reveal]};
  const delivery={schedule:bind,wallElevations:{schema:'reviewed-finish-wall-elevations/v1',...bind,faces:[{...identity,side:'left',edge:0,name:'wall.dxf',originWorldM:[10,20,3],axisWorldXY:[1,0],rows:[{index:1,role:'wall'}],patches:[{role:'wall',scheduleRowIndex:1,localVerticesM:[[0,0],[4,0],[4,4],[0,4]],areaM2:16,firstEntityOrdinal:1}]}]},revealDevelopments:{...bind,patches:[{...identity,scheduleRowIndex:2,openingId:'O1',openingEdge:'start',name:'reveal.dxf',localVerticesM:[[0,0],[depth,0],[depth,2],[0,2]],areaM2:depth*2}]}};
  const requests=[{id:'cut',source:'synthetic reviewed cut',scheduleRowIndex:1,sM:1,zFromM:.2,zToM:.2+span}];
  return {delivery,material,requests};
}
// Read actual DXF group codes independently of the production writer.
function entities(content){
  const lines=content.trimEnd().split(/\r?\n/),out=[];let inside=false,e=null;
  for(let i=0;i+1<lines.length;i+=2){const code=Number(lines[i].trim()),value=lines[i+1];
    if(code===2&&value==='ENTITIES'){inside=true;continue;}
    if(!inside)continue;
    if(code===0){if(e)out.push(e);e=null;if(value==='ENDSEC')break;e={type:value};}
    else if(e)e[code]=value;
  }return out;
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
function check(result,expected){
  assert.equal(result.index.sections.length,1);assert.equal(result.index.blocked.length,0);
  assert.equal(result.index.readyForConstruction,false);
  const section=result.index.sections[0],e=entities(result.files.find(f=>f.name===section.name).content);
  assert.equal(section.dimensions.length,expected.length);
  for(const [i,d] of section.dimensions.entries()){
    near(d.lengthMm,expected[i]);
    const [a,b,m,label]=e.slice(d.firstEntityOrdinal-1,d.firstEntityOrdinal+3);
    assert.deepEqual([a.type,b.type,m.type,label.type],['LINE','LINE','LINE','TEXT']);
    assert.equal(m[8],'TA_SYSTEM');near(Math.hypot(Number(m[11])-Number(m[10]),Number(m[21])-Number(m[20])),expected[i]);
    near(Number(a[10]),d.localEndpointsMm[0][0]);near(Number(a[20]),d.localEndpointsMm[0][1]);
    near(Number(b[10]),d.localEndpointsMm[1][0]);near(Number(b[20]),d.localEndpointsMm[1][1]);assert.equal(label[1],d.label);
  }
}
for(const [span,depth,t] of [[1.2,.13,[2.5,12,8]],[.35,.21,[.75,5.25,18,2]]]){
  test('measured wall and reveal dimensions, revision and missing-condition isolation '+span,()=>{
    const a=fixture(1,span,depth,t),b=fixture(2,span,depth,[...t.slice(0,-1),t.at(-1)+2]);
    const wall=x=>buildFinishWallMaterialSections(x.delivery,x.material,x.requests),reveal=x=>buildFinishRevealMaterialSections(x.delivery,x.material);
    const total=t.reduce((n,v)=>n+v,0);
    check(wall(a),[span*1000,...t,total]);check(wall(b),[span*1000,...t.slice(0,-1),t.at(-1)+2,total+2]);
    check(reveal(a),[depth*1000,3,3]);check(reveal(b),[depth*1000,3,3]);
    assert.equal(reveal(a).files[0].content,reveal(b).files[0].content);
    assert.throws(()=>buildFinishWallMaterialSections(b.delivery,a.material,b.requests),/revision mismatch/);
    assert.throws(()=>buildFinishRevealMaterialSections(b.delivery,a.material),/revision mismatch/);
    b.material.rows[0].layers[0].thicknessMm=null;
    assert.equal(wall(b).index.blocked[0].reason,'missing-layer-thickness');assert.equal(wall(b).files.length,1);
    check(reveal(b),[depth*1000,3,3]);
    b.material.rows[1].specificationStatus='proposed';assert.equal(reveal(b).index.blocked[0].reason,'material-not-confirmed');
  });
}

// Independent wall bands alongside an opening; exact shared edges, not inferred bridges.
for(const [tag,bands,s,z0,z1,axis,origin,ts] of [
  ['office',[[0,1.2],[1.2,2.1],[2.1,3.6]],.75,.3,3.2,[1,0],[10,20,3],[2,10]],
  ['warehouse',[[.1,1.5],[1.5,4.8]],1.25,.5,4.3,[0,-1],[-6,14,9],[4,18,3]]
]){
  test('contiguous measured wall section '+tag,()=>{
    const make=(revision,end,gap=0,overlap=0)=>{
      const x=fixture(revision,1,.2,ts),f=x.delivery.wallElevations.faces[0];
      f.originWorldM=origin;f.axisWorldXY=axis;
      f.patches=bands.map(([lo,hi],i)=>{
        const bottom=lo+(i===1?gap-overlap:0),width=2+i*.5;
        return {role:'wall',scheduleRowIndex:1,firstEntityOrdinal:1+i*4,localVerticesM:[[0,bottom],[width,bottom],[width,hi],[0,hi]],areaM2:width*(hi-bottom)};
      }).reverse();
      x.requests[0]={...x.requests[0],sM:s,zFromM:z0,zToM:end};return x;
    };
    const wall=x=>buildFinishWallMaterialSections(x.delivery,x.material,x.requests),reveal=x=>buildFinishRevealMaterialSections(x.delivery,x.material);
    const a=make(1,z1),b=make(2,z1-.15),sum=ts.reduce((n,v)=>n+v,0);
    for(const [x,end] of [[a,z1],[b,z1-.15]]){
      const result=wall(x),section=result.index.sections[0];check(result,[(end-z0)*1000,...ts,sum]);
      assert.equal(section.patchFirstEntityOrdinal,null);assert.equal(section.substratePatchAreaM2,null);
      assert.deepEqual(section.patchCoverage.map(p=>p.firstEntityOrdinal),bands.map((_,i)=>1+i*4));
      assert.deepEqual(section.patchCoverage.map(p=>p.zRangeM),bands.map(([lo,hi])=>[Math.max(lo,z0),Math.min(hi,end)]));
      assert.deepEqual(section.worldEndpointsM,[z0,end].map(z=>[origin[0]+s*axis[0],origin[1]+s*axis[1],origin[2]+z]));
    }
    assert.equal(reveal(a).files[0].content,reveal(b).files[0].content);
    assert.throws(()=>buildFinishWallMaterialSections(b.delivery,a.material,b.requests),/revision mismatch/);
    for(const gap of [.04,1e-8]){const bad=wall(make(2,z1,gap));assert.equal(bad.index.sections.length,0);assert.equal(bad.index.blocked[0].reason,'cut-not-covered-by-contiguous-measured-rectangular-patches');assert.equal(bad.files.length,1);}
    assert.throws(()=>wall(make(2,z1,0,.02)),/Ambiguous wall section patch overlap/);
    const noRef=make(2,z1);delete noRef.delivery.wallElevations.faces[0].patches[0].firstEntityOrdinal;assert.throws(()=>wall(noRef),/Missing measured wall patch entity ordinal/);
    b.material.rows[0].layers[0].thicknessMm=null;assert.equal(wall(b).index.blocked[0].reason,'missing-layer-thickness');assert.equal(reveal(b).index.sections.length,1);
  });
}
