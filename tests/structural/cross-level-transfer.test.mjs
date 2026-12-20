import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCrossLevelTransfer} from '../../dist/core/structural/cross-level-transfer.js';
function runCrossLevelChecks(build,ok) {
  const levels=[{id:'B',buildingId:'H',elevation:-3,height:3},{id:'G',buildingId:'H',elevation:0,height:3},{id:'U',buildingId:'H',elevation:3.2,height:3}];
  const obj=(id,levelId,category,min,max,source='bim',axis=null)=>({objectId:id,levelId,category,boundsM:{min,max},source,phase:'new',dependencySHA256:'rev-'+id,axis});
  const objects=[obj('W','B','wall',[0,0,-3],[4,1,0]),obj('V','B','wall',[2,0,-3],[5,1,0]),obj('C','B','column',[6,0,-3],[7,1,0],'bim',{start:[6.5,.5,-3],end:[6.5,.5,0]}),obj('S','G','slab',[0,0,0],[5,1,.2]),obj('D','G','column',[6,0,0],[7,1,3],'bim',{start:[6.5,.5,0],end:[6.5,.5,3]}),obj('E','U','beam',[0,0,3.2],[5,1,3.5]),obj('F','B','slab',[9,9,-1],[10,10,0],'base')];
  const f=(id,a,b,y)=>({id,source:'Independent public fragment '+id,startM:[a,y],endM:[b,y]});
  const pair=(id,sideA,sideB)=>({objectId:id,dependencySHA256:'rev-'+id,axis:'X',sideA,sideB});
  const packet={projectSHA256:'P1',wallPairs:[pair('W',[f('a',0,3,0),f('b',1,4,0)],[f('c',0,2,1),f('d',3,4,1)]),pair('V',[f('e',2,5,0)],[f('f',2,5,1)])],footprints:[{objectId:'S',dependencySHA256:'rev-S',source:'Synthetic footprint',rectanglesM:[[0,3,0,1],[2,5,0,1]]}]};
  const report=build(levels,objects,'P1',packet),s=report.rows.find(x=>x.upperId==='S'),d=report.rows.find(x=>x.upperId==='D'),e=report.rows.find(x=>x.upperId==='E');
  ok(report.wallFaceWitnesses[0].pairedAreaM2===3,'fragment union and gap');
  ok(s.candidates.length===2,'two lower walls');
  ok(s.candidates[0].pairedFaceIntersectionM2===3&&s.candidates[1].pairedFaceIntersectionM2===3,'individual areas');
  // independent midpoint enumeration on 10x2 equal cells; union W=[0,2] U [3,4], V=[2,5].
  let independent=0;for(let i=0;i<10;i++)for(let j=0;j<2;j++){const x=(i+.5)*.5,y=(j+.5)*.5;if(y<1&&(x<2||(x>3&&x<4)||(x>2&&x<5)))independent+=.25}
  ok(s.unionPairedFaceIntersectionM2===independent&&independent===5,'union independent cell integration');
  ok(s.lowerLevelId==='B'&&s.levelBelowElevationM===-3,'negative elevation retained');
  ok(s.lowerBeamCount===0&&s.lowerExplicitSlabCount===0,'missing explicit beam/slab');
  ok(d.candidates[0].axisAligned===true&&d.candidates[0].verticalRelation==='touching-bounds','axis vs contact');
  ok(e.levelGapM>0.19&&e.candidates.every(x=>x.verticalRelation==='gap-or-offset'),'offset separated');
  ok(!s.physicalTransferVerified&&!s.solverEligible&&s.candidates.every(x=>!x.solverEligible),'no inferred support');
  ok(build(levels,objects,'P1').rows.find(x=>x.upperId==='S').unionPairedFaceIntersectionM2===null,'no invented source faces');
  const partial=build(levels,objects,'P1',{...packet,wallPairs:packet.wallPairs.slice(0,1)}).rows.find(x=>x.upperId==='S');
  ok(partial.unionPairedFaceIntersectionM2===null&&partial.witnessedUnionM2===3&&partial.unwitnessedWallIds[0]==='V','missing faces remain unknown');
  const revised=JSON.parse(JSON.stringify(objects));revised.find(x=>x.objectId==='S').dependencySHA256='rev2-S';
  const rejects=(fn,label)=>{let threw=false;try{fn()}catch{threw=true}ok(threw,label)};
  rejects(()=>build(levels,revised,'P1',packet),'stale footprint');
  rejects(()=>build(levels,objects,'P2',packet),'stale project');
  const bad=JSON.parse(JSON.stringify(packet));bad.wallPairs[0].sideB[0].id='a';
  rejects(()=>build(levels,objects,'P1',bad),'duplicate source');
  bad.wallPairs[0].sideB[0].id='new';bad.wallPairs[0].sideB[0].endM=[2,.9];
  rejects(()=>build(levels,objects,'P1',bad),'skew fragment');
  const transfer={upperId:'S',lowerId:'W',upperDependencySHA256:'rev-S',lowerDependencySHA256:'rev-W',status:'confirmed'};
  rejects(()=>build(levels,objects,'P1',{...packet,transfers:[transfer]}),'missing physical sources');
  for(const key of ['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'])transfer[key]='Explicit synthetic declaration';
  const declared=build(levels,objects,'P1',{...packet,transfers:[transfer]}).rows.find(x=>x.upperId==='S').candidates[0];
  ok(declared.transferDeclaration.status==='confirmed'&&!declared.solverEligible,'declaration does not grant solver');
  const newer={...packet,projectSHA256:'P2',footprints:[{...packet.footprints[0],dependencySHA256:'rev2-S',rectanglesM:[[0,3,0,1]]}]};
  const after=build(levels,revised,'P2',newer).rows.find(x=>x.upperId==='S');
  ok(after.unionPairedFaceIntersectionM2===3&&after.upperDependencySHA256==='rev2-S','revision recomputed');
  return {independentUnionM2:independent,individualAreasM2:[3,3],revisedUnionM2:after.unionPairedFaceIntersectionM2};
}
test('cross-level source face union and transfer declarations',()=>runCrossLevelChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runUnmappedWallChecks(build,ok){
  const levels=[{id:'L',buildingId:'B',elevation:-2,height:2},{id:'U',buildingId:'B',elevation:0,height:3}];
  const upper={objectId:'S',levelId:'U',category:'slab',phase:'new',dependencySHA256:'s1',boundsM:{min:[0,0,0],max:[4,2,.2]}};
  const wall={objectId:'W',levelId:'L',category:'wall',phase:'new',dependencySHA256:'w1',boundsM:{min:[0,0,-2],max:[4,1,0]}};
  const frame={id:'F',levelId:'L',elevationM:-2,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const f=(id,a,b,y)=>({id,source:'Synthetic fragment '+id,startM:[a,y],endM:[b,y]});
  const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[f('a',0,4,0)],sideB:[f('b',0,2,1),f('c',3,4,1)]};
  const packet={projectSHA256:'r1',unmappedWallFaces:{projectSHA256:'r1',frames:[frame],pairs:[pair]}};
  const run=(objects=[upper],p=packet,rev='r1')=>build(levels,objects,rev,p);
  const row=r=>r.rows.find(x=>x.upperId==='S');
  const r=run(),s=row(r);
  let independent=0;for(let x=.25;x<4;x+=.5)for(let y=.25;y<2;y+=.5)if(y<1&&(x<2||x>3))independent+=.25;
  ok(independent===3&&s.sourceOnlyUnionM2===independent,'independent grid union');
  ok(s.sourceWallCandidates[0].status==='missing-current-wall-object'&&s.candidateCount===0,'missing object independent of BIM inventory');
  ok(s.sourceWallMappingUnresolved&&s.sourceWallCandidates.every(c=>!c.solverEligible&&!c.physicalTransferVerified&&!c.objectMappingConfirmed),'never admit source geometry');
  ok(s.unionPairedFaceIntersectionM2===null,'no mapped wall area invented');
  const competing={...pair,id:'Q',sideB:[f('d',0,4,1.5)]};
  const q=row(run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[pair,competing]}}));
  ok(q.sourceOnlyUnionM2===null&&q.sourceWallCandidates.every(c=>c.status==='ambiguous-source-pairs'),'competing interpretations unquantified');
  const possible=row(run([upper,wall]));
  ok(possible.sourceOnlyUnionM2===null&&possible.sourceWallCandidates[0].status==='possible-current-wall-mapping','bounds not a confirmed mapping');
  const mapped=row(run([upper,wall],{...packet,wallPairs:[{objectId:'W',dependencySHA256:'w1',axis:'X',sideA:pair.sideA,sideB:pair.sideB}]}));
  ok(mapped.unionPairedFaceIntersectionM2===3&&mapped.sourceOnlyUnionM2===0,'same geometry not counted twice');
  ok(mapped.sourceWallCandidates[0].status==='covered-by-current-wall-face-geometry'&&mapped.sourceWallCandidates[0].objectMappingConfirmed===false,'geometric coverage not identity');
  const revised={...upper,dependencySHA256:'s2',boundsM:{min:[0,0,0],max:[1,2,.2]}};
  const next={...packet,projectSHA256:'r2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'r2'}};
  ok(row(run([revised],next,'r2')).sourceOnlyUnionM2===1,'revision recomputes intersection');
  const rejects=(fn,label)=>{let threw=false;try{fn()}catch{threw=true}ok(threw,label)};
  rejects(()=>run([revised],packet,'r2'),'stale project');
  rejects(()=>run([revised],{...packet,projectSHA256:'r2'},'r2'),'stale source packet');
  for(const [k,v] of [['sourceSHA256','c'.repeat(64)],['frameSHA256','d'.repeat(64)]]){
    rejects(()=>run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[{...pair,[k]:v}]}}),'stale '+k);
  }
  rejects(()=>run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,frames:[{...frame,elevationM:-1}]}}),'wrong level elevation');
  rejects(()=>run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,frames:[{...frame,units:'mm'}]}}),'wrong coordinate units');
  rejects(()=>run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[{...pair,sideB:[f('a',0,4,1)]}]}}),'duplicate fragment within pair');
  const tiny={...pair,sideA:[f('ta',0,1e-5,0)],sideB:[f('tb',0,1e-5,1e-5)]};
  const small=row(run([upper],{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[tiny]}}));
  ok(small.sourceWallCandidates[0].status==='missing-current-wall-object'&&Math.abs(small.sourceOnlyUnionM2-1e-10)<1e-20,'small nonzero area is not covered by zero');
  const missing=row(run([{...upper,boundsM:null}]));
  ok(missing.sourceWallCoverageIncomplete&&missing.sourceOnlyUnionM2===null&&missing.sourceWallMappingUnresolved,'unknown footprint is not zero or complete');
  return {independentAreaM2:independent,sourceOnlyBeforeM2:s.sourceOnlyUnionM2,sourceOnlyAfterM2:row(run([revised],next,'r2')).sourceOnlyUnionM2,mappedAreaM2:mapped.unionPairedFaceIntersectionM2,duplicateIncrementM2:mapped.sourceOnlyUnionM2};
}
test('unmapped wall source frames, competing candidates and mapping isolation',()=>runUnmappedWallChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));
