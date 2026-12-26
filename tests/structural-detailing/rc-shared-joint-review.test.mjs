import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {drawJointReference,inspectSharedJoints,indexSharedJointPackage,jointEndActionRows,verifyJointActionBinding,jointBarStrainRows,jointBarStressRows,reviewExplicitStraightAnchorage,reviewExplicitStraightLap,buildExplicitConnectionReceipt,replayExplicitConnectionReceipt} from '../../dist/core/structural-detailing/rc-shared-joint-review.js';
import {createRcLongitudinalBarSolids} from '../../dist/core/structural-detailing/rc-longitudinal-bar-solids.js';
import {hashJSON} from '../../dist/core/production-data.js';

const source='Public analytic test, explicit 20 mm nominal bar and rectangular section';
const node=(id,position)=>({id,position});
const member=(id,from,to)=>({id,objectId:'host-'+id,from,to});
const axial=()=>({
  units:{length:'m'},nodes:[node('J',[0,0,3]),node('B',[0,0,0]),node('T',[0,0,6])],
  members:[member('lower','B','J'),member('upper','J','T')]
});
function cage(frame,index,xMm,options={}){
  const m=frame.members[index];
  const point=id=>frame.nodes.find(n=>n.id===id).position.map(x=>1000*x);
  return createRcLongitudinalBarSolids({
    hostId:m.objectId,originMm:point(m.from),endMm:point(m.to),sectionX:[1,0,0],
    widthMm:350,heightMm:400,sideCoverMm:25,startCoverMm:20,endCoverMm:30,minimumGapMm:10,
    densityKgM3:7850,sides:16,geometrySource:source,densitySource:source,clearanceSource:source,
    bars:[{id:'bar'+index,xMm,yMm:0,diameterMm:20}],...options
  });
}
function inspect(frame,a,b){
  return inspectSharedJoints(frame,new Map([[frame.members[0].id,a],[frame.members[1].id,b]]))[0];
}

test('opposing straight runs retain flat-end gaps, offset, section changes and missing bars',()=>{
  const frame=axial();
  const lower=cage(frame,0,52),upper=cage(frame,1,52);
  const j=inspect(frame,lower,upper),pair=j.pairs[0];
  assert.equal(j.nodeId,'J');assert.equal(j.openEnds,2);
  assert.equal(pair.status,'aligned-unverified');
  assert.equal(pair.alignedBars,1);
  assert.equal(pair.minGapMm,50);
  assert.equal(pair.aligned[0].axialMm,50);
  // Disks of radius 10 mm and axes 60 mm apart leave a 40 mm lateral gap.
  const shifted=inspect(frame,lower,cage(frame,1,-8)).pairs[0];
  assert.equal(shifted.status,'offset-or-unmatched');
  assert.equal(shifted.closest.lateralMm,60);
  assert.equal(shifted.minGapMm,Number(Math.sqrt(40**2+50**2).toFixed(6)));
  const other=cage(frame,1,0,{bars:[{id:'B1',xMm:52,yMm:0,diameterMm:16}]});
  assert.equal(inspect(frame,lower,other).pairs[0].status,'diameter-change');
  const missing=inspectSharedJoints(frame,new Map([['lower',lower]]))[0];
  assert.deepEqual(missing.missing,['upper']);assert.equal(missing.pairs[0].minGapMm,null);
  assert.equal(missing.pairs[0].clashCandidates,null);
  const empty=inspectSharedJoints(frame,new Map())[0];
  assert.equal(empty.drawing,null);assert.equal(empty.pairs[0].status,'missing-geometry');
});

test('angle, translation and reversed endpoint identity do not create an implicit connection',()=>{
  const frame=axial();
  frame.nodes=[node('J',[210,-2,51]),node('B',[208.2,-4.4,51]),node('T',[211.8,.4,51])];
  frame.members[1]=member('upper','T','J');
  const ends=frame.members.map((_,i)=>cage(frame,i,52,{sectionX:[0,0,1]}));
  const j=inspect(frame,...ends),p=j.pairs[0];
  assert.equal(p.status,'aligned-unverified');
  assert.equal(p.minGapMm,60);
  assert.equal(p.closest.lateralMm,0);
  assert.deepEqual(j.ends.map(e=>e.end),['to','to']);
  // Coincident positions with different reviewed IDs have no shared node.
  frame.nodes.push(node('other',[210,-2,51]));
  frame.members[1].to='other';
  assert.deepEqual(inspectSharedJoints(frame,new Map([['lower',ends[0]],['upper',ends[1]]])),[]);
});

test('orthogonal bar envelope uses finite segments, exact 3D witnesses and actual scales in XY, XZ, YZ',async()=>{
  const frame={units:{length:'m'},nodes:[node('J',[0,0,3]),node('X',[3,0,3]),node('Y',[0,4,3])],
    members:[member('beamX','J','X'),member('beamY','J','Y')]};
  const beamX=cage(frame,0,80,{sectionX:[0,1,0]});
  const beamY=cage(frame,1,100);
  const j=inspect(frame,beamX,beamY),p=j.pairs[0];
  assert.equal(p.method,'finite-capsule-bound');
  assert.equal(p.minGapMm,-20);
  assert.equal(p.clashCandidates,1);
  assert.deepEqual(p.closest.aMm,[100,80,3000]);
  assert.deepEqual(p.closest.bMm,p.closest.aMm);
  const outside=inspect(frame,beamX,cage(frame,1,100,{startCoverMm:125})).pairs[0];
  assert.equal(outside.minGapMm,25);
  assert.equal(outside.clashCandidates,0);
  const displaced=cage(frame,1,0,{bars:[{id:'B',xMm:100,yMm:55,diameterMm:20}]});
  assert.equal(inspect(frame,beamX,displaced).pairs[0].minGapMm,35);
  const digest=await hashJSON(j),dxf=drawJointReference(j,digest);
  assert.match(dxf,/\$INSUNITS\n70\n4\n/);
  for(const mark of ['JOINT J','BINDING SHA256 '+digest,'XY / mm','XZ / mm','YZ / mm','ANCHORAGE AND SPLICES UNVERIFIED'])
    assert.ok(dxf.includes(mark),mark);
  assert.ok(dxf.includes('LINE\n8\nTA_GEOMETRY\n10\n20\n20\n80\n30\n0\n11\n250\n21\n80\n'));
  assert.equal((dxf.match(/CIRCLE\n8\nTA_GEOMETRY/g)??[]).length,2);
  assert.equal((dxf.match(/CIRCLE\n8\nTA_NOTE/g)??[]).length,3);
});

