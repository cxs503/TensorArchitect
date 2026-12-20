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