test('shared joint refuses changed member, stale world bar position or bad coordinates',()=>{
  const frame=axial(),a=cage(frame,0,0),b=cage(frame,1,0);
  for(const edit of [x=>{x.hostId='other';},x=>{x.originMm[2]+=1;},
    x=>{x.solids[0].startMm[0]+=1;},x=>{x.solids[0].endMm[2]=NaN;}]) {
    const next=structuredClone(b);edit(next);
    assert.throws(()=>inspect(frame,a,next),/joint|Joint/);
  }
  assert.throws(()=>inspectSharedJoints(frame,new Map([['absent',a]])),/Unknown joint/);
  frame.nodes.push(node('J',[0,0,3]));
  assert.throws(()=>inspect(frame,a,b),/重复/);
});

function coverageFixture(stories){
  const frame={members:Array.from({length:stories*3},(_,i)=>({id:'M'+i,objectId:'O'+i}))};
  const coverage=frame.members.map((m,i)=>({memberId:m.id,objectId:m.objectId,
    status:i%3===2?'missing-explicit-cage-assignment':'nominal-cage-reference',
    fileNames:i%3===2?[]:['geometry.json','schedule.csv','calculation.json','section.dxf','elevation.dxf'].map(n=>'members/'+m.id+'/'+n)}));
  const files=coverage.flatMap(c=>c.fileNames.map(name=>({name,content:'synthetic identity fixture '+name})));
  files.push({name:'coverage.json',content:'synthetic non-member file'});
  const pkg={report:{coverage},files,manifest:{files:files.map(f=>({name:f.name,sha256:'digest-'+f.name}))}};
  return {frame,pkg};
}
function exerciseCoverage(index,check,reject){
  let accepted=0,rejected=0;
  for(const stories of [2,5]){
    const {frame,pkg}=coverageFixture(stories);
    const found=index(frame,pkg);
    check(found.length===stories*2,'nominal cage count');
    check(found.every(row=>row.file.name==='members/'+row.memberId+'/geometry.json'&&row.sha256==='digest-'+row.file.name),'exact geometry binding');
    check(!found.some(row=>Number(row.memberId.slice(1))%3===2),'explicit missing cages excluded');
    accepted++;
    // Replay can deliberately cover a subset of the full frame. Omitted non-cage hosts remain unknown.
    const partial=JSON.parse(JSON.stringify(pkg));partial.report.coverage.splice(2,1);
    check(index(frame,partial).length===found.length,'non-replayed host does not invent geometry');
    accepted++;
    const edits=[
      x=>x.files.push({...x.files[0]}),
      x=>x.manifest.files.push({...x.manifest.files[0]}),
      x=>x.files.pop(),
      x=>{x.manifest.files[0].name='unknown';},
      x=>{x.report.coverage[0].fileNames=[];},
      x=>{x.report.coverage[0].fileNames.push(x.report.coverage[1].fileNames[0]);},
      x=>{x.report.coverage[1].fileNames[0]=x.report.coverage[0].fileNames[0];},
      x=>{x.report.coverage[2].fileNames=[x.files[0].name];},
      x=>{x.report.coverage[0].objectId='unknown';},
      x=>{x.report.coverage[0].memberId='unknown';},
      x=>{x.report.coverage.push({...x.report.coverage[0]});},
      x=>{x.report.coverage[0].fileNames.push('unknown');},
      x=>{x.report.coverage[0].fileNames.push(x.report.coverage[0].fileNames[0]);},
      x=>{x.report.coverage.shift();},
      x=>{const n=x.report.coverage[0].fileNames.pop();x.files=x.files.filter(f=>f.name!==n);x.manifest.files=x.manifest.files.filter(f=>f.name!==n);},
      x=>{const a=x.report.coverage[0].fileNames,b=x.report.coverage[1].fileNames;[a[1],b[1]]=[b[1],a[1]];},
      x=>{const name='members/orphan/geometry.json';x.files.push({name,content:'orphan'});x.manifest.files.push({name,sha256:'digest-'+name});}
    ];
    for(const edit of edits){
      const copy=JSON.parse(JSON.stringify(pkg));edit(copy);
      reject(()=>index(frame,copy));rejected++;
    }
  }
  return {accepted,rejected};
}

test('joint package mapping rejects ambiguous, duplicate, missing or reassigned file identities',()=>{
  const result=exerciseCoverage(indexSharedJointPackage,(ok,label)=>assert.ok(ok,label),
    call=>assert.throws(call,RangeError));
  assert.deepEqual(result,{accepted:4,rejected:34});
});

function exerciseEndActions(run,check,reject){
  let valid=0,negative=0,changed=0,records=0;
  const digest='a'.repeat(64),other='b'.repeat(64);
  for(const levels of [2,5]){
    const frame={nodes:Array.from({length:levels+1},(_,i)=>node('N'+i,[0,0,3*i])),
      members:Array.from({length:levels},(_,i)=>member('M'+i,'N'+i,'N'+(i+1)))};
    const joints=frame.nodes.slice(1,-1).map((n,i)=>({nodeId:n.id,ends:[
      {memberId:'M'+i,objectId:'host-M'+i,end:'to',bars:[{}]},
      {memberId:'M'+(i+1),objectId:'host-M'+(i+1),end:'from',bars:[{}]}]}));
    const calculations=new Map(frame.members.map((m,i)=>[m.id,{binding:{memberId:m.id,objectId:m.objectId,actionSHA256:digest},bindingSHA256:digest,
      actions:['G','Q'].flatMap((caseId,k)=>['end-i','end-j'].map((station,j)=>({caseId,station,xM:j*3,caseModelSHA256:k?other:digest,
        frameActionsSI:{N:-100*(i+1)*(k+1),Vy:10*(j? -1:1),Vz:-20,T:30,My:40+j,Mz:-50-j},sectionalCheck:{converged:k===0}})))}]));
    const clone=m=>new Map(JSON.parse(JSON.stringify([...m])));
    const actual=run(frame,joints,calculations);
    check(actual.length===4*(levels-1),'complete joint case coverage');
    for(const a of actual){
      const i=Number(a.memberId.slice(1)),k=a.caseId==='Q'?1:0,j=a.end==='to'?1:0;
      check(a.frameActionsSI.N===-100*(i+1)*(k+1)&&a.frameActionsSI.Vy===(j?-10:10)&&a.frameActionsSI.Mz===-50-j,'independent signed endpoint reference');
      check(a.equilibriumWitness===(k===0),'unconverged preserved');
    }
    records+=actual.length;valid++;
    const revised=clone(calculations);revised.get('M0').actions[1].frameActionsSI.N=-987;
    const after=run(frame,joints,revised);
    check(after.filter((a,i)=>JSON.stringify(a)!==JSON.stringify(actual[i])).length===1&&after[0].frameActionsSI.N===-987,'isolated changed end action');
    changed++;
    const missing=clone(calculations);missing.delete('M0');
    const partial=run(frame,joints,missing);
    check(partial[0].status==='missing-calculation'&&partial[0].caseId===null&&!partial[0].frameActionsSI,'missing is not zero');
    valid++;
    for(const edit of [
      c=>{c.get('M0').binding.objectId='other';},
      c=>{c.get('M0').actions.pop();},
      c=>{c.get('M0').actions.push(c.get('M0').actions[0]);},
      c=>{c.get('M0').actions[0].frameActionsSI.N=NaN;},
      c=>{c.get('M0').actions[0].xM=1;},
      c=>{c.get('M0').actions[0].caseModelSHA256=other;},
      c=>{c.get('M0').actions[0].sectionalCheck.converged='yes';},
      c=>{c.get('M0').actions.splice(2,2);}
    ]){
      const invalid=clone(calculations);edit(invalid);reject(()=>run(frame,joints,invalid));negative++;
    }
  }
  return {valid,negative,changed,records};
}
test('joint end action ledger retains simultaneous signed forces, missing coverage and changed stations',()=>{
  assert.deepEqual(exerciseEndActions(jointEndActionRows,(ok,label)=>assert.ok(ok,label),call=>assert.throws(call,RangeError)),
    {valid:4,negative:16,changed:2,records:20});
});

test('reviewed signed action content is bound to the hoop digest, not only its syntax',async()=>{
  for(const levels of [2,5]){
    const actionContext={replaySHA256:'a'.repeat(64),sectionAxes:{x:'+y',y:'+z'}};
    for(let i=0;i<levels;i++){
      const memberId='M'+i,objectId='host-'+memberId;
      const actions=['G','Q'].flatMap((caseId,k)=>['end-i','end-j'].map((station,j)=>({caseId,station,xM:j*3,
        frameActionsSI:{N:-100*(i+1)*(k+1),Vy:j?-10:10,Vz:20,T:30,My:40,Mz:-50}})));
      const payload={...actionContext,memberId,actions};
      const actionSHA256=await hashJSON(payload);
      const independent=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(independent).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+independent(v[k])).join(',')+'}';
      assert.equal(actionSHA256,createHash('sha256').update(independent(payload)).digest('hex'));
      const calc={binding:{memberId,objectId,actionSHA256},actionContext,actions,hoopScreen:{hostId:objectId,sourceActionSHA256:actionSHA256}};
      assert.equal(await verifyJointActionBinding(calc),actionSHA256);
      for(const edit of [c=>{c.actions[0].frameActionsSI.N+=1;},c=>{c.actions.reverse();},
        c=>{c.actionContext.replaySHA256='b'.repeat(64);},c=>{c.actionContext.sectionAxes.x='-y';},
        c=>{delete c.actionContext;},c=>{c.binding.memberId='another';},
        c=>{c.hoopScreen.hostId='other';},c=>{c.hoopScreen.sourceActionSHA256='b'.repeat(64);},
        c=>{c.actionContext.sectionAxes.y='+y';},c=>{c.actions=[];}]){
        const invalid=structuredClone(calc);edit(invalid);
        await assert.rejects(()=>verifyJointActionBinding(invalid),RangeError);
      }
      const changed=structuredClone(calc);changed.actions[0].frameActionsSI.N-=10;
      changed.binding.actionSHA256=await hashJSON({...changed.actionContext,memberId,actions:changed.actions});
      changed.hoopScreen.sourceActionSHA256=changed.binding.actionSHA256;
      assert.notEqual(await verifyJointActionBinding(changed),actionSHA256);
      assert.equal(await verifyJointActionBinding(calc),actionSHA256);
    }
  }
});

/** Independent affine strain projection on translated/rotated synthetic
 * multi-storey bar disks. Does not claim a new global solve. */
function exerciseJointBarStrains(run,check,reject){
  let records=0,negative=0,unknown=0,changed=0;
  for(const levels of [2,5]){
    const local=[[0,0,1],[1,0,0],[0,1,0]],section=levels===2?{x:'+y',y:'+z'}:{x:'-z',y:'+y'};
    const axes=levels===2?{x:[1,0,0],y:[0,1,0],z:[0,0,1]}:{x:[0,-1,0],y:[1,0,0],z:[0,0,1]};
    const joints=[],ledger=[],geometry=new Map(),calculations=new Map();
    const hash='a'.repeat(64);
    for(let i=0;i<levels;i++){
      const memberId='M'+i,objectId='host-'+memberId,nodeId='J'+i,end=i%2?'to':'from';
      const positionMm=[18000,-4000,3000*i],direction=[0,0,end==='from'?1:-1];
      const solids=[{id:'A',xMm:-40,yMm:60,diameterMm:20},{id:'B',xMm:50,yMm:-30,diameterMm:16}];
      const bars=solids.map(b=>({barId:b.id,diameterMm:b.diameterMm,pointMm:levels===2?
        [positionMm[0]+b.xMm,positionMm[1]+b.yMm,positionMm[2]+20*direction[2]]:
        [positionMm[0]+b.yMm,positionMm[1]-b.xMm,positionMm[2]+20*direction[2]]}));
      joints.push({nodeId,positionMm,ends:[{memberId,objectId,end,direction,bars}]});
      geometry.set(memberId,{hostId:objectId,axes,solids});
      const station=end==='from'?'end-i':'end-j';
      const actions=['G','Q'].map((caseId,k)=>({caseId,station,caseModelSHA256:hash,localAxes:local,
        sectionalCheck:{converged:k===0,witness:k===0?{strain:{center:-.0001*(i+1),gradientXPerMm:.000003,gradientYPerMm:-.000004}}:null}}));
      calculations.set(memberId,{actionContext:{sectionAxes:section},actions});
      ledger.push(...actions.map((a,k)=>({nodeId,memberId,objectId,end,status:'signed-end-action-reference',caseId:a.caseId,
        station,caseModelSHA256:hash,bindingSHA256:hash,actionSHA256:hash,equilibriumWitness:k===0})));
    }
    const original=run(joints,ledger,geometry,calculations),valid=original.filter(v=>v.status==='nominal-bar-strain-reference');
    check(valid.length===2*levels,'bar coverage');
    for(const v of valid){
      const i=Number(v.memberId.slice(1)),center=-.0001*(i+1)+(v.barId==='A'?-.00036:.00027),amp=v.barId==='A'?.00005:.00004;
      check(Math.abs(v.centroidStrain-center)<1e-14&&Math.abs(v.minStrain-center+amp)<1e-14&&
        Math.abs(v.maxStrain-center-amp)<1e-14&&v.tensionPossible===(center-amp<0)&&v.compressionPossible===(center+amp>0),'independent disk strain range');
    }
    records+=valid.length;
    const withheld=original.filter(v=>v.status==='section-equilibrium-not-demonstrated');
    check(withheld.length===2*levels&&withheld.every(v=>!Object.hasOwn(v,'minStrain')),'no unconverged numeric demand');
    unknown+=withheld.length;
    const clone=m=>new Map(JSON.parse(JSON.stringify([...m])));
    const revision=clone(calculations);revision.get('M0').actions[0].sectionalCheck.witness.strain.center-=.0002;
    const after=run(joints,ledger,geometry,revision);
    check(after.filter((v,k)=>JSON.stringify(v)!==JSON.stringify(original[k])).length===2&&
      JSON.stringify(run(joints,ledger,geometry,calculations))===JSON.stringify(original),'only changed member case recomputed, original unchanged');
    changed++;
    for(const edit of [
      (j,l,g,c)=>{c.get('M0').actions[0].caseModelSHA256='b'.repeat(64);},
      (j,l,g,c)=>{c.get('M0').actions[0].sectionalCheck.witness=null;},
      (j,l,g,c)=>{c.get('M0').actions[0].sectionalCheck.witness.strain.center=NaN;},
      (j,l,g,c)=>{g.get('M0').axes.x=[0,0,1];},
      (j,l,g,c)=>{g.get('M0').solids[0].xMm+=1;},
      (j,l,g,c)=>{g.get('M0').solids[0].diameterMm+=1;},
      (j,l,g,c)=>{l[0].nodeId='unknown';},
      (j,l,g,c)=>{c.get('M0').actions[0].localAxes[0]=[1,0,0];}
    ]){
      const j=JSON.parse(JSON.stringify(joints)),l=JSON.parse(JSON.stringify(ledger)),g=clone(geometry),c=clone(calculations);
      edit(j,l,g,c);reject(()=>run(j,l,g,c));negative++;
    }
    const absent=JSON.parse(JSON.stringify(ledger));absent[0].status='missing-calculation';absent[0].caseId=null;
    const partial=run(joints,absent,geometry,calculations);
    check(partial[0].status==='missing-calculation'&&!Object.hasOwn(partial[0],'minStrain'),'missing not zero');
  }
  return {records,negative,unknown,changed};
}
test('joint bar strain references bind actual disk geometry to same-case admissible section witnesses',()=>{
  assert.deepEqual(exerciseJointBarStrains(jointBarStrainRows,(ok,label)=>assert.ok(ok,label),call=>assert.throws(call,RangeError)),
    {records:14,negative:16,unknown:14,changed:2});
});

function exerciseJointBarStress(run,check,reject){
  let valid=0,mixed=0,unknown=0,negative=0,changed=0;
  for(const levels of [2,5]){
    const rows=[],calc=new Map(),hash='a'.repeat(64),binding='b'.repeat(64),action='c'.repeat(64);
    for(let i=0;i<levels;i++){
      const memberId='M'+i,objectId='host-'+memberId,fy=360+20*i,E=180000+10000*i,ey=fy/E;
      calc.set(memberId,{binding:{memberId,objectId,sectionSHA256:hash,actionSHA256:action},bindingSHA256:binding,
        section:{concrete:{ultimateStrain:.0035},steel:{yieldMPa:fy,modulusMPa:E,ultimateStrain:.02,source:'Synthetic explicit steel '+i}}});
      const base={nodeId:'J'+i,memberId,objectId,end:'from',caseId:'G',station:'end-i',
        caseModelSHA256:hash,bindingSHA256:binding,actionSHA256:action,diameterMm:16+2*i};
      for(const [j,lo,hi] of [[0,-.5*ey,.25*ey],[1,-2*ey,-1.5*ey],[2,1.5*ey,2*ey],[3,-2*ey,.5*ey],[4,-.03,.001]])
        rows.push({...base,barId:'B'+j,status:'nominal-bar-strain-reference',minStrain:lo,maxStrain:hi,centroidStrain:(lo+hi)/2});
      rows.push({...base,barId:'missing',status:'section-equilibrium-not-demonstrated'});
    }
    const before=JSON.stringify(rows),out=run(rows,calc);
    check(out.length===6*levels,'complete rows');
    for(let i=0;i<levels;i++){
      const fy=360+20*i,area=Math.PI*(16+2*i)**2/4,group=out.slice(i*6,i*6+6);
      const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(b));
      for(const [j,expected] of [[0,-fy/8],[1,-fy],[2,fy]]){
        check(group[j].status==='nominal-bar-stress-reference'&&close(group[j].exactAxialForceN,area*expected),'analytic disk mean force');
        valid++;
      }
      let sum=0,w=0,compression=0,tension=0;const n=32768;
      for(let k=0;k<n;k++){const x=-1+(k+.5)*2/n,weight=Math.sqrt(1-x*x);
        const f=x*1.25-.75,s=Math.max(-fy,Math.min(fy,fy*f));sum+=weight*s;w+=weight;
        compression+=weight*Math.max(0,s);tension+=weight*Math.max(0,-s);}
      const ref=area*sum/w,g=group[3];
      const quadratureClose=(a,b)=>Math.abs(a-b)<=2e-6*fy*area;
      check(g.forceMethod==='piecewise-analytic-disk-integral'&&close(g.minAxialForceBoundN,-fy*area)&&close(g.maxAxialForceBoundN,.5*fy*area)&&
        quadratureClose(g.exactAxialForceN,ref)&&quadratureClose(g.compressionResultantN,area*compression/w)&&
        quadratureClose(g.tensionResultantN,area*tension/w)&&close(g.exactAxialForceN,g.compressionResultantN-g.tensionResultantN),
        'mixed disk analytic integral, split signs and independent quadrature');mixed++;
      check(group[4].status==='physical-bar-strain-limit-exceeded'&&group[5].status==='section-equilibrium-not-demonstrated'&&
        !Object.hasOwn(group[4],'minStressMPa')&&!Object.hasOwn(group[5],'minStressMPa'),'unknowns have no numeric demand');unknown+=2;
    }
    const copy=()=>new Map(JSON.parse(JSON.stringify([...calc])));
    const revision=structuredClone(rows);revision[0].minStrain*=.5;revision[0].centroidStrain=(revision[0].minStrain+revision[0].maxStrain)/2;
    check(run(revision,calc).filter((v,k)=>JSON.stringify(v)!==JSON.stringify(out[k])).length===1&&JSON.stringify(rows)===before,'isolated recompute');changed++;
    for(const edit of [(r,c)=>{delete c.get('M0').section;},(r,c)=>{c.get('M0').section.steel.source='';},
      (r,c)=>{c.get('M0').section.steel.modulusMPa=0;},(r,c)=>{c.get('M0').section.steel.ultimateStrain=.001;},
      (r,c)=>{c.get('M0').binding.objectId='other';},(r,c)=>{r[0].bindingSHA256='wrong';},
      (r,c)=>{r[0].minStrain=1;},(r,c)=>{r[0].diameterMm=NaN;}]){
      const rs=structuredClone(rows),cs=copy();edit(rs,cs);reject(()=>run(rs,cs));negative++;
    }
  }
  return {valid,mixed,unknown,negative,changed};
}
test('joint steel stress references integrate reviewed material across mixed-yield disks',()=>{
  assert.deepEqual(exerciseJointBarStress(jointBarStressRows,(ok,label)=>assert.ok(ok,label),call=>assert.throws(call,RangeError)),
    {valid:21,mixed:7,unknown:14,negative:16,changed:2});
});

async function exerciseExplicitStraightAnchorage(run,hash,check,reject){
  let analytic=0,failed=0,negative=0,changed=0;
  const digest='a'.repeat(64);
  for(const levels of [2,5]){
    const joints=[],barStressReferences=[];
    for(let i=0;i<levels;i++){
      const identity={nodeId:'J'+i,memberId:'M'+i,objectId:'host-'+i,end:i%2?'to':'from',barId:'B'+i,
        caseId:'G',caseModelSHA256:digest,bindingSHA256:digest,actionSHA256:digest};
      const d=16+2*i,L=900+100*i,sign=i%2?-1:1,pointMm=[1200*i,500,3000*i];
      joints.push({nodeId:identity.nodeId,ends:[{memberId:identity.memberId,objectId:identity.objectId,end:identity.end,
        direction:[0,0,sign],bars:[{barId:identity.barId,diameterMm:d,pointMm,farMm:[pointMm[0],pointMm[1],pointMm[2]+sign*L]}]}]});
      barStressReferences.push({...identity,status:'nominal-bar-stress-reference',diameterMm:d,exactAxialForceN:-12345-i});
    }
    const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,sourceRevision:1,
      projectSHA256:digest,combinationResultSHA256:digest,joints,barStressReferences};
    const reviewSHA256=await hash(report),before=JSON.stringify(report),requests=[],results=[];
    for(let i=0;i<levels;i++){
      const ref=barStressReferences[i],d=ref.diameterMm,force=Math.PI*d*2*300;
      const {status,diameterMm,exactAxialForceN,...identity}=ref;
      const request={...identity,reviewSHA256,sourceRevision:1,combinationResultSHA256:digest,conditionsReviewed:true,
        geometrySource:'Synthetic explicit embedded straight segment',demandSource:'Synthetic explicit station force',
        demandSignedN:i%2?force:-force,loadedStationMm:100,direction:i%2?-1:1,
        concreteRangeMm:[0,700],limits:{bondMPa:2,steelMPa:400,minimumLengthMm:200,source:'Synthetic reviewed limits'}};
      if(i%2){request.loadedStationMm=600;}
      const result=await run({report,reviewSHA256,request});
      const row=result.screen.checks[0];
      check(Math.abs(row.requiredLengthMm-300)<1e-9&&Math.abs(row.availableLengthMm-600)<1e-9&&
        Math.abs(row.bondCapacityKN-Math.PI*d*2*600/1000)<1e-9&&result.screen.pass&&
        result.sectionReferenceSignedN===ref.exactAxialForceN&&result.physicalStationDemandSignedN===request.demandSignedN&&
        result.demandTransferInferred===false&&result.anchorageVerified===false&&result.engineeringApproved===false,
        'actual interval and independent force/length calculation');
      analytic++;requests.push(request);results.push(result);
      const short={...request,concreteRangeMm:i%2?[500,700]:[0,200]};
      const bad=await run({report,reviewSHA256,request:short});
      check(!bad.screen.pass&&bad.screen.checks[0].availableLengthMm===100,'short embedment fails screen');failed++;
    }
    for(const edit of [
      x=>{delete x.demandSignedN;},x=>{x.conditionsReviewed=false;},x=>{x.sourceRevision=2;},
      x=>{x.reviewSHA256='b'.repeat(64);},x=>{x.caseModelSHA256='b'.repeat(64);},
      x=>{x.barId='unknown';},x=>{x.geometrySource='';},x=>{x.limits.bondMPa=0;},
      x=>{x.loadedStationMm=10000;},x=>{delete x.concreteRangeMm;},x=>{x.direction=0;}
    ]){
      const req=JSON.parse(JSON.stringify(requests[0]));edit(req);
      await reject(()=>run({report,reviewSHA256,request:req}));negative++;
    }
    const stale=JSON.parse(before);stale.joints[0].ends[0].bars[0].farMm[2]-=50;
    await reject(()=>run({report:stale,reviewSHA256,request:requests[0]}));negative++;
    const revisedHash=await hash(stale);
    const revised=await run({report:stale,reviewSHA256:revisedHash,request:{...requests[0],reviewSHA256:revisedHash,concreteRangeMm:[0,890]}});
    check(revised.geometry.lengthMm===850&&revised.screen.checks[0].availableLengthMm===750&&
      revised.requestSHA256!==results[0].requestSHA256&&JSON.stringify(report)===before,'changed geometry recomputed, original unchanged');
    const other=await run({report,reviewSHA256,request:requests[1]});
    check(JSON.stringify(other)===JSON.stringify(results[1]),'unrelated original request unchanged');changed++;
  }
  return {analytic,failed,negative,changed};
}
test('explicit straight anchorage uses actual bar extent, reviewed physical demand and exact joint report',async()=>{
  assert.deepEqual(await exerciseExplicitStraightAnchorage(reviewExplicitStraightAnchorage,hashJSON,
    (ok,label)=>assert.ok(ok,label),call=>assert.rejects(call,RangeError)),{analytic:7,failed:7,negative:24,changed:2});
});

async function exerciseExplicitStraightLap(run,hash,check,reject){
  let analytic=0,failed=0,negative=0,changed=0;
  const digest='a'.repeat(64),copy=x=>JSON.parse(JSON.stringify(x));
  for(const levels of [2,5]){
    const joints=[],barStressReferences=[],requests=[];
    for(let i=0;i<levels;i++){
      const origin=[1000*i,-200*i,3000*i],axis=i%2?[0.6,0.8,0]:[0,0,1],offset=i%2?[-40,30,0]:[50,0,0];
      const at=(s,o=[0,0,0])=>origin.map((x,k)=>x+s*axis[k]+o[k]);
      const d=16+2*i,identity=(suffix)=>({nodeId:'J'+i,memberId:'M'+i+suffix,objectId:'host-'+i+suffix,
        end:'from',barId:'B'+suffix,caseId:'G',caseModelSHA256:digest,bindingSHA256:digest,actionSHA256:digest});
      const A=identity('A'),B=identity('B'),opposed=i%2===1;
      joints.push({nodeId:A.nodeId,ends:[
        {...A,direction:axis,bars:[{barId:A.barId,diameterMm:d,pointMm:at(0),farMm:at(900)}]},
        {...B,direction:axis.map(x=>opposed?-x:x),bars:[{barId:B.barId,diameterMm:d+2,
          pointMm:at(opposed?1000:200,offset),farMm:at(opposed?200:1000,offset)}]}
      ]});
      barStressReferences.push({...A,status:'nominal-bar-stress-reference',diameterMm:d,exactAxialForceN:-1000},
        {...B,status:'nominal-bar-stress-reference',diameterMm:d+2,exactAxialForceN:1200});
      requests.push({barA:A,barB:B,sourceRevision:1,combinationResultSHA256:digest,conditionsReviewed:true,
        geometrySource:'Synthetic measured parallel segments',concreteSource:'Synthetic confirmed concrete interval',
        demandSource:'Synthetic explicit splice station force',spacingSource:'Synthetic reviewed spacing',
        demandSignedN:-Math.PI*d*2*300,concreteRangeMm:[100,800],
        limitsA:{bondMPa:2,steelMPa:400,minimumLengthMm:200,source:'Synthetic A limits'},
        limitsB:{bondMPa:2,steelMPa:400,minimumLengthMm:200,source:'Synthetic B limits'},
        minimumClearSpacingMm:10,maximumClearSpacingMm:50});
    }
    const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,sourceRevision:1,
      projectSHA256:digest,combinationResultSHA256:digest,joints,barStressReferences};
    const reviewSHA256=await hash(report),before=JSON.stringify(report),results=[];
    const invoke=(request,r=report,h=reviewSHA256)=>run({report:r,reviewSHA256:h,request});
    for(let i=0;i<levels;i++){
      const req=requests[i]={...requests[i],reviewSHA256},d=16+2*i,res=await invoke(req);
      const close=(a,b)=>Math.abs(a-b)<1e-7;
      check(res.screen.pass&&close(res.screen.clearSpacingMm,50-d-1)&&
        res.screen.checks.every(x=>close(x.availableLengthMm,600))&&
        close(res.screen.checks[0].requiredLengthMm,300)&&close(res.screen.checks[1].requiredLengthMm,300*d/(d+2))&&
        close(res.screen.checks[0].bondCapacityKN,Math.PI*d*2*600/1000)&&
        res.screen.regulatoryComplianceChecked===false&&res.continuityVerified===false&&
        res.quantityRelease===false&&res.demandTransferInferred===false&&res.physicalSpliceDemandSignedN===req.demandSignedN,
        'actual projected overlap, spacing, force and distinct non-release flags');
      results.push(res);analytic++;
      const gap=await invoke({...req,concreteRangeMm:[0,100]});
      const short=await invoke({...req,concreteRangeMm:[200,300]});
      const spacing=await invoke({...req,maximumClearSpacingMm:20});
      const steel=await invoke({...req,limitsB:{...req.limitsB,steelMPa:1}});
      check(!gap.screen.pass&&gap.screen.effectiveRangeMm===null&&!short.screen.pass&&
        close(short.screen.checks[0].availableLengthMm,100)&&!spacing.screen.pass&&!spacing.screen.spacingPass&&
        !steel.screen.pass&&!steel.screen.checks[1].steelPass,'gap, short, spacing, steel failures');failed+=4;
    }
    for(const edit of [x=>{delete x.demandSignedN;},x=>{x.conditionsReviewed=false;},x=>{x.sourceRevision=2;},
      x=>{x.reviewSHA256='b'.repeat(64);},x=>{x.barB=x.barA;},x=>{x.barB.caseId='other';},
      x=>{x.barB.caseModelSHA256='b'.repeat(64);},x=>{x.concreteSource='';},x=>{x.spacingSource='';},
      x=>{delete x.concreteRangeMm;},x=>{x.limitsB.bondMPa=0;},x=>{x.minimumClearSpacingMm=60;}])
    {const req=copy(requests[0]);edit(req);await reject(()=>invoke(req));negative++;}
    const stale=copy(report);stale.joints[0].ends[1].bars[0].pointMm[2]+=250;
    await reject(()=>invoke(requests[0],stale));negative++;
    const revisedHash=await hash(stale),revised=await invoke({...requests[0],reviewSHA256:revisedHash},stale,revisedHash);
    check(revised.screen.checks[0].availableLengthMm===350&&revised.requestSHA256!==results[0].requestSHA256&&
      JSON.stringify(report)===before&&JSON.stringify(await invoke(requests[1]))===JSON.stringify(results[1]),'isolated changed overlap');changed++;
    const crooked=copy(report);crooked.joints[0].ends[1].bars[0].farMm[0]+=1;
    const ch=await hash(crooked);await reject(()=>invoke({...requests[0],reviewSHA256:ch},crooked,ch));negative++;
    const clash=copy(report);clash.joints[0].ends[1].bars[0].pointMm[0]-=45;clash.joints[0].ends[1].bars[0].farMm[0]-=45;
    const cl=await hash(clash);await reject(()=>invoke({...requests[0],reviewSHA256:cl},clash,cl));negative++;
  }
  return {analytic,failed,negative,changed};
}
test('explicit straight lap screens measured overlap and spacing without inferring transfer or extending bars',async()=>{
  assert.deepEqual(await exerciseExplicitStraightLap(reviewExplicitStraightLap,hashJSON,
    (ok,label)=>assert.ok(ok,label),call=>assert.rejects(call,RangeError)),{analytic:7,failed:28,negative:30,changed:2});
});

async function exerciseConnectionReceipt(build,replay,hash,check,reject){
  let models=0,rows=0,negative=0,changes=0;
  const digest='a'.repeat(64),copy=x=>JSON.parse(JSON.stringify(x));
  for(const levels of [2,5]){
    const joints=[],barStressReferences=[],requests=[];
    for(let i=0;i<levels;i++){
      const A={nodeId:'J'+i,memberId:'M'+i+'A',objectId:'host-'+i+'A',end:'from',barId:'A',
        caseId:'G',caseModelSHA256:digest,bindingSHA256:digest,actionSHA256:digest};
      const B={...A,memberId:'M'+i+'B',objectId:'host-'+i+'B',barId:'B'};
      const z=3000*i,d=16+2*i;
      joints.push({nodeId:A.nodeId,ends:[
        {...A,direction:[0,0,1],bars:[{barId:'A',diameterMm:d,pointMm:[0,0,z],farMm:[0,0,z+900]}]},
        {...B,direction:[0,0,-1],bars:[{barId:'B',diameterMm:d,pointMm:[50,0,z+1000],farMm:[50,0,z+200]}]}
      ]});
      barStressReferences.push(...[A,B].map(x=>({...x,status:'nominal-bar-stress-reference',diameterMm:d,exactAxialForceN:-2000})));
      const limits={bondMPa:2,steelMPa:400,minimumLengthMm:200,source:'Synthetic reviewed limits'};
      const common={sourceRevision:1,combinationResultSHA256:digest,conditionsReviewed:true,
        geometrySource:'Synthetic measured geometry',demandSource:'Synthetic physical demand',
        demandSignedN:-Math.PI*d*2*300,concreteRangeMm:[0,800]};
      requests.push({id:'anchor-'+i,mode:'anchorage',request:{...common,...A,limits,loadedStationMm:100,direction:1}},
        {id:'lap-'+i,mode:'lap',request:{...common,barA:A,barB:B,limitsA:limits,limitsB:limits,
          concreteSource:'Synthetic concrete',spacingSource:'Synthetic spacing',minimumClearSpacingMm:10,maximumClearSpacingMm:50,
          concreteRangeMm:[200,300]}},
        {id:'missing-'+i,mode:'anchorage',request:{...common,...B,loadedStationMm:100,direction:1}});
    }
    const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,sourceRevision:1,
      projectSHA256:digest,combinationResultSHA256:digest,joints,barStressReferences};
    const reviewSHA256=await hash(report);
    for(const item of requests)item.request.reviewSHA256=reviewSHA256;
    const before=JSON.stringify({report,requests});
    const input={report,reviewSHA256,requests};
    const out=await build(input),r=out.receipt;
    check(r.counts.requested===3*levels&&r.counts.screenPass===levels&&r.counts.screenFail===levels&&
      r.counts.blocked===levels&&r.coverage==='explicit-requests-only'&&r.quantityRelease===false,'mixed ledger counts');
    for(let i=0;i<levels;i++){
      const [a,b,c]=r.entries.slice(3*i,3*i+3);
      check(a.status==='screen-pass'&&Math.abs(a.result.screen.checks[0].availableLengthMm-700)<1e-8&&
        b.status==='screen-fail'&&b.result.screen.checks[0].availableLengthMm===100&&
        c.status==='blocked'&&c.result===null&&!!c.reason,'analytic length and blocked isolation');rows+=3;
    }
    const verify=(receipt=r,receiptSHA256=out.receiptSHA256)=>replay({report,reviewSHA256,receipt,receiptSHA256});
    check((await verify()).receiptSHA256===out.receiptSHA256,'exact replay');
    const changed=copy(requests);changed[0].request.concreteRangeMm=[0,200];
    const next=await build({...input,requests:changed});
    check(next.receipt.entries[0].status==='screen-fail'&&next.receiptSHA256!==out.receiptSHA256&&
      JSON.stringify(next.receipt.entries.slice(1))===JSON.stringify(r.entries.slice(1))&&
      JSON.stringify({report,requests})===before,'isolated edit');changes++;
    const edited=copy(r);edited.entries[1].result.screen.pass=true;
    await reject(()=>verify(edited,out.receiptSHA256));negative++;
    const rehashed=await hash(edited);await reject(()=>verify(edited,rehashed));negative++;
    for(const mutate of [q=>{q[0].request.sourceRevision=2;},q=>{q[0].request.reviewSHA256='b'.repeat(64);},
      q=>{q[0].request.combinationResultSHA256='b'.repeat(64);},q=>{q[1].id=q[0].id;},q=>{q[0].mode='unknown';}]){
      const bad=copy(requests);mutate(bad);await reject(()=>build({...input,requests:bad}));negative++;
    }
    const newReport=copy(report);newReport.sourceRevision=2;
    const newHash=await hash(newReport);
    await reject(()=>replay({report:newReport,reviewSHA256:newHash,...out}));negative++;
    models++;
  }
  return {models,rows,negative,changes};
}
test('explicit connection receipt replays mixed outcomes and rejects stale or rewritten results',async()=>{
  assert.deepEqual(await exerciseConnectionReceipt(buildExplicitConnectionReceipt,replayExplicitConnectionReceipt,hashJSON,
    (ok,label)=>assert.ok(ok,label),call=>assert.rejects(call,RangeError)),{models:2,rows:21,negative:16,changes:2});
});

async function fixture(groups){
 const digest='a'.repeat(64),joints=[],barStressReferences=[],requests=[];
 for(let i=0;i<groups;i++){
 const A={nodeId:'J'+i,memberId:'M'+i+'A',objectId:'host-'+i+'A',end:'from',barId:'A',caseId:'G',caseModelSHA256:digest,bindingSHA256:digest,actionSHA256:digest};
 const B={...A,memberId:'M'+i+'B',objectId:'host-'+i+'B',barId:'B'},z=3000*i,d=16+2*i;
 joints.push({nodeId:A.nodeId,ends:[{...A,direction:[0,0,1],bars:[{barId:'A',diameterMm:d,pointMm:[0,0,z],farMm:[0,0,z+900]}]},{...B,direction:[0,0,-1],bars:[{barId:'B',diameterMm:d,pointMm:[50,0,z+1000],farMm:[50,0,z+200]}]}]});
 barStressReferences.push(...[A,B].map(x=>({...x,status:'nominal-bar-stress-reference',diameterMm:d,exactAxialForceN:-2000})));
 const limits={bondMPa:2,steelMPa:400,minimumLengthMm:200,source:'Synthetic reviewed limits'},common={sourceRevision:1,combinationResultSHA256:digest,conditionsReviewed:true,geometrySource:'Synthetic geometry',demandSource:'Synthetic demand',demandSignedN:-Math.PI*d*2*300,concreteRangeMm:[0,800]};
 requests.push({id:'anchor-'+i,mode:'anchorage',request:{...common,...A,limits,loadedStationMm:100,direction:1}}, {id:'lap-'+i,mode:'lap',request:{...common,barA:A,barB:B,limitsA:limits,limitsB:limits,concreteSource:'Synthetic concrete',spacingSource:'Synthetic spacing',minimumClearSpacingMm:10,maximumClearSpacingMm:50,concreteRangeMm:[0,800]}});
 }
 const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,sourceRevision:1,projectSHA256:digest,combinationResultSHA256:digest,joints,barStressReferences};
 const reviewSHA256=await hashJSON(report);for(const item of requests)item.request.reviewSHA256=reviewSHA256;
 return {report,reviewSHA256,requests};
}
for(const groups of [2,5]){
 test('anchorage report input snapshot '+groups,async()=>{
 const f=await fixture(groups),r=f.requests[0].request;
 const original=await reviewExplicitStraightAnchorage({...f,request:r});assert.equal(original.screen.pass,true);
 const pending=reviewExplicitStraightAnchorage({...f,request:r});f.report.joints[0].ends[0].bars[0].farMm[2]=200;
 const actual=await pending;console.log(JSON.stringify({groups,original:original.screen.checks[0].availableLengthMm,actual:actual.screen.checks[0].availableLengthMm,oldHash:actual.reviewSHA256===f.reviewSHA256,changedReport:await hashJSON(f.report)!==f.reviewSHA256}));
 assert.deepEqual(actual,original);
 });
 test('lap report input snapshot '+groups,async()=>{
 const f=await fixture(groups),r=f.requests[1].request;
 const original=await reviewExplicitStraightLap({...f,request:r});assert.equal(original.screen.pass,true);
 const pending=reviewExplicitStraightLap({...f,request:r});f.report.joints[0].ends[1].bars[0].farMm[2]=700;
 const actual=await pending;console.log(JSON.stringify({groups,original:original.screen.checks[0].availableLengthMm,actual:actual.screen.checks[0].availableLengthMm,oldHash:actual.reviewSHA256===f.reviewSHA256}));
 assert.deepEqual(actual,original);
 });
 test('batch request input snapshot '+groups,async()=>{
 const f=await fixture(groups);f.requests[0].request.concreteRangeMm=[0,200];
 const original=await buildExplicitConnectionReceipt(f);assert.equal(original.receipt.entries[0].status,'screen-fail');
 const pending=buildExplicitConnectionReceipt(f);f.requests[0].request.concreteRangeMm=[0,800];
 const actual=await pending;console.log(JSON.stringify({groups,original:original.receipt.entries[0].status,actual:actual.receipt.entries[0].status}));
 assert.deepEqual(actual,original);
 });
}
for(const groups of [2,5]){
 test('replay receipt input snapshot '+groups,async()=>{
 const f=await fixture(groups),original=await buildExplicitConnectionReceipt(f),receipt=structuredClone(original.receipt);
 const pending=replayExplicitConnectionReceipt({...f,receipt,receiptSHA256:original.receiptSHA256});receipt.requests[0].request.concreteRangeMm=[0,200];
 assert.deepEqual(await pending,original);
 });
 test('anchorage request input snapshot '+groups,async()=>{
 const f=await fixture(groups),r=f.requests[0].request,original=await reviewExplicitStraightAnchorage({...f,request:r});
 const pending=reviewExplicitStraightAnchorage({...f,request:r});r.concreteRangeMm=[0,200];
 assert.deepEqual(await pending,original);
 });
}

for(const groups of [2,5])test('replayed connection review exports editable station DXF and per-bar CSV '+groups,async()=>{
  const {exportExplicitConnectionReview}=await import('../../dist/core/structural-detailing/rc-shared-joint-review.js');
  const f=await fixture(groups);
  f.requests[1].request.concreteRangeMm=[200,300];
  f.requests.push({id:'missing',mode:'anchorage',request:{...f.requests[0].request,limits:null}});
  const original=JSON.stringify(f),built=await buildExplicitConnectionReceipt(f);
  const run=(input=f,output=built)=>exportExplicitConnectionReview({...input,...output});
  const out=await run();
  assert.equal(out.files.length,2*groups+2);assert.equal(out.quantityRelease,false);
  const table=out.files[0].content;
  assert.match(table,/"anchor-0","anchorage","screen-pass","J0","M0A","host-0A","from","A","G"/);
  assert.match(table,/"700","300"/);assert.match(table,/"lap-0","lap","screen-fail"/);
  assert.match(table,/"missing","anchorage","blocked"/);
  assert.equal(JSON.parse(out.files[1].content).entries.length,2*groups+1);
  for(const [i,file] of out.files.entries()){
    assert.equal(out.manifest[i].sha256,createHash('sha256').update(file.content).digest('hex'));
    assert.equal(out.manifest[i].bytes,Buffer.byteLength(file.content));
    if(i>=2){assert.match(file.content,/\$INSUNITS\n70\n4\n/);assert.ok(file.content.includes(out.receiptSHA256));}
  }
  const dxf=out.files[2].content;
  assert.match(dxf,/10\n0\n20\n-?\d+(?:\.\d+)?\n30\n0\n11\n900\n/);
  assert.match(dxf,/10\n100\n20\n-?\d+(?:\.\d+)?\n30\n0\n11\n800\n/);
  const edited=structuredClone(f);edited.requests[0].request.concreteRangeMm=[0,200];
  const revised=await buildExplicitConnectionReceipt(edited),next=await run(edited,revised);
  assert.notEqual(next.receiptSHA256,out.receiptSHA256);assert.match(next.files[0].content,/"100","300"/);
  assert.equal(JSON.stringify(f),original);
  const stale=structuredClone(built);stale.receipt.entries[0].result.screen.pass=false;
  stale.receiptSHA256=await hashJSON(stale.receipt);await assert.rejects(()=>run(f,stale),RangeError);
  const newer=structuredClone(f);newer.report.sourceRevision=2;newer.reviewSHA256=await hashJSON(newer.report);
  await assert.rejects(()=>run(newer,built),RangeError);
});

for(const groups of [2,5])test('connection artifact receiver regenerates bytes and refuses self-rehashed changes '+groups,async()=>{
  const {exportExplicitConnectionReview,receiveExplicitConnectionReview}=await import('../../dist/core/structural-detailing/rc-shared-joint-review.js');
  const f=await fixture(groups);
  f.requests[1].request.concreteRangeMm=[200,300];
  f.requests.push({id:'missing',mode:'anchorage',request:{...f.requests[0].request,limits:null}});
  const built=await buildExplicitConnectionReceipt(f),issued=await exportExplicitConnectionReview({...f,...built});
  const original=JSON.stringify({f,built,issued});
  const receive=(bundle=issued,input=f,output=built)=>receiveExplicitConnectionReview({...input,...output,bundle});
  assert.deepEqual(await receive(),issued);
  const rehash=(bundle,i)=>{
    const file=bundle.files[i];
    bundle.manifest[i]={name:file.name,mime:file.mime,bytes:Buffer.byteLength(file.content),sha256:createHash('sha256').update(file.content).digest('hex')};
  };
  for(const i of [0,1,2]){
    const altered=structuredClone(issued);
    altered.files[i].content+='\n';rehash(altered,i);
    await assert.rejects(()=>receive(altered),RangeError);
  }
  for(const edit of [
    b=>{b.files.pop();b.manifest.pop();},
    b=>{b.files.push(b.files[0]);b.manifest.push(b.manifest[0]);},
    b=>{b.files[2].mime='text/plain';rehash(b,2);},
    b=>{b.manifest[0].bytes++;},
    b=>{b.readyForConstruction=true;},
    b=>{b.sourceRevision=2;},
    b=>{[b.files[0],b.files[1]]=[b.files[1],b.files[0]];[b.manifest[0],b.manifest[1]]=[b.manifest[1],b.manifest[0]];}
  ]){
    const bad=structuredClone(issued);edit(bad);
    await assert.rejects(()=>receive(bad),RangeError);
  }
  const pendingBundle=structuredClone(issued),pending=receive(pendingBundle);
  pendingBundle.files[0].content='changed while receiving';
  assert.deepEqual(await pending,issued);
  const changed=structuredClone(f);changed.requests[0].request.concreteRangeMm=[0,200];
  const revised=await buildExplicitConnectionReceipt(changed);
  await assert.rejects(()=>receive(issued,changed,revised),RangeError);
  const regenerated=await exportExplicitConnectionReview({...changed,...revised});
  assert.deepEqual(await receive(regenerated,changed,revised),regenerated);
  assert.notEqual(regenerated.receiptSHA256,issued.receiptSHA256);
  assert.equal(JSON.stringify({f,built,issued}),original);
});
