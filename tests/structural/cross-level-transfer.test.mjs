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

function runSourceMappingChecks(build,ok){
  const levels=[{id:'L',buildingId:'A',elevation:-4,height:4},{id:'U',buildingId:'A',elevation:0,height:3}];
  const wall=(id,x0,x1,rev='w1')=>({objectId:id,levelId:'L',category:'wall',phase:'new',dependencySHA256:rev,boundsM:{min:[x0,0,-4],max:[x1,1,0]}});
  const slab={objectId:'S',levelId:'U',category:'slab',phase:'new',dependencySHA256:'s1',boundsM:{min:[0,0,0],max:[1,1,.2]}};
  const frame={id:'F',levelId:'L',elevationM:-4,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const frag=(id,x0,x1,y)=>({id,source:'Synthetic '+id,startM:[x0,y],endM:[x1,y]});
  const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[frag('a',0,6,0)],sideB:[frag('b',0,2,1),frag('c',4,6,1)]};
  const witness=(id,x1,rev='w1')=>({objectId:id,dependencySHA256:rev,axis:'X',sideA:[frag(id+'a',0,x1,0)],sideB:[frag(id+'b',0,x1,1)]});
  const packet={projectSHA256:'p1',unmappedWallFaces:{projectSHA256:'p1',frames:[frame],pairs:[pair]}};
  const run=(objects,p=packet,rev='p1')=>build(levels,objects,rev,p);
  const proposal=r=>r.sourceWallMappingProposals[0];
  const missing=proposal(run([slab]));
  let area=0;for(let x=.25;x<6;x+=.5)for(let y=.25;y<1;y+=.5)if(x<2||x>4)area+=.25;
  ok(area===4&&missing.pairedAreaM2===area,'independent full pair area');
  ok(missing.status==='missing-wall-object'&&missing.sectionHeightM===null&&missing.material===null&&missing.structuralRole===null,'no height or role inferred');
  const partial=run([slab,wall('W',0,2)],{...packet,wallPairs:[witness('W',2)]});
  ok(partial.rows.find(x=>x.upperId==='S').sourceWallCandidates[0].status==='covered-by-current-wall-face-geometry','upper overlap fully covered');
  ok(proposal(partial).status==='partial-or-bounds-only'&&proposal(partial).candidates[0].fullPairFaceOverlapM2===2,'full pair cannot be inferred from upper overlap');
  const fullPacket={...packet,wallPairs:[witness('W',6)]},objects=[slab,wall('W',0,6)];
  const full=proposal(run(objects,fullPacket));
  ok(full.status==='review-required'&&full.candidates[0].fullPairFaceOverlapM2===area,'full geometry, still needs review');
  const review={pairId:'P',witnessKey:full.witnessKey,targetObjectId:'W',targetDependencySHA256:'w1',reviewSource:'Synthetic explicit mapping declaration'};
  const withReviews=(p,rs)=>({...p,unmappedWallFaces:{...p.unmappedWallFaces,mappingReviews:rs}});
  const approved=proposal(run(objects,withReviews(fullPacket,[review])));
  ok(approved.status==='review-declared'&&approved.reviewDeclaration.targetObjectId==='W','explicit review recorded');
  ok(!approved.solverEligible&&!approved.physicalTransferVerified&&!approved.objectMappingConfirmed&&approved.sectionHeightM===null,'review not physics or identity proof');
  const rejects=(fn,label)=>{let threw=false;try{fn()}catch{threw=true}ok(threw,label)};
  rejects(()=>run([slab,wall('W',0,2)],withReviews({...packet,wallPairs:[witness('W',2)]},[review])),'partial mapping rejected');
  rejects(()=>run(objects,withReviews(packet,[review])),'bounding box mapping rejected');
  rejects(()=>run(objects,withReviews(fullPacket,[{...review,witnessKey:'changed'}])),'changed witness rejected');
  rejects(()=>run(objects,withReviews(fullPacket,[{...review,targetDependencySHA256:'old'}])),'stale target rejected');
  rejects(()=>run(objects,withReviews(fullPacket,[{...review,pairId:'unknown'}])),'unknown pair rejected');
  rejects(()=>run(objects,withReviews(fullPacket,[review,review])),'duplicate review rejected');
  const competing={...pair,id:'Q',sideB:[frag('d',0,6,1.5)]};
  const comp={...fullPacket,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[pair,competing]}};
  ok(proposal(run(objects,comp)).status==='ambiguous','competing interpretation retained');
  rejects(()=>run(objects,withReviews(comp,[review])),'competing source pairs reject declaration');
  const twice={...fullPacket,wallPairs:[witness('W',6),witness('V',6)]};
  ok(proposal(run([...objects,wall('V',0,6)],twice)).status==='ambiguous','two full target candidates');
  rejects(()=>run([...objects,wall('V',0,6)],withReviews(twice,[review])),'ambiguous target rejected');
  const newPair={...pair,sideB:[frag('b',0,1,1),frag('c',4,6,1)]};
  const revised={...fullPacket,projectSHA256:'p2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'p2',pairs:[newPair]}};
  ok(proposal(run(objects,revised,'p2')).pairedAreaM2===3,'new pair recalculated');
  rejects(()=>run(objects,withReviews(revised,[review]),'p2'),'old witness rejected even with same source file digest');
  ok(proposal(run([wall('W',0,6)],fullPacket)).pairedAreaM2===area,'proposal available without upper object');
  return {fullPairAreaM2:area,partialFaceOverlapM2:2,revisedPairAreaM2:3};
}
test('source wall full-pair mapping proposals and declared geometry reviews',()=>runSourceMappingChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runSourceProjectionChecks(build,ok){
  const levels=[{id:'lower',buildingId:'synthetic',elevation:-5,height:5},{id:'upper',buildingId:'synthetic',elevation:0,height:2}];
  const upper={objectId:'deck',levelId:'upper',category:'slab',phase:'new',dependencySHA256:'deck-v1',boundsM:{min:[0,0,0],max:[6,2,.2]}};
  const frame={id:'source-frame',levelId:'lower',elevationM:-5,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const f=(id,a,b,y)=>({id,source:'Independent synthetic line '+id,startM:[a,y],endM:[b,y]});
  const pair={id:'pair',frameId:frame.id,sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[f('a',0,6,0)],sideB:[f('b',1,3,1),f('c',4,6,1)]};
  const packet={projectSHA256:'v1',unmappedWallFaces:{projectSHA256:'v1',frames:[frame],pairs:[pair]}};
  const row=(o=upper,p=packet,rev='v1')=>build(levels,[o],rev,p).rows.find(r=>r.upperId==='deck');
  const check=r=>r.sourceWallProjectionChecks?.[0];
  let independent=0;for(let x=.25;x<6;x+=.5)for(let y=.25;y<2;y+=.5)if(y<1&&((x>1&&x<3)||x>4))independent+=.25;
  const first=row();
  ok(independent===4&&check(first)?.intersectionM2===independent&&check(first).status==='overlap-geometry-only','independent full overlap');
  const shifted={...upper,dependencySHA256:'deck-v2',boundsM:{min:[10,0,0],max:[16,2,.2]}};
  const next={...packet,projectSHA256:'v2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'v2'}};
  const disjoint=row(shifted,next,'v2');
  ok(check(disjoint)?.status==='no-positive-area-overlap'&&check(disjoint).intersectionM2===0,'translated footprint explicit zero');
  ok(disjoint.sourceWallCandidates.length===0&&disjoint.sourceOnlyUnionM2===null,'no inferred support or altered legacy unknown union');
  const touching=row({...upper,boundsM:{min:[6,0,0],max:[8,2,.2]}});
  ok(check(touching)?.status==='no-positive-area-overlap'&&check(touching).intersectionM2===0,'edge touching not positive overlap');
  const unknown=row({...upper,boundsM:null});
  ok(check(unknown)?.status==='upper-footprint-unavailable'&&check(unknown).intersectionM2===null&&unknown.sourceWallCoverageIncomplete,'unknown not zero');
  ok([first,disjoint,touching,unknown].every(r=>r.sourceWallProjectionChecks.every(c=>!c.solverEligible&&!c.physicalTransferVerified)),'geometry never grants support');
  const noSources=row(upper,{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[]}});
  ok(noSources.sourceWallProjectionChecks.length===0,'no source is distinct from tested zero');
  const rejects=(fn,label)=>{let threw=false;try{fn()}catch{threw=true}ok(threw,label)};
  rejects(()=>row(shifted,packet,'v2'),'stale projection packet');
  const changedPair=p=>({...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[p]}});
  rejects(()=>row(upper,changedPair({...pair,sideB:[]})),'missing partner face');
  rejects(()=>row(upper,changedPair({...pair,sideB:[f('d',7,8,1)]})),'disjoint partner intervals');
  return {independentOverlapM2:independent,translatedOverlapM2:check(disjoint).intersectionM2,touchingOverlapM2:check(touching).intersectionM2,unknownOverlapM2:check(unknown).intersectionM2};
}
test('source wall projection: disjoint, unknown and missing partner are distinct',()=>runSourceProjectionChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runAdjacentColumnProjectionChecks(build,ok){
 const levels=[{id:'B',buildingId:'SYN',elevation:-4,height:4},{id:'G',buildingId:'SYN',elevation:0,height:3}];
 const column={objectId:'C',levelId:'G',category:'column',phase:'new',dependencySHA256:'c1',boundsM:{min:[1,.25,0],max:[3,.75,3]}};
 const frame={id:'F',levelId:'B',elevationM:-4,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const f=(id,x0,x1,y)=>({id,source:'Synthetic '+id,startM:[x0,y],endM:[x1,y]});
 const pair=(id,x0,x1)=>({id,frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[f(id+'a',x0,x1,0)],sideB:[f(id+'b',x0,x1,1)]});
 const p=(pairs,rev='r1',dep='c1',rects=[[1,3,.25,.75]])=>({projectSHA256:rev,footprints:rects?[{objectId:'C',dependencySHA256:dep,source:'Synthetic explicit footprint',rectanglesM:rects}]:[],unmappedWallFaces:{projectSHA256:rev,frames:[frame],pairs}});
 const row=(packet,o=column,rev='r1')=>build(levels,[o],rev,packet).rows.find(r=>r.upperId==='C');
 const a=pair('A',0,2),b=pair('B',2,4),c=pair('B',1.5,4),gap=pair('B',2.5,4);
 // Independent midpoint integration, fixed quarter-metre grid exactly partitions these synthetic rectangles.
 const reference=intervals=>{let area=0;for(let x=1.125;x<3;x+=.25)for(let y=.375;y<.75;y+=.25)if(intervals.some(([lo,hi])=>x>lo&&x<hi))area+=.0625;return area};
 const adjacent=row(p([a,b])),overlap=row(p([a,c])),gapped=row(p([a,gap]));
 ok(adjacent.sourceWallProjectedUnionM2===reference([[0,2],[2,4]])&&adjacent.sourceWallProjectedUnionM2===1,'adjacent column footprint union');
 ok(adjacent.sourceWallProjectionChecks.map(q=>q.intersectionM2).join(',')==='0.5,0.5','adjacent individual intervals');
 ok(adjacent.sourceWallProjectionChecks.every(q=>q.sourceSHA256===frame.sourceSHA256&&q.frameSHA256===frame.frameSHA256&&q.clippedRectanglesM.length===1&&q.pairedStripsM.length===1),'per-pair source and interval trace');
 ok(adjacent.upperDependencySHA256==='c1'&&adjacent.upperFootprintBasis==='source-rectangles','current model footprint binding');
 ok(overlap.sourceWallProjectedUnionM2===reference([[0,2],[1.5,4]])&&overlap.sourceWallProjectedUnionM2===1,'overlapping pair union not sum');
 ok(overlap.sourceWallProjectionChecks.reduce((s,q)=>s+q.intersectionM2,0)===1.25,'double-count would be 1.25');
 ok(overlap.sourceWallProjectionAmbiguous&&overlap.sourceWallProjectionStatus==='ambiguous-geometry-only'&&overlap.sourceOnlyUnionM2===null,'ambiguous geometry retained, legacy unresolved union not promoted');
 ok(overlap.sourceWallProjectionChecks.every(q=>q.competingPairIds.length===1),'pair ambiguity IDs retained');
 ok(gapped.sourceWallProjectedUnionM2===reference([[0,2],[2.5,4]])&&gapped.sourceWallProjectedUnionM2===.75,'gap not filled');
 const no=row(p([])),zero=row(p([pair('Z',5,6)])),unknown=row(p([a,b],'r1','c1',null),{...column,boundsM:null});
 ok(no.sourceWallProjectedUnionM2===null&&no.sourceWallProjectionStatus==='no-source-pairs','absent source not zero');
 ok(zero.sourceWallProjectedUnionM2===0&&zero.sourceWallProjectionStatus==='no-positive-area-overlap','checked zero');
 ok(unknown.sourceWallProjectedUnionM2===null&&unknown.sourceWallProjectionStatus==='upper-footprint-unavailable'&&unknown.sourceWallProjectionChecks.every(q=>q.clippedRectanglesM===null),'missing footprint not zero');
 const updated={...column,dependencySHA256:'c2',boundsM:{min:[1,.25,0],max:[2.5,.75,3]}};
 const revised=row(p([a,b],'r2','c2',[[1,2.5,.25,.75]]),updated,'r2');
 ok(revised.sourceWallProjectedUnionM2===.75&&revised.upperDependencySHA256==='c2','new model recomputed');
 const rejects=(fn,label)=>{let refused=false;try{fn()}catch{refused=true}ok(refused,label)};
 rejects(()=>row(p([a,b]),updated,'r2'),'stale project');
 rejects(()=>row(p([a,b],'r2'),updated,'r2'),'stale footprint dependency');
 rejects(()=>row(p([{...a,sourceSHA256:'c'.repeat(64)},b])),'stale source digest');
 rejects(()=>row(p([{...a,frameSHA256:'d'.repeat(64)},b])),'stale frame digest');
 ok([adjacent,overlap,gapped,no,zero,unknown,revised].every(r=>!r.solverEligible&&!r.physicalTransferVerified&&r.sourceWallProjectionChecks.every(q=>!q.solverEligible&&!q.physicalTransferVerified)),'no physical support or solver eligibility');
 return {adjacentM2:adjacent.sourceWallProjectedUnionM2,overlapM2:overlap.sourceWallProjectedUnionM2,overlapNaiveSumM2:1.25,gappedM2:gapped.sourceWallProjectedUnionM2,revisedM2:revised.sourceWallProjectedUnionM2,checkedZeroM2:zero.sourceWallProjectedUnionM2,unknownM2:unknown.sourceWallProjectedUnionM2};
}
test('column footprint spanning adjoining and competing source wall intervals',()=>runAdjacentColumnProjectionChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

import {reviewCoupledJointBalance} from '../../dist/core/structural/coupled-joint-balance.js';
import {solveMultiSurfaceFrame} from '../../dist/core/structural/multi-surface-frame.js';
import {hashJSON} from '../../dist/core/production-data.js';
const src='Independent public coupled joint reference, not project conditions',E=30e9,A=.1,H=3,P=1000;
function wall(nx=1,ny=1,axis='+X',originM=[0,0,0],lengthM=2,heightM=H,nu=0){
 const nodes=[];for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)nodes.push({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});
 return {format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM,lengthM,heightM,subdivisionsU:nx,subdivisionsV:ny,EPa:E,nu,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes};
}
function fixture(axis='+X',direction=1){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[];
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]})});
 const other=axis==='+X'?1:3;
 return {format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[0,other].map(i=>({nodeId:'T'+i,forces:[0,0,-direction*P],moments:[0,0,0]}))}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:direction*P,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src})),wall:wall(1,1,axis),wallConnections:[['W0:0','B0'],['W1:0','B'+other],['W0:1','T0'],['W1:1','T'+other]].map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:src}))};
}
function multiFixture(){
 const p=fixture(),q=structuredClone(p),f=p.frame,sha='a'.repeat(64);
 f.sourceModelHash=sha;f.sourceRevision=3;f.nodes.push(...q.frame.nodes.filter(n=>n.id.startsWith('T')).map(n=>({...n,id:n.id.replace('T','R'),position:[n.position[0],n.position[1],2*H]})));
 f.members.push(...q.frame.members.map(m=>({...m,id:m.id+'R',from:m.from.replace('B','T'),to:m.to.replace('T','R')})));
 f.loadCases[0].nodalLoads.push(...q.frame.loadCases[0].nodalLoads.map(l=>({...l,nodeId:l.nodeId.replace('T','R')})));
 for(const level of ['T','R'])for(let i=0;i<4;i++)f.members.push({id:'BEAM'+level+i,from:level+i,to:level+((i+1)%4),materialId:'M',sectionId:'S',localY:[0,0,1]});
 f.members.forEach(m=>{m.objectId='OBJ'+m.id;});
 const plates=[p,q].map((v,i)=>({id:'P'+i,objectId:'SLAB'+i,model:v.plate,elevationM:(i+1)*H,elevationSource:src,connections:v.connections.map(l=>({surfaceNodeId:l.plateNodeId,frameNodeId:i?l.frameNodeId.replace('T','R'):l.frameNodeId,source:src}))}));
 q.wall.originM[2]=H;q.wall.nodes.forEach(n=>{n.fixed=[false,false];});
 const walls=[p,q].map((v,i)=>({id:'W'+i,objectId:'WALL'+i,model:v.wall,connections:v.wallConnections.map(l=>({surfaceNodeId:l.wallNodeId,frameNodeId:i?l.frameNodeId.replace('T','R').replace('B','T'):l.frameNodeId,source:src}))}));
 const footings=f.nodes.filter(n=>n.id.startsWith('B')).map((n,i)=>({id:'F'+i,objectId:'BASE'+i,nodeId:n.id,centerM:n.position.slice(),lengthM:1,widthM:1,subgradeModulusNPerM3:i<2?40e6:20e6,source:src}));
 return {format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model:{frame:f,plates,walls,footings},expectedSourceModelSHA256:sha,expectedSourceRevision:3,expectedModelSHA256:''};
}
const multiRun=async p=>{p.expectedModelSHA256=await hashJSON(p.model);return solveMultiSurfaceFrame(p);};

async function checkCoupledJointReplay(solve,hash,review,ok){
 const p=multiFixture(),a=await (async()=>{p.expectedModelSHA256=await hash(p.model);return solve(p)})();
 const j=review(p,a),mid=j.rows.find(n=>n.nodeId==='T0');
 ok(j.rows.length===12,'all 12 frame joints');
 ok(mid.hasCrossElevationFrameMembers,'cross-level joint trace');
 ok(mid.contributions.filter(c=>c.kind==='wall').length===2,'both wall levels on explicit shared node');
 ok(mid.contributions.filter(c=>c.kind==='plate').length===1,'slab on explicit shared node');
 ok(Math.abs(a.footings.reduce((s,v)=>s+v.centerReaction[0],0)-12000)<1e-5,'analytic initial total reaction');
 ok(Math.abs(a.frameNodes.find(n=>n.id==='T0').displacement[2]+.000102)<1e-10,'analytic initial displacement');
 ok(Math.max(j.maxForceResidual,j.maxMomentResidual)<=1e-8,'initial nodal balance');
 p.model.plates[1].model.elements[0].pressurePa+=500;
 let refused=false;try{await solve(p)}catch{refused=true}ok(refused,'old model digest rejected by solver');
 p.expectedModelSHA256=await hash(p.model);
 const b=await solve(p),k=review(p,b);
 ok(Math.abs(b.footings.reduce((s,v)=>s+v.centerReaction[0],0)-14000)<1e-5,'analytic revised total reaction');
 ok(k.modelSHA256!==j.modelSHA256,'new result binding');
 ok(Math.max(k.maxForceResidual,k.maxMomentResidual)<=1e-8,'revised nodal balance');
 for(const mutate of [q=>q.frameMembers[0].localEndForces[0]+=100,q=>q.surfaces[0].connections[0].frameNodeId='T1',q=>q.frameNodes.pop(),q=>q.frameMembers[0].localAxes[0][0]+=1]){
  const q=structuredClone(b);mutate(q);let refused=false;try{review(p,q)}catch{refused=true}ok(refused,'corruption rejected');
 }
 refused=false;try{review(p,a)}catch{refused=true}ok(refused,'old result rejected');
 return {initialReactionN:a.footings.reduce((s,v)=>s+v.centerReaction[0],0),revisedReactionN:b.footings.reduce((s,v)=>s+v.centerReaction[0],0),
  initialForceResidual:j.maxForceResidual,initialMomentResidual:j.maxMomentResidual,revisedForceResidual:k.maxForceResidual,revisedMomentResidual:k.maxMomentResidual,
  initialMidpointDisplacementM:a.frameNodes.find(n=>n.id==='T0').displacement[2],revisedMidpointDisplacementM:b.frameNodes.find(n=>n.id==='T0').displacement[2]};
}

test('explicit two-storey coupled joint actions and pressure revision',async()=>{await checkCoupledJointReplay(solveMultiSurfaceFrame,hashJSON,reviewCoupledJointBalance,(v,label)=>assert.ok(v,label));});

function fourStoreyJointFixture(){
 const p=multiFixture(),f=p.model.frame;
 for(const [old,previous,next,z] of [['T','R','U',3*H],['R','U','V',4*H]]){
  const map=s=>s.startsWith(previous)?next+s.slice(1):s.startsWith(old)?previous+s.slice(1):s;
  f.nodes.push(...f.nodes.filter(n=>n.id.startsWith(previous)).map(n=>({...structuredClone(n),id:map(n.id),position:[n.position[0],n.position[1],z]})));
  f.members.push(...f.members.filter(m=>m.to.startsWith(previous)&&(m.from.startsWith(old)||m.from.startsWith(previous))).map(m=>({...structuredClone(m),id:m.id+next,objectId:m.objectId+next,from:map(m.from),to:map(m.to)})));
  f.loadCases[0].nodalLoads.push(...f.loadCases[0].nodalLoads.filter(l=>l.nodeId.startsWith(previous)).map(l=>({...structuredClone(l),nodeId:map(l.nodeId)})));
  const plate=structuredClone(p.model.plates.at(-1));plate.id+=next;plate.objectId+=next;plate.elevationM=z;plate.connections.forEach(l=>l.frameNodeId=map(l.frameNodeId));p.model.plates.push(plate);
  const w=structuredClone(p.model.walls.at(-1));w.id+=next;w.objectId+=next;w.model.originM[2]=z-H;w.connections.forEach(l=>l.frameNodeId=map(l.frameNodeId));p.model.walls.push(w);
 }
 const lower=p.model.walls[0];lower.model=wall(1,2);lower.connections.forEach(l=>{if(l.surfaceNodeId.endsWith(':1'))l.surfaceNodeId=l.surfaceNodeId.replace(':1',':2')});
 return p;
}
async function checkFourStoreySurfaceNodes(solve,hash,review,ok){
 const p=fourStoreyJointFixture();
 const run=async()=>{p.expectedModelSHA256=await hash(p.model);return solve(p)};
 const a=await run(),j=review(p,a),rows=j.surfaceRows.filter(v=>v.frameNodeId===null);
 const reaction=r=>r.footings.reduce((s,v)=>s+v.centerReaction[0],0);
 ok(j.rows.length===20,'all frame nodes');
 ok(j.surfaceRows.length===34,'all wall and plate mesh nodes');
 ok(rows.length===2&&rows.every(v=>v.fixed.every(x=>!x)),'two unlinked free nodes, no inferred ties');
 ok(Math.abs(reaction(a)-24000)<1e-5,'analytic four-level total gravity reaction');
 ok(Math.abs(a.frameNodes.find(n=>n.id==='T0').displacement[2]+.000204)<1e-10,'independent axial and footing displacement');
 ok(Math.max(j.maxUnlinkedSurfaceForceResidual,j.maxUnlinkedSurfaceMomentResidual)<=1e-8,'unlinked free residual');
 p.model.plates.at(-1).model.elements[0].pressurePa+=500;
 const b=await run(),k=review(p,b);
 ok(Math.abs(reaction(b)-26000)<1e-5,'analytic revised total reaction');
 ok(k.modelSHA256!==j.modelSHA256,'revision digest changed');
 ok(Math.max(k.maxUnlinkedSurfaceForceResidual,k.maxUnlinkedSurfaceMomentResidual)<=1e-8,'revised unlinked free residual');
 for(const mutate of [q=>q.surfaces.find(s=>s.id==='W0').nodes.find(n=>n.id==='W0:1').localResidual[0]+=100,
  q=>q.surfaces.find(s=>s.id==='W0').nodes.pop(),
  q=>q.surfaces.find(s=>s.id==='W0').nodes.find(n=>n.id==='W0:1').position[2]+=.01,
  q=>q.surfaces.find(s=>s.id==='W0').nodes.find(n=>n.id==='W0:1').localAppliedLoad[0]+=100]){
  const q=structuredClone(b);mutate(q);let refused=false;try{review(p,q)}catch{refused=true}ok(refused,'surface tampering rejected');
 }
 let refused=false;try{review(p,a)}catch{refused=true}ok(refused,'old result rejected');
 return {frameNodes:j.rows.length,surfaceNodes:j.surfaceRows.length,unlinkedNodes:rows.length,initialReactionN:reaction(a),revisedReactionN:reaction(b),
  initialT0M:a.frameNodes.find(n=>n.id==='T0').displacement[2],revisedT0M:b.frameNodes.find(n=>n.id==='T0').displacement[2],
  initialUnlinkedForceResidual:j.maxUnlinkedSurfaceForceResidual,revisedUnlinkedForceResidual:k.maxUnlinkedSurfaceForceResidual,
  initialJointForceResidual:j.maxForceResidual,revisedJointForceResidual:k.maxForceResidual};
}
test('four-storey coupled surface node coverage and pressure revision',async()=>{await checkFourStoreySurfaceNodes(solveMultiSurfaceFrame,hashJSON,reviewCoupledJointBalance,(v,label)=>assert.ok(v,label));});

async function checkStoreyCutReplay(solve,hash,review,ok){
 const p=fourStoreyJointFixture();
 const run=async()=>{p.expectedModelSHA256=await hash(p.model);return solve(p)};
 const a=await run(),j=review(p,a),z=j.storeyCuts;
 ok(z.length===4&&z.every(c=>c.status==='balanced'),'all four explicit cuts');
 ok(z.every((c,i)=>Math.abs(c.transfer[2]-(4-i)*6000)<1e-5),'independent cumulative gravity');
 ok(z.every(c=>Math.max(c.forceResidual,c.momentResidual)<=1e-8),'initial cut equilibrium');
 ok(z.every((c,i)=>Math.abs(c.transfer[3]-(4-i)*4000)<1e-5&&Math.abs(c.transfer[4]+(4-i)*6000)<1e-5),'independent initial gravity first moments');
 p.model.plates.at(-1).model.elements[0].pressurePa+=500;
 const b=await run(),k=review(p,b),w=k.storeyCuts;
 ok(w.every((c,i)=>Math.abs(c.transfer[2]-((4-i)*6000+2000))<1e-5),'independent revised cumulative gravity');
 ok(w.every(c=>Math.max(c.forceResidual,c.momentResidual)<=1e-8),'revised cut equilibrium');
 ok(w.every((c,i)=>Math.abs(c.transfer[3]-((4-i)*4000+2000))<1e-5&&Math.abs(c.transfer[4]+((4-i)*6000+2000))<1e-5),'independent revised gravity first moments');
 let refused=false;try{review(p,a)}catch{refused=true}ok(refused,'old result rejected');
 return {initial:z.map(c=>({z:c.elevationM,transfer:c.transfer,forceResidual:c.forceResidual,momentResidual:c.momentResidual})),
  revised:w.map(c=>({z:c.elevationM,transfer:c.transfer,forceResidual:c.forceResidual,momentResidual:c.momentResidual}))};
}
test('four-storey upper free body pressure revision',async()=>{await checkStoreyCutReplay(solveMultiSurfaceFrame,hashJSON,reviewCoupledJointBalance,(v,label)=>assert.ok(v,label));});

async function checkUnsplitStoreyCut(solve,hash,review,ok){
 const p=fourStoreyJointFixture(),f=p.model.frame;
 const c=f.members.find(m=>m.id==='C2');
 f.nodes.push({id:'MID',position:[2,2,H/2],restraints:Array(6).fill(false)});
 f.members.push({...c,id:'C2B',objectId:'OBJC2B',from:'MID'});
 c.to='MID';
 p.expectedModelSHA256=await hash(p.model);
 const r=await solve(p),j=review(p,r),cut=j.storeyCuts.find(c=>c.elevationM===H/2);
 ok(cut?.status==='blocked'&&!('transfer' in cut),'intermediate cut cannot infer unsplit section');
 ok(cut.blocked.some(b=>b.analysisId==='C0'&&b.reason==='unsplit-object-crosses-cut')&&cut.blocked.some(b=>b.analysisId==='W0'),'crossing columns and wall identified');
 ok(j.storeyCuts.filter(c=>c.elevationM!==H/2).every(c=>c.status==='balanced'),'unrelated complete storey cuts remain executable');
 return {blockedElevationM:cut.elevationM,blocked:cut.blocked,otherCuts:j.storeyCuts.filter(c=>c.status==='balanced').length};
}
test('unsplit wall and column cut retains localized missing section',async()=>{await checkUnsplitStoreyCut(solveMultiSurfaceFrame,hashJSON,reviewCoupledJointBalance,(v,label)=>assert.ok(v,label));});


function runSourceSolidFillChecks(build,ok){
 const levels=[{id:'L',buildingId:'A',elevation:-2,height:2},{id:'U',buildingId:'A',elevation:0,height:3}];
 const upper={objectId:'C',levelId:'U',category:'column',phase:'new',dependencySHA256:'c1',boundsM:{min:[0,0,0],max:[1,1,3]}};
 const frame={id:'F',levelId:'L',elevationM:-2,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const f=(id,a,b)=>({id,source:'Synthetic '+id,startM:a,endM:b});
 const pair=(id,axis,a,b)=>({id,axis,frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,sideA:[f(id+'a',...a)],sideB:[f(id+'b',...b)]});
 const pairs=[pair('X','X',[[-2,0],[0,0]],[[-2,1],[0,1]]),pair('Y','Y',[[0,-2],[0,0]],[[1,-2],[1,0]])];
 const base={projectSHA256:'p1',unmappedWallFaces:{projectSHA256:'p1',frames:[frame],pairs}};
 const witnesses=build(levels,[upper],'p1',base).sourceWallMappingProposals;
 const fill=(i,ringM)=>({id:'F'+i,pairId:pairs[i].id,frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,
  pairWitnessKey:witnesses[i].witnessKey,nativeEntityId:'synthetic-'+i,validationSHA256:'c'.repeat(64),ringM});
 const a=fill(0,[[-2,0],[0,0],[1,1],[-2,1],[-2,0]]),b=fill(1,[[0,-2],[1,-2],[1,1],[0,0],[0,-2]]);
 const packet=fs=>({...base,unmappedWallFaces:{...base.unmappedWallFaces,solidFills:fs}});
 const run=(fs,o=upper)=>build(levels,[o],'p1',packet(fs)).rows[0];
 const near=(a,b)=>typeof a==='number'&&Math.abs(a-b)<1e-10;
 const row=run([a,b]);
 ok(row.sourceWallProjectedUnionM2===0,'direct pair strips remain zero at miter');
 ok(near(row.sourceSolidFillProjectedUnionM2,1),'complementary triangular fills union 1');
 ok(row.sourceSolidFillChecks.every(c=>near(c.intersectionM2,.5)),'independent triangle areas');
 ok(!row.solverEligible&&!row.physicalTransferVerified&&row.sourceSolidFillChecks.every(c=>!c.solverEligible&&!c.physicalTransferVerified&&!c.nativeValidationReplay),'no physical or native replay claim');
 const partial=run([a]);ok(partial.sourceSolidFillProjectedUnionM2===null&&near(partial.sourceSolidFillKnownUnionM2,.5)&&partial.sourceSolidFillMissingPairIds[0]==='Y','partial fill distinct from complete');
 const absent=run([]);ok(absent.sourceSolidFillStatus==='no-source-fills'&&absent.sourceSolidFillKnownUnionM2===null,'missing fill unknown');
 const rev={...upper,boundsM:{min:[0,0,0],max:[.5,1,3]},dependencySHA256:'c2'};
 const clipped=run([a,b],rev);
 ok(near(clipped.sourceSolidFillProjectedUnionM2,.5)&&near(clipped.sourceSolidFillChecks[0].intersectionM2,.375)&&near(clipped.sourceSolidFillChecks[1].intersectionM2,.125),'independent integral of y=x clipped at x=.5');
 const over=fill(1,[[0,-2],[1,-2],[1,1],[0,1],[0,-2]]);
 const overlap=run([a,over]);ok(near(overlap.sourceSolidFillProjectedUnionM2,1)&&near(overlap.sourceSolidFillChecks.reduce((s,c)=>s+c.intersectionM2,0),1.5),'union not sum');
 const shifted=run([a,b],{...upper,boundsM:{min:[3,3,0],max:[4,4,3]}});
 ok(shifted.sourceSolidFillProjectedUnionM2===0&&shifted.sourceSolidFillStatus==='no-positive-area-overlap','checked disjoint');
 ok(run([a,b],{...upper,boundsM:null}).sourceSolidFillProjectedUnionM2===null,'unknown footprint');
 const reversed={...a,ringM:a.ringM.slice().reverse()};ok(near(run([reversed,b]).sourceSolidFillProjectedUnionM2,1),'clockwise ring accepted');
 const rejects=(fn,label)=>{let failed=false;try{fn()}catch{failed=true}ok(failed,label)};
 rejects(()=>run([{...a,ringM:a.ringM.slice(0,-1)},b]),'open ring rejected');
 rejects(()=>run([{...a,ringM:[[0,0],[1,1],[0,1],[1,0],[0,0]]},b]),'self crossing rejected');
 rejects(()=>run([{...a,ringM:[[0,0],[2,0],[1,1],[2,2],[0,2],[1,1],[0,0]]},b]),'repeated vertex in concave ring rejected');
 rejects(()=>run([{...a,sourceSHA256:'d'.repeat(64)},b]),'stale source');
 rejects(()=>run([{...a,frameSHA256:'d'.repeat(64)},b]),'stale frame');
 rejects(()=>run([{...a,pairWitnessKey:'old'},b]),'stale pair geometry');
 rejects(()=>run([{...a,validationSHA256:'unbound'},b]),'invalid validation digest');
 rejects(()=>run([a,a]),'duplicate fill');
 rejects(()=>build(levels,[upper],'p2',packet([a,b])),'stale project');
 // Independent midpoint integration of the complementary clipped triangles.
 let ga=0,gb=0,gu=0;
 for(let i=0;i<200;i++)for(let j=0;j<200;j++){const x=(i+.5)/200,y=(j+.5)/200;const aa=y>=x,bb=y<=x;ga+=aa?1:0;gb+=bb?1:0;gu+=aa||bb?1:0;}
 ok(near(gu/40000,row.sourceSolidFillProjectedUnionM2)&&Math.abs(ga/40000-.5)<.003&&Math.abs(gb/40000-.5)<.003,'independent grid union and triangle area');
 return {directM2:row.sourceWallProjectedUnionM2,fillM2:row.sourceSolidFillProjectedUnionM2,partialKnownM2:partial.sourceSolidFillKnownUnionM2,partialTotalM2:partial.sourceSolidFillProjectedUnionM2,clippedM2:clipped.sourceSolidFillProjectedUnionM2,overlapNaiveM2:overlap.sourceSolidFillChecks.reduce((s,c)=>s+c.intersectionM2,0),overlapUnionM2:overlap.sourceSolidFillProjectedUnionM2,gridUnionM2:gu/40000};
}
test('source solid fill miter union independent of paired faces',()=>runSourceSolidFillChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runMissingBoundsAndFoundationChecks(build,ok){
  const levels=[{id:'B',buildingId:'A',elevation:-4,height:4},{id:'G',buildingId:'A',elevation:0,height:3},{id:'R',buildingId:'OTHER',elevation:-4,height:4}];
  const o=(id,levelId,category,min,max)=>({objectId:id,levelId,category,phase:'new',dependencySHA256:'rev-'+id,boundsM:min?{min,max}:null});
  const upper=o('C2','G','column',[0,0,0],[2,1,3]);
  const column=o('C1','B','column',[0,0,-4],[2,1,0]);
  const wall=o('W','B','wall',null,null);
  const beam=o('D','B','beam',[9,9,-1],[10,10,0]);
  const base=o('F','B','foundation',[-1,-1,-5],[1,2,-4]);
  const gap=o('F-gap','B','foundation',[0,0,-6],[2,1,-5]);
  const disjoint=o('F-disjoint','B','foundation',[5,5,-5],[6,6,-4]);
  const unknown=o('F-missing','B','foundation',null,null);
  const foreign=o('F-other','R','foundation',[0,0,-5],[2,1,-4]);
  const objects=[upper,column,wall,beam,base,gap,disjoint,unknown,foreign];
  const report=build(levels,objects,'P1',{projectSHA256:'P1'});
  const u=report.rows.find(r=>r.upperId==='C2'), c=report.rows.find(r=>r.upperId==='C1');
  const w=u.candidates.find(r=>r.lowerId==='W');
  ok(w?.boundsOverlapM2===null&&w.boundsGeometryStatus==='bounds-unavailable','unknown lower geometry not omitted or zero');
  ok(u.unavailableLowerGeometryIds.includes('W')&&u.boundsCoverageIncomplete&&u.coverageIncomplete&&report.coverageIncomplete,'unknown bounds coverage propagated');
  ok(!u.candidates.some(r=>r.lowerId==='D'),'known disjoint lower object excluded');
  const a=c.sameLevelFoundationReview;
  ok(a?.foundationCount===4&&a.rows.length===4&&!a.rows.some(r=>r.foundationId==='F-other'),'same lowest level only; other building excluded');
  const f=id=>a.rows.find(r=>r.foundationId===id);
  // Independent interval intersection: [0,2] with [-1,1] gives width 1; Y overlap [0,1] gives height 1.
  const reference=(Math.min(2,1)-Math.max(0,-1))*(Math.min(1,2)-Math.max(0,-1));
  ok(reference===1&&f('F').boundsOverlapM2===reference&&f('F').zGapM===0&&f('F').geometryStatus==='overlap-touching-bounds','independent overlap and touching bounds');
  ok(f('F-gap').boundsOverlapM2===2&&f('F-gap').zGapM===1&&f('F-gap').geometryStatus==='overlap-gap-or-offset','vertical gap not physical connection');
  ok(f('F-disjoint').boundsOverlapM2===0&&f('F-disjoint').geometryStatus==='no-positive-area-overlap','checked disjoint foundation zero');
  ok(f('F-missing').boundsOverlapM2===null&&a.coverageIncomplete&&a.missingGeometryIds.includes('F-missing'),'missing foundation geometry stays null');
  ok(a.rows.every(r=>!r.solverEligible&&!r.physicalTransferVerified)&&!a.solverEligible&&!a.physicalTransferVerified,'no foundation admission');
  ok(u.sameLevelFoundationReview===undefined,'not attached to nonlowest storey');
  const no=build(levels,[upper,column],'P1').rows.find(r=>r.upperId==='C1').sameLevelFoundationReview;
  ok(no.status==='no-same-level-foundation'&&no.foundationCount===0&&no.missing.length===2,'absence not a support claim');
  const revised={...base,dependencySHA256:'rev-F2',boundsM:{min:[-1,-1,-5],max:[.5,2,-4]}};
  const after=build(levels,objects.map(x=>x===base?revised:x),'P2',{projectSHA256:'P2'}).rows.find(r=>r.upperId==='C1').sameLevelFoundationReview.rows.find(r=>r.foundationId==='F');
  ok(after.boundsOverlapM2===.5&&after.foundationDependencySHA256==='rev-F2','foundation revision recomputed');
  let stale=false;try{build(levels,objects,'P2',{projectSHA256:'P1'})}catch{stale=true}
  ok(stale,'stale project rejected');
  const duplicateLevel={...levels[0],id:'B-ambiguous'};
  ok(build([...levels,duplicateLevel],objects,'P1').rows.find(r=>r.upperId==='C1').sameLevelFoundationReview===undefined,'ambiguous lowest level not inferred');
  return {knownOverlapM2:f('F').boundsOverlapM2,revisionOverlapM2:after.boundsOverlapM2,gapM:f('F-gap').zGapM,disjointM2:f('F-disjoint').boundsOverlapM2,unknownM2:f('F-missing').boundsOverlapM2,missingLowerIds:u.unavailableLowerGeometryIds};
}
test('missing lower bounds and same-lowest-level foundation audit',()=>runMissingBoundsAndFoundationChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runConcaveFillEvidenceChecks(build,ok){
 const levels=[{id:'L',buildingId:'S',elevation:-2,height:2},{id:'U',buildingId:'S',elevation:0,height:3}];
 const upper={objectId:'UP',levelId:'U',category:'column',phase:'new',dependencySHA256:'upper-r1',boundsM:{min:[0,0,0],max:[2,2,3]}};
 const member={objectId:'LOW',levelId:'L',category:'wall',phase:'new',dependencySHA256:'lower-r1',boundsM:{min:[0,0,-2],max:[2,2,0]}};
 const frame={id:'F',levelId:'L',elevationM:-2,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const frag=(id,startM,endM)=>({id,source:'Synthetic '+id,startM,endM});
 const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[frag('A',[0,0],[2,0])],sideB:[frag('B',[0,1],[2,1])]};
 const packet={projectSHA256:'r1',unmappedWallFaces:{projectSHA256:'r1',frames:[frame],pairs:[pair]}};
 const witness=build(levels,[upper,member],'r1',packet).sourceWallMappingProposals[0].witnessKey;
 const ringM=[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2],[0,0]];
 const fill={id:'F1',pairId:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,pairWitnessKey:witness,nativeEntityId:'fill1',validationSHA256:'c'.repeat(64),ringM};
 const run=(f,u=upper,m=member)=>build(levels,[u,m],'r1',{...packet,unmappedWallFaces:{...packet.unmappedWallFaces,solidFills:f?[f]:[]}}).rows.find(r=>r.upperId==='UP');
 const row=run(fill),c=row.sourceSolidFillChecks[0],near=(a,b)=>typeof a==='number'&&Math.abs(a-b)<1e-10;
 ok(c.evidenceStatus==='fill-only'&&c.outlineCorrelation===null&&near(c.intersectionM2,3),'concave fill without member outline');
 let ref=0;for(let i=0;i<200;i++)for(let j=0;j<200;j++)if(i<100||j<100)ref+=.0001;
 ok(Math.abs(ref-c.intersectionM2)<1e-9&&near(row.sourceSolidFillProjectedUnionM2,3),'independent grid integral for L shape');
 const notch={...upper,boundsM:{min:[1,1,0],max:[2,2,3]}};
 const disjoint=run(fill,notch).sourceSolidFillChecks[0];
 ok(disjoint.evidenceStatus==='checked-disjoint'&&disjoint.intersectionM2===0,'notch exterior not bridged');
 const small={...upper,boundsM:{min:[.5,.5,0],max:[1.5,1.5,3]}};
 ok(near(run(fill,small).sourceSolidFillProjectedUnionM2,.75),'analytic partial concave overlap');
 ok(near(run({...fill,ringM:ringM.slice().reverse()}).sourceSolidFillProjectedUnionM2,3),'reversed concave ring');
 const outline={objectId:'LOW',dependencySHA256:member.dependencySHA256,nativeEntityId:'outline1',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,validationSHA256:'d'.repeat(64),reviewSource:'synthetic independent outline review',ringM:ringM.slice().reverse()};
 const correlated=run({...fill,memberOutline:outline}).sourceSolidFillChecks[0];
 ok(correlated.evidenceStatus==='outline-correlated'&&near(correlated.intersectionM2,3)&&!correlated.outlineCorrelation.objectMappingConfirmed,'separate declared outline correlation only');
 ok([row,c,correlated].every(v=>!v.solverEligible&&!v.physicalTransferVerified),'no physical transfer');
 for(const geometryKind of ['curved','multi-loop']){
   const {ringM:ignored,...meta}=fill;const unsupported=run({...meta,geometryKind}),q=unsupported.sourceSolidFillChecks[0];
   ok(q.evidenceStatus==='unsupported'&&q.intersectionM2===null&&unsupported.sourceSolidFillProjectedUnionM2===null&&unsupported.sourceSolidFillCoverageIncomplete&&unsupported.sourceSolidFillUnsupportedPairIds[0]==='P','unsupported '+geometryKind+' not zero');
 }
 ok(run(null).sourceSolidFillProjectedUnionM2===null,'unavailable fill stays unknown');
 ok(run(fill,{...upper,boundsM:null}).sourceSolidFillChecks[0].evidenceStatus==='unavailable','missing upper geometry stays unknown');
 const rejects=(f,m=member)=>{let rejected=false;try{run(f,upper,m)}catch{rejected=true}return rejected};
 ok(rejects({...fill,memberOutline:{...outline,dependencySHA256:'stale'}}),'stale outline rejected');
 ok(rejects({...fill,memberOutline:outline},{...member,dependencySHA256:'r2'}),'changed lower member rejects old outline');
 ok(rejects({...fill,memberOutline:{...outline,nativeEntityId:fill.nativeEntityId}}),'same fill cannot serve as outline');
 ok(rejects({...fill,memberOutline:{...outline,ringM:[[0,0],[2,0],[2,2],[0,2],[0,0]]}}),'different closed outline not correlated');
 ok(rejects({...fill,geometryKind:'curved'}),'unsupported proxy rejected');
 ok(rejects({...fill,ringM:[[0,0],[2,2],[0,2],[2,0],[0,0]]}),'self-crossing rejected');
 ok(rejects({...fill,ringM:[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2],[0,1],[0,0]]}),'degenerate corner rejected');
 return {fillOnlyM2:c.intersectionM2,referenceGridM2:ref,notchM2:disjoint.intersectionM2,partialM2:run(fill,small).sourceSolidFillProjectedUnionM2,correlatedM2:correlated.intersectionM2};
}
test('concave source fill, independent outline correlation, and unsupported evidence',()=>runConcaveFillEvidenceChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runIndependentFillChecks(build,ok){
 const levels=[{id:'L',buildingId:'A',elevation:-2,height:2},{id:'U',buildingId:'A',elevation:0,height:3}];
 const upper={objectId:'U1',levelId:'U',category:'column',phase:'new',dependencySHA256:'u1',boundsM:{min:[0,0,0],max:[2,2,3]}};
 const frame={id:'F',levelId:'L',elevationM:-2,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const source={projectSHA256:'r1',frames:[frame],pairs:[]};
 const fill=(id,ringM)=>({id,frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,nativeEntityId:'synthetic-'+id,validationSHA256:'c'.repeat(64),ringM});
 const a=fill('a',[[0,0],[2,0],[0,2],[0,0]]);
 const b=fill('b',[[0,0],[2,0],[2,2],[0,0]]);
 const run=(fs,o=upper,s=source)=>build(levels,[o],'r1',{projectSHA256:'r1',unmappedWallFaces:{...s,solidFills:fs}}).rows[0];
 const near=(x,y)=>typeof x==='number'&&Math.abs(x-y)<1e-10;
 const row=run([a,b]);
 ok(near(row.sourceSolidFillKnownUnionM2,3),'independent oblique triangle union');
 ok(row.sourceSolidFillChecks.every(c=>near(c.intersectionM2,2)&&c.pairId===null),'two separately pinned native fills');
 ok(row.sourceSolidFillProjectedUnionM2===null&&!row.sourceSolidFillFullSourceCoverageKnown&&row.sourceSolidFillSuppliedStatus==='supplied-subset-overlap','known subset not full source');
 ok(row.sourceSolidFillIndependentIds.length===2&&row.sourceSolidFillCoverageIncomplete,'independent evidence retained');
 ok(row.sourceSolidFillChecks.every(c=>!c.nativeValidationReplay&&!c.solverEligible&&!c.physicalTransferVerified),'no admission');
 const shifted=run([a,b],{...upper,boundsM:{min:[3,3,0],max:[4,4,3]}});
 ok(shifted.sourceSolidFillKnownUnionM2===0&&shifted.sourceSolidFillProjectedUnionM2===null&&shifted.sourceSolidFillSuppliedStatus==='supplied-subset-disjoint','subset disjoint not full source disjoint');
 const frag=(id,startM,endM)=>({id,source:'Synthetic '+id,startM,endM});
 const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[frag('x',[0,0],[2,0])],sideB:[frag('y',[0,1],[2,1])]};
 const pairedSource={...source,pairs:[pair]};
 const witness=build(levels,[upper],'r1',{projectSHA256:'r1',unmappedWallFaces:pairedSource}).sourceWallMappingProposals[0].witnessKey;
 const bind=f=>({...f,pairId:'P',pairWitnessKey:witness});
 const multi=run([bind(a),bind(b)],upper,pairedSource);
 ok(near(multi.sourceSolidFillProjectedUnionM2,3)&&multi.sourceSolidFillChecks.length===2,'multiple distinct fills for same pair');
 ok(!multi.sourceSolidFillFullSourceCoverageKnown,'paired union not source census');
 const partial=run([a],upper,pairedSource);
 ok(partial.sourceSolidFillMissingPairIds[0]==='P'&&partial.sourceSolidFillProjectedUnionM2===null,'independent fill not substitute for missing pair');
 const unsupported=run([a,{...b,geometryKind:'curved',ringM:undefined}].map(f=>Object.fromEntries(Object.entries(f).filter(([k,v])=>v!==undefined))));
 ok(unsupported.sourceSolidFillUnsupportedIds[0]==='b'&&near(unsupported.sourceSolidFillKnownUnionM2,2)&&unsupported.sourceSolidFillSuppliedStatus==='incomplete','unsupported native fill preserved');
 const rejects=(f,label)=>{let rejected=false;try{f()}catch(e){rejected=true}ok(rejected,label)};
 rejects(()=>run([a,{...b,nativeEntityId:a.nativeEntityId}]),'duplicate native entity');
 rejects(()=>run([a,{...b,id:a.id}]),'duplicate fill ID');
 rejects(()=>run([{...a,frameSHA256:'d'.repeat(64)}]),'stale independent frame');
 rejects(()=>run([{...a,sourceSHA256:'d'.repeat(64)}]),'stale independent source');
 rejects(()=>run([{...a,frameId:'missing'}]),'missing independent frame');
 rejects(()=>run([{...a,pairWitnessKey:'fake'}]),'no invented pair witness');
 rejects(()=>run([{...bind(a),pairWitnessKey:'old'}],upper,pairedSource),'stale paired witness');
 rejects(()=>run(Array.from({length:65},(_,i)=>fill('n'+i,a.ringM))),'input budget');
 const concave=fill('c',[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2],[0,0]]);
 ok(near(run([concave]).sourceSolidFillKnownUnionM2,3),'independent concave union');
 const revision=run([a,b],{...upper,dependencySHA256:'u2',boundsM:{min:[0,0,0],max:[1,1,3]}});
 ok(near(revision.sourceSolidFillKnownUnionM2,1),'revised upper footprint recomputed');
 return {independentUnionM2:row.sourceSolidFillKnownUnionM2,pairedUnionM2:multi.sourceSolidFillProjectedUnionM2,disjointKnownM2:shifted.sourceSolidFillKnownUnionM2,disjointFullM2:shifted.sourceSolidFillProjectedUnionM2,revisionM2:revision.sourceSolidFillKnownUnionM2};
}
test('independent native fills and multiple fills per source pair',()=>runIndependentFillChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runDiagnosticScopeChecks(build,ok){
 const levels=[{id:'L',buildingId:'A',elevation:-2,height:2},{id:'U',buildingId:'A',elevation:0,height:3},{id:'T',buildingId:'A',elevation:3,height:3}];
 const obj=(id,levelId,category,min,max,phase='new')=>({objectId:id,levelId,category,phase,source:'bim',dependencySHA256:'rev-'+id,boundsM:{min,max}});
 const objects=[obj('W','L','wall',[0,0,-2],[2,1,0]),obj('A','U','column',[0,0,0],[1,1,3]),
   obj('B','U','column',[4,0,0],[5,1,3]),obj('C','T','beam',[0,0,3],[1,1,4]),
   obj('F','L','foundation',[0,0,-3],[2,2,-2]),obj('D','U','wall',[0,0,0],[1,1,3],'demolished')];
 const frame=(id,levelId,elevationM)=>({id,levelId,elevationM,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'});
 const frames=[frame('FL','L',-2),frame('FU','U',0)];
 const fill=(id,f)=>({id,frameId:f.id,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,nativeEntityId:'synthetic-'+id,validationSHA256:'c'.repeat(64),ringM:[[0,0],[2,0],[2,1],[0,1],[0,0]]});
 const packet={projectSHA256:'r1',unmappedWallFaces:{projectSHA256:'r1',frames,pairs:[],solidFills:frames.map((f,i)=>fill('fill'+i,f))}};
 const full=build(levels,objects,'r1',packet);
 const narrow=build(levels,objects,'r1',{...packet,diagnosticUpperIds:['A']});
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 ok(eq(full.diagnosticScope.eligibleUpperIds,['W','A','B','C']),'full eligible denominator excludes demolished and foundation upper');
 ok(eq(full.diagnosticScope.requestedUpperIds,full.diagnosticScope.eligibleUpperIds),'default full scope');
 ok(full.diagnosticScope.allEligibleUpperObjectsRequested,'default all requested');
 ok(eq(narrow.diagnosticScope.omittedUpperIds,['W','B','C']),'omitted upper IDs retained');
 ok(narrow.diagnosticScope.mode==='explicit-upper-selection'&&!narrow.diagnosticScope.allEligibleUpperObjectsRequested,'explicit partial scope');
 ok(narrow.coverageIncomplete&&narrow.rows.length===1,'partial cannot claim complete coverage');
 ok(eq(narrow.rows[0],full.rows.find(r=>r.upperId==='A')),'selected projection unchanged, lower inventory retained');
 ok(narrow.rows[0].sourceSolidFillKnownUnionM2===1,'independent unit-square intersection');
 ok(eq(narrow.sourceFrameManifest,full.sourceFrameManifest)&&eq(narrow.sourceSolidFillWitnesses,full.sourceSolidFillWitnesses),'all supplied source witnesses survive narrow diagnostic');
 ok(eq(narrow.diagnosticScope.suppliedWitnessInventory,full.diagnosticScope.suppliedWitnessInventory),'same supplied witness inventory');
 ok(eq(narrow.diagnosticScope.suppliedWitnessInventory.sourceSolidFillIds,['fill0','fill1']),'out-of-scope witness identity retained');
 ok(!narrow.diagnosticScope.suppliedWitnessInventory.nativeSourceCensusVerified,'supplied inventory not native census');
 ok(!narrow.wholeBuildingVerified&&!narrow.rows[0].physicalTransferVerified&&!narrow.rows[0].solverEligible&&narrow.rows[0].candidates.every(c=>!c.solverEligible),'no physical admission');
 const all=build(levels,objects,'r1',{...packet,diagnosticUpperIds:['W','A','B','C']});
 ok(all.diagnosticScope.allEligibleUpperObjectsRequested&&eq(all.rows,full.rows),'explicit complete selection same row results');
 const plainPacket={projectSHA256:'r1'};
 ok(!build(levels,objects,'r1',plainPacket).coverageIncomplete,'clean unscoped model has complete computational coverage');
 ok(build(levels,objects,'r1',{...plainPacket,diagnosticUpperIds:['A']}).coverageIncomplete,'scope omission alone marks incomplete');
 const rejects=fn=>{try{fn();return false}catch(e){return e instanceof RangeError}};
 for(const ids of [[],['missing'],['D'],['F'],['A','A'],null])ok(rejects(()=>build(levels,objects,'r1',{...packet,diagnosticUpperIds:ids})),'invalid diagnostic selection '+JSON.stringify(ids));
 const bad=JSON.parse(JSON.stringify(packet));bad.unmappedWallFaces.solidFills[1].frameSHA256='d'.repeat(64);
 ok(rejects(()=>build(levels,objects,'r1',{...bad,diagnosticUpperIds:['A']})),'out-of-scope stale witness still rejected');
 ok(rejects(()=>build(levels,objects,'r2',{...packet,diagnosticUpperIds:['A']})),'stale project rejected');
 return {eligible:full.rows.length,selected:narrow.rows.length,omitted:narrow.diagnosticScope.omittedUpperIds,sourceFills:narrow.sourceSolidFillWitnesses.length,areaM2:narrow.rows[0].sourceSolidFillKnownUnionM2};
}
test('explicit diagnostic scope retains full supplied source inventory and omitted objects',()=>runDiagnosticScopeChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runLowerColumnContinuityChecks(build,ok){
  const levels=[{id:'L',buildingId:'A',elevation:-3,height:3},{id:'G',buildingId:'A',elevation:0,height:3},{id:'U',buildingId:'A',elevation:3,height:3}];
  const obj=(objectId,levelId,category,min,max,extra={})=>({objectId,levelId,category,phase:'new',dependencySHA256:'rev-'+objectId,boundsM:{min,max},...extra});
  const upper=obj('C','G','column',[1,.25,0],[2,.75,3],{analysisId:null});
  const other=obj('G2','G','column',[10,0,0],[11,1,3],{analysisId:'a-G2'});
  const top=obj('U2','U','column',[10,0,3],[11,1,6]);
  const wall=obj('W','L','wall',[0,0,-3],[4,1,0],{analysisId:null,sourceExcluded:true});
  const frame={id:'F',levelId:'L',elevationM:-3,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const frag=(id,y)=>({id,source:'Independent synthetic face '+id,startM:[0,y],endM:[4,y]});
  const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[frag('a',0)],sideB:[frag('b',1)]};
  const packet={projectSHA256:'r1',unmappedWallFaces:{projectSHA256:'r1',frames:[frame],pairs:[pair]}};
  const run=(objects=[upper,other,top],p=packet,rev='r1')=>build(levels,objects,rev,p);
  const row=(r,id='C')=>r.rows.find(x=>x.upperId===id);
  const diag=r=>row(r).columnContinuationReview;
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const initial=run(),d=diag(initial);
  ok(!!d,'explicit lower column diagnostic required');
  const independent=Math.max(0,Math.min(2,4)-Math.max(1,0))*Math.max(0,Math.min(.75,1)-Math.max(.25,0));
  ok(independent===.5&&d.sourceWallProjectedUnionM2===independent,'analytic strip intersection');
  ok(d.lowerColumnInventoryStatus==='no-live-lower-column'&&d.lowerColumnIds.length===0,'absent column distinct from wall projection');
  ok(d.sourceOnlyWallPairIds[0]==='P'&&d.sourceWallProjectionStatus==='overlap-geometry-only','source-only pair retained');
  ok(!d.expectedLowerColumnVerified&&!d.physicalTransferVerified&&!d.solverEligible,'missing inventory not physics');
  ok(row(initial).candidateCount===0&&d.mappedWallFaceUnionM2===null,'no invented wall object');
  const mappedPacket={...packet,wallPairs:[{objectId:'W',dependencySHA256:'rev-W',axis:'X',sideA:[frag('wa',0)],sideB:[frag('wb',1)]}]};
  const mapped=diag(run([upper,other,top,wall],mappedPacket));
  ok(mapped.lowerColumnInventoryStatus==='no-live-lower-column'&&mapped.sourceOnlyWallPairIds.length===0,'current wall is not a lower column');
  ok(mapped.mappedWallFaceUnionM2===independent&&mapped.sourceWallProjectedUnionM2===independent,'separate wall witnesses not summed');
  ok(mapped.mappedWallFaceEvidence[0].objectId==='W'&&!mapped.solverEligible,'source-excluded wall remains ineligible');
  const transfer={upperId:'C',lowerId:'W',upperDependencySHA256:'rev-C',lowerDependencySHA256:'rev-W',status:'provisional'};
  const partial=diag(run([upper,other,top,wall],{...mappedPacket,transfers:[transfer]}));
  ok(partial.transferDeclarations[0].status==='provisional'&&partial.transferDeclarations[0].missing.length===5,'missing physical evidence explicit');
  const confirmed={...transfer,status:'confirmed'};
  const rejects=fn=>{try{fn();return false}catch{return true}};
  ok(rejects(()=>run([upper,other,top,wall],{...mappedPacket,transfers:[confirmed]})),'incomplete confirmed declaration rejected');
  for(const k of ['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'])confirmed[k]='Independent synthetic declaration';
  const declared=diag(run([upper,other,top,wall],{...mappedPacket,transfers:[confirmed]}));
  ok(declared.transferDeclarations[0].status==='confirmed'&&declared.transferDeclarations[0].missing.length===0,'explicit confirmed declaration distinct');
  ok(!declared.physicalTransferVerified&&!declared.solverEligible,'declaration cannot approve actual support');
  const offset=obj('LC','L','column',[7,0,-3],[8,1,0],{analysisId:null});
  const checked=diag(run([upper,other,top,offset]));
  ok(checked.lowerColumnInventoryStatus==='live-lower-columns-present'&&checked.lowerColumnIds[0]==='LC','offset lower column present');
  ok(checked.columnGeometryStatus==='checked-no-axis-or-overlap-candidate'&&checked.geometricColumnCandidateIds.length===0,'disjoint lower column not missing inventory');
  ok(checked.lowerColumnAnalysisMappings[0].status==='unmapped','actual mapping gap preserved');
  const aligned={...offset,boundsM:{min:[1,.25,-3],max:[2,.75,0]},analysisId:'a-LC'};
  const candidate=diag(run([upper,other,top,aligned]));
  ok(candidate.columnGeometryStatus==='axis-or-overlap-candidate'&&candidate.geometricColumnCandidateIds[0]==='LC','positive overlap candidate');
  ok(candidate.lowerColumnAnalysisMappings[0].status==='mapped'&&!candidate.solverEligible,'mapped not automatically verified support');
  const unknown=diag(run([upper,other,top,{...offset,boundsM:null}]));
  ok(unknown.columnGeometryStatus==='coverage-incomplete'&&unknown.lowerColumnInventoryStatus==='live-lower-columns-present','unknown column bounds not disjoint');
  const moved={...upper,dependencySHA256:'rev2-C',boundsM:{min:[5,.25,0],max:[6,.75,3]}};
  const packet2={...packet,projectSHA256:'r2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'r2'}};
  ok(rejects(()=>run([moved,other,top],packet,'r2')),'stale source version rejected');
  const changed=run([moved,other,top],packet2,'r2');
  ok(diag(changed).sourceWallProjectedUnionM2===0&&diag(changed).sourceWallProjectionStatus==='no-positive-area-overlap','explicit offset zero');
  ok(eq(row(initial,'U2'),row(changed,'U2')),'unaffected level row identical');
  const missingBounds=diag(run([{...upper,boundsM:null},other,top]));
  ok(missingBounds.sourceWallProjectedUnionM2===null&&missingBounds.sourceWallProjectionStatus==='upper-footprint-unavailable','unknown upper geometry not zero');
  const none=diag(run([upper,other,top],null));
  ok(none.sourceWallProjectedUnionM2===null&&none.sourceWallProjectionStatus==='no-source-packet','absent source not checked zero');
  const lowest=row(run([upper,other,top,offset]),'LC').columnContinuationReview;
  ok(!lowest.lowerLevelResolved&&lowest.lowerColumnInventoryStatus==='lower-level-unresolved','lowest level distinct');
  ok([d,mapped,partial,declared,checked,candidate,unknown,diag(changed),missingBounds,none,lowest].every(x=>!x.physicalTransferVerified&&!x.solverEligible),'no diagnostic grants solver entry');
  return {independentM2:independent,initialM2:d.sourceWallProjectedUnionM2,offsetM2:diag(changed).sourceWallProjectedUnionM2,unknownM2:missingBounds.sourceWallProjectedUnionM2,unaffectedLevel:true,confirmedDeclarationSeparate:true};
}
test('lower column continuity separates live inventory, source wall area and declared transfer',()=>runLowerColumnContinuityChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runLowerSupportEvidenceChecks(build,ok){
  const levels=[{id:'L',buildingId:'B',elevation:-2,height:2},{id:'U',buildingId:'B',elevation:0,height:3}];
  const obj=(id,category,min,max)=>({objectId:id,levelId:id==='C'?'U':'L',category,phase:'new',source:'bim',dependencySHA256:'rev-'+id,boundsM:{min,max}});
  const column=obj('C','column',[0,0,0],[4,2,3]),w=obj('W','wall',[0,0,-2],[1,2,0]),slab=obj('S','slab',[0,0,-.2],[2,2,0]),slab2=obj('T','slab',[1,0,-.2],[3,2,0]),beam=obj('B1','beam',[8,0,-.3],[9,1,0]);
  const frame={id:'F',levelId:'L',elevationM:-2,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
  const f=(id,y)=>({id,source:'Synthetic fragment '+id,startM:[3,y],endM:[4,y]});
  const pair={id:'P',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,axis:'X',sideA:[f('a',0)],sideB:[f('b',1)]};
  const packet={projectSHA256:'r1',diagnosticUpperIds:['C'],unmappedWallFaces:{projectSHA256:'r1',frames:[frame],pairs:[pair]}};
  const run=(o=[column,w,slab,slab2,beam],p=packet,rev='r1')=>build(levels,o,rev,p).rows[0];
  const row=run(),review=row.columnContinuationReview.lowerSupportEvidence,n=review.nativeSupportProjections;
  let wallArea=0,slabArea=0,stripArea=0;for(let x=.125;x<4;x+=.25)for(let y=.125;y<2;y+=.25){if(x<1)wallArea+=.0625;if(x<3)slabArea+=.0625;if(x>3&&y<1)stripArea+=.0625}
  ok(n.wall.projectedUnionM2===wallArea&&wallArea===2,'native wall area');
  ok(n.slab.projectedUnionM2===slabArea&&slabArea===6,'overlapping slab union not sum');
  ok(n.beam.projectedUnionM2===0&&n.beam.checks[0].status==='checked-disjoint','disjoint beam');
  ok(review.sourceOnlyProjectedUnionM2===stripArea&&stripArea===1,'independent source strip');
  ok(review.unrepresentedWallPairCount===1&&review.unrepresentedWallPairIds[0]==='P','source-only identity');
  ok(review.sourceWallChecks[0].sourceFrameId==='F'&&review.sourceWallChecks[0].frameSHA256===frame.frameSHA256,'source frame retained');
  ok(n.wall.checks[0].missingPhysicalSources.length===5&&n.wall.checks[0].zGapM===0,'explicit physical gaps');
  ok(!review.solverEligible&&!review.nativeSourceCensusVerified&&Object.values(n).every(v=>!v.solverEligible),'no inferred support');
  const unknown=run([column,w,{...slab,boundsM:null},slab2,beam]).columnContinuationReview.lowerSupportEvidence.nativeSupportProjections.slab;
  ok(unknown.projectedUnionM2===null&&unknown.unknownIds[0]==='S'&&unknown.coverageIncomplete,'unknown not zero');
  const missing=run([column,w,beam]).columnContinuationReview.lowerSupportEvidence.nativeSupportProjections.slab;
  ok(missing.inventoryCount===0&&missing.projectedUnionM2===null,'missing not disjoint');
  const changed={...column,dependencySHA256:'rev2-C',boundsM:{min:[0,0,0],max:[3.5,2,3]}};
  const next={...packet,projectSHA256:'r2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'r2'}};
  const after=run([changed,w,slab,slab2,beam],next,'r2').columnContinuationReview.lowerSupportEvidence;
  ok(after.sourceOnlyProjectedUnionM2===.5&&after.nativeSupportProjections.slab.projectedUnionM2===6,'revision isolation');
  let rejected=false;try{run([changed,w,slab,slab2,beam],packet,'r2')}catch{rejected=true}ok(rejected,'stale source refused');
  const overlap=run([column,w,slab,slab2,beam,obj('W2','wall',[3,0,-2],[4,1,0])]).columnContinuationReview.lowerSupportEvidence;
  ok(overlap.unrepresentedWallPairCount===0&&overlap.uncertainWallPairIds[0]==='P'&&overlap.sourceOnlyProjectedUnionM2===null,'unconfirmed current wall mapping');
  return {wallArea,slabArea,stripArea,revisedStripArea:after.sourceOnlyProjectedUnionM2};
}
test('lower support evidence separates native projection, source strips, unknown and disjoint',()=>runLowerSupportEvidenceChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runBuildingEnvelopeChecks(build,ok){
 const levels=[{id:'L',buildingId:'B',elevation:-4,height:4},{id:'U',buildingId:'B',elevation:0,height:4},{id:'V',buildingId:'B',elevation:4,height:4},{id:'W',buildingId:'B',elevation:8,height:4}];
 const column={objectId:'C',category:'column',levelId:'U',phase:'new',dependencySHA256:'c1',boundsM:{min:[0,0,0],max:[1,1,4]}};
 const top={...column,objectId:'T',levelId:'V',dependencySHA256:'t1',boundsM:{min:[0,0,4],max:[1,1,8]}};
 const independent={...column,objectId:'X',levelId:'W',dependencySHA256:'x1',boundsM:{min:[0,0,8],max:[1,1,12]}};
 const frame={id:'F',levelId:'L',elevationM:-4,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const e={id:'E',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,nativeEntityId:'synthetic-outline',validationSHA256:'c'.repeat(64),
   ringM:[[0,0],[3,0],[3,3],[0,3],[0,0]],localToGlobal:{cos:0,sin:1,translationM:[.125,-1],source:'Synthetic exact rotation and translation'},translationUncertaintyM:.25};
 const packet=(v=e,rev='r1')=>({projectSHA256:rev,diagnosticUpperIds:['C','X'],unmappedWallFaces:{projectSHA256:rev,frames:[frame],pairs:[],buildingEnvelopes:[v]}});
 const run=(v=e,o=column,rev='r1')=>build(levels,[o,top,independent],rev,packet(v,rev));
 const diag=r=>r.rows.find(x=>x.upperId==='C').columnContinuationReview.lowerSupportEvidence;
 const check=r=>diag(r).buildingEnvelopeProjection.checks[0];
 const base=run(),a=check(base);
 // Independent interval reference: rotated outline is [-2.875,.125] x [-1,2].
 // For a uniform x translation in [-.25,.25], actual intersection spans [0,.375] m2.
 const exact=dx=>Math.max(0,Math.min(1,.125+dx)-Math.max(0,-2.875+dx));
 ok(a.nominalM2===exact(0)&&a.nominalM2===.125,'rotated near-edge area');
 ok(a.lowerM2===0&&a.upperM2===.5625,'conservative translation bounds');
 for(let k=-4;k<=4;k++)ok(a.lowerM2<=exact(k/16)&&exact(k/16)<=a.upperM2,'independent translation bound');
 ok(a.uncertaintyStatus==='edge-uncertain'&&a.nominalStatus==='overlap-geometry-only','edge ambiguity');
 ok(a.sourceOnly&&a.frameSHA256===frame.frameSHA256&&a.localToGlobal.sin===1&&a.elevationM===-4,'source and frame trace');
 ok(!a.physicalTransferVerified&&!a.solverEligible&&!a.nativeValidationReplay,'no physical support');
 ok(diag(base).nativeSupportProjections.slab.projectedUnionM2===null&&!diag(base).solverEligible,'not a slab');
 const disjoint=check(run({...e,localToGlobal:{...e.localToGlobal,translationM:[-1,-1]}}));
 ok(disjoint.nominalM2===0&&disjoint.upperM2===0&&disjoint.uncertaintyStatus==='bounded-disjoint','checked disjoint');
 const unknown=check(run({...e,localToGlobal:null}));
 ok(unknown.nominalM2===null&&unknown.uncertaintyStatus==='unknown','missing transform not zero');
 ok(check(run({...e,ringM:null})).nominalM2===null,'missing ring not zero');
 const noUncertainty=check(run({...e,translationUncertaintyM:null}));
 ok(noUncertainty.nominalM2===.125&&noUncertainty.upperM2===null,'unknown uncertainty not zero');
 const precise=check(run({...e,translationUncertaintyM:0}));
 ok(precise.lowerM2===.125&&precise.upperM2===.125&&precise.uncertaintyStatus==='bounded-positive-overlap','explicit zero uncertainty');
 const newColumn={...column,dependencySHA256:'c2',boundsM:{min:[.5,0,0],max:[1,1,4]}};
 const changed=run(e,newColumn,'r2'),b=check(changed);
 ok(b.nominalM2===0&&b.upperM2===0,'revision recomputation');
 const topRow=r=>r.rows.find(x=>x.upperId==='X');
 ok(JSON.stringify(topRow(base))===JSON.stringify(topRow(changed)),'unaffected level beyond revised adjacency');
 const reject=(v,o=column,rev='r1',p=packet(v))=>{try{build(levels,[o,top,independent],rev,p);return false}catch{return true}};
 ok(reject({...e,frameSHA256:'d'.repeat(64)}),'stale frame');
 ok(reject({...e,sourceSHA256:'d'.repeat(64)}),'stale source');
 ok(reject({...e,localToGlobal:{...e.localToGlobal,cos:1}}),'nonrigid transform');
 ok(reject({...e,translationUncertaintyM:-.1}),'negative uncertainty');
 ok(reject(e,newColumn,'r2'),'stale project');
 ok(reject({...e,ringM:[[0,0],[2,2],[0,2],[2,0],[0,0]]}),'self-crossing ring');
 return {nominalM2:a.nominalM2,lowerM2:a.lowerM2,upperM2:a.upperM2,actualTranslationMaximumM2:exact(.25),revisedM2:b.nominalM2,disjointM2:disjoint.nominalM2,unknownM2:unknown.nominalM2};
}
test('source envelope remains separate from physical supports with explicit frame and edge uncertainty',()=>runBuildingEnvelopeChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));


function runMultiStoreyProjectionChecks(build,ok){
  const levels=[{id:'B',buildingId:'S',elevation:-4,height:4},{id:'M',buildingId:'S',elevation:0,height:4},{id:'U',buildingId:'S',elevation:4,height:4},{id:'X',buildingId:'T',elevation:0,height:4}];
  const column={objectId:'C',category:'column',levelId:'U',phase:'new',dependencySHA256:'c1',boundsM:{min:[0,0,4],max:[4,4,8]}};
  const basement={objectId:'W',category:'wall',levelId:'B',phase:'new',dependencySHA256:'w1',boundsM:{min:[0,0,-4],max:[1,2,0]}};
  const foreign={...basement,objectId:'F',levelId:'X',dependencySHA256:'f1'};
  const frame=(id,levelId,elevationM,tag)=>({id,levelId,elevationM,sourceSHA256:tag.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'});
  const fm=frame('FM','M',0,'a'),fb=frame('FB','B',-4,'d');
  const fragment=(id,a,b,y)=>({id,source:'Synthetic public face '+id,startM:[a,y],endM:[b,y]});
  const pair={id:'P',frameId:fm.id,sourceSHA256:fm.sourceSHA256,frameSHA256:fm.frameSHA256,axis:'X',
    sideA:[fragment('p1',0,4,0)],sideB:[fragment('p2',0,1,1),fragment('p3',3,4,1)]};
  const fill=(id,f,ringM)=>({id,pairId:null,frameId:f.id,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,
    nativeEntityId:'synthetic-'+id,validationSHA256:'c'.repeat(64),ringM});
  const l=fill('L',fm,[[0,0],[4,0],[4,1],[1,1],[1,3],[0,3],[0,0]]);
  const t=fill('T',fm,[[2,0],[3,0],[3,3],[2,3],[2,0]]);
  const z=fill('Z',fb,[[0,0],[1,0],[1,2],[0,2],[0,0]]);
  const packet={projectSHA256:'r1',diagnosticUpperIds:['C'],unmappedWallFaces:{projectSHA256:'r1',frames:[fm,fb],pairs:[pair],solidFills:[l,t,z],multiStoreyProjectionUpperIds:['C']}};
  const run=(p=packet,o=[column,basement,foreign],ls=levels)=>build(ls,o,'r1',p);
  const row=r=>r.rows[0], review=r=>row(r).sourceOnlyMultiStoreyProjection;
  const base=run(),a=review(base),m=a.levels[0],b=a.levels[1];
  let independentL=0,independentUnion=0,independentPairs=0;
  for(let i=0;i<16;i++)for(let j=0;j<16;j++){const x=(i+.5)/4,y=(j+.5)/4,insideL=y<1||x<1&&y<3,insideT=x>2&&x<3&&y<3;
    if(insideL)independentL+=1/16;if(insideL||insideT)independentUnion+=1/16;if(y<1&&(x<1||x>3))independentPairs+=1/16;}
  ok(a.levels.map(q=>q.levelId).join(',')==='M,B'&&a.levelChainStatus==='ordered-lower-levels-reviewed','same building lower levels only');
  ok(Math.abs(m.nativeFillKnownUnionM2-independentUnion)<1e-9&&independentUnion===8,'independent union of L and T fills');
  ok(m.pairedFaceKnownUnionM2===independentPairs&&independentPairs===2,'interrupted paired faces kept separate');
  ok(m.liveMemberInventoryStatus==='no-live-member'&&m.unmatchedPairIds[0]==='P','intermediate missing member');
  ok(m.independentNativeFillIds.join(',')==='L,T'&&m.missingFillPairIds[0]==='P','independent fills not paired face confirmation');
  ok(b.nativeFillKnownUnionM2===2&&b.pairedFaceKnownUnionM2===null&&b.liveMemberInventoryStatus==='geometry-candidate-present','basement witness does not bridge missing intermediate');
  ok(m.sourceFrames[0].frameSHA256===fm.frameSHA256&&b.sourceFrames[0].sourceSHA256===fb.sourceSHA256&&b.relativeDepthM===8,'frame and elevation trace');
  ok([a,m,b].every(q=>q.completeNativeSourceCoverageM2===null&&!q.nativeSourceCensusVerified&&!q.physicalTransferVerified&&!q.solverEligible),'unknown census and no physical approval');
  const removed={...packet,unmappedWallFaces:{...packet.unmappedWallFaces,solidFills:[l,z]}};
  const changed=run(removed),c=review(changed);
  ok(Math.abs(c.levels[0].nativeFillKnownUnionM2-independentL)<1e-9&&independentL===6,'delete fill recomputes subset only');
  ok(c.levels[0].pairedFaceKnownUnionM2===m.pairedFaceKnownUnionM2&&c.levels[0].liveMemberInventoryStatus===m.liveMemberInventoryStatus,'pair and model unchanged');
  ok(JSON.stringify(c.levels[1])===JSON.stringify(b)&&row(changed).solverEligible===row(base).solverEligible&&!c.solverEligible,'unrelated basement and solver gate unchanged');
  const absent=review(run({...packet,unmappedWallFaces:{...packet.unmappedWallFaces,solidFills:[]}}));
  ok(absent.levels[0].nativeFillKnownUnionM2===null&&absent.levels[1].nativeFillKnownUnionM2===null,'missing source fills not zero');
  const unknown=review(run(packet,[column,{...basement,boundsM:null},foreign]));
  ok(unknown.levels[1].liveMemberInventoryStatus==='coverage-incomplete','unknown model bounds not disjoint');
  const ambiguous=review(run(packet,undefined,[...levels,{id:'M2',buildingId:'S',elevation:0,height:4}]));
  ok(!ambiguous.levels.length&&ambiguous.levelChainStatus==='ambiguous-level-order'&&ambiguous.unvisitedLowerLevelIds.includes('B'),'no leap across ambiguous intermediate');
  const legacy=JSON.parse(JSON.stringify(packet));delete legacy.unmappedWallFaces.multiStoreyProjectionUpperIds;
  const before=row(run(legacy)),after={...row(base)};delete after.sourceOnlyMultiStoreyProjection;
  ok(JSON.stringify(before)===JSON.stringify(after),'legacy adjacent diagnostic identical');
  const reject=p=>{try{run(p);return false}catch{return true}};
  ok(reject({...packet,unmappedWallFaces:{...packet.unmappedWallFaces,multiStoreyProjectionUpperIds:['F']}}),'reject unrequested foreign selection');
  ok(reject({...packet,unmappedWallFaces:{...packet.unmappedWallFaces,multiStoreyProjectionUpperIds:['C','C']}}),'reject duplicate selection');
  ok(reject({...packet,unmappedWallFaces:{...packet.unmappedWallFaces,solidFills:[{...l,frameSHA256:'e'.repeat(64)},t,z]}}),'reject stale fill frame');
  return {intermediateNativeFillM2:m.nativeFillKnownUnionM2,intermediatePairedFaceM2:m.pairedFaceKnownUnionM2,afterFillDeletionM2:c.levels[0].nativeFillKnownUnionM2,basementNativeFillM2:b.nativeFillKnownUnionM2,completeCoverageM2:null,solverEligible:false};
}
test('multi-storey source-only projection separates interrupted pairs and native fill across missing intermediate member',()=>runMultiStoreyProjectionChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runCurvedEnvelopeChecks(build,ok){
 const levels=[{id:'L',buildingId:'B',elevation:-3,height:3},{id:'U',buildingId:'B',elevation:0,height:3}];
 const column={objectId:'C',category:'column',levelId:'U',phase:'new',dependencySHA256:'c1',boundsM:{min:[0,0,0],max:[1,1,3]}};
 const frame={id:'F',levelId:'L',elevationM:-3,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const arc={arcEdgeId:'arc-1',chordEdgeId:'line-2',centerM:[0,0],radiusM:1,startRad:0,sweepRad:Math.PI,segments:16,maxSagittaM:.005};
 const registration={sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,validationSHA256:'d'.repeat(64),status:'confirmed',source:'Independent synthetic rigid registration'};
 const e={id:'E',frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,nativeEntityId:'synthetic-arc-outline',validationSHA256:'c'.repeat(64),ringM:null,circularSegment:arc,registration,localToGlobal:{cos:1,sin:0,translationM:[0,0],source:'Synthetic transform'},translationUncertaintyM:0};
 const run=(v=e,o=column,rev='r1')=>build(levels,[o],rev,{projectSHA256:rev,diagnosticUpperIds:['C'],unmappedWallFaces:{projectSHA256:rev,frames:[frame],pairs:[],buildingEnvelopes:[v]}});
 const check=r=>r.rows[0].columnContinuationReview.lowerSupportEvidence.buildingEnvelopeProjection.checks[0];
 const a=check(run()),exact=Math.PI/4,poly=8*Math.sin(Math.PI/16)/2;
 ok(Math.abs(a.nominalM2-poly)<1e-12,'independent clipped quarter segment polygon area');
 ok(a.lowerM2<=exact&&a.upperM2>=exact,'analytic clipped circle lies inside bounds');
 ok(Math.abs(a.curvedGeometry.capAreaM2-(Math.PI-16*Math.sin(Math.PI/16))/2)<1e-12,'independent cap area');
 ok(a.curvedGeometry.sagittaM<=.005&&a.curvedGeometry.arcEdgeId==='arc-1'&&a.curvedGeometry.chordEdgeId==='line-2','explicit native edge and error');
 ok(!a.solverEligible&&!a.physicalTransferVerified&&!a.nativeValidationReplay,'no structural support or native replay');
 const fine=check(run({...e,circularSegment:{...arc,segments:32}}));
 ok(fine.lowerM2>a.lowerM2&&fine.upperM2< a.upperM2&&fine.lowerM2<=exact&&fine.upperM2>=exact,'mesh refinement tightens bounds');
 const rot=check(run({...e,localToGlobal:{...e.localToGlobal,cos:0,sin:1,translationM:[1,0]}}));
 ok(rot.lowerM2<=exact&&rot.upperM2>=exact&&Math.abs(rot.nominalM2-poly)<1e-12,'rigid rotation and translation');
 const half=check(run(e,{...column,dependencySHA256:'c2',boundsM:{min:[-1,0,0],max:[1,1,3]}},'r2'));
 ok(half.lowerM2<=Math.PI/2&&half.upperM2>=Math.PI/2&&Math.abs(half.nominalM2-2*poly)<1e-12,'revised footprint full semicircle');
 const uncertain=check(run({...e,translationUncertaintyM:null}));
 ok(uncertain.nominalM2!==null&&uncertain.lowerM2===null&&uncertain.upperM2===null,'missing registration uncertainty not zero');
 const unregistered=check(run({...e,registration:null}));
 ok(unregistered.nominalM2===null&&unregistered.lowerM2===null&&unregistered.upperM2===null,'missing confirmed registration not projected');
 const shifted=check(run({...e,translationUncertaintyM:.1}));
 // Independent exact clipped area via midpoint integration of vertical slices
 // for translated semicircle; one-dimensional quadrature error bounded by
 // monotone upper/lower Riemann sums on each side of the centre.
 for(const dx of [-.1,0,.1])for(const dy of [-.1,0,.1]){
   let integral=0;const n=10000;
   for(let i=0;i<n;i++){const x=(i+.5)/n,rad=1-(x-dx)**2;if(rad>0)integral+=Math.max(0,Math.min(1,dy+Math.sqrt(rad))-Math.max(0,dy))/n;}
   ok(integral>=shifted.lowerM2-1e-4&&integral<=shifted.upperM2+1e-4,'translated analytic slice area bounds');
 }
 const reject=(v)=>{try{run(v);return false}catch{return true}};
 ok(reject({...e,registration:{...registration,frameSHA256:'e'.repeat(64)}}),'wrong registration frame');
 ok(reject({...e,registration:{...registration,status:'provisional'}}),'unconfirmed registration claim rejected');
 ok(reject({...e,circularSegment:{...arc,maxSagittaM:.0001}}),'excess sagitta rejected');
 ok(reject({...e,circularSegment:{...arc,chordEdgeId:arc.arcEdgeId}}),'duplicate edge rejected');
 ok(reject({...e,circularSegment:{...arc,sweepRad:Math.PI*1.1}}),'unsupported major arc rejected');
 ok(reject({...e,ringM:[[0,0],[1,0],[0,1],[0,0]]}),'mixed geometry rejected');
 return {exactClippedM2:exact,nominalM2:a.nominalM2,lowerM2:a.lowerM2,upperM2:a.upperM2,sagittaM:a.curvedGeometry.sagittaM,capAreaM2:a.curvedGeometry.capAreaM2,fineLowerM2:fine.lowerM2,fineUpperM2:fine.upperM2,fullSemicircle:half.nominalM2,translationLowerM2:shifted.lowerM2,translationUpperM2:shifted.upperM2};
}
test('native circular segment envelope clipped area bounds and source registration',()=>runCurvedEnvelopeChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runDuplicateSourceCoverageChecks(build,ok){
 const levels=[{id:'B',buildingId:'H',elevation:-2,height:2},{id:'M',buildingId:'H',elevation:0,height:2},{id:'U',buildingId:'H',elevation:2,height:2}];
 const obj=(objectId,levelId,category,min,max)=>({objectId,levelId,category,phase:'new',dependencySHA256:'r-'+objectId,boundsM:{min,max}});
 const upper=obj('U1','U','column',[0,0,2],[2,2,4]);
 const wall=obj('W1','M','wall',[2-1e-10,0,0],[3,1,2]);
 const frame={id:'F',levelId:'M',elevationM:0,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'};
 const fill=(id,ringM)=>({id,pairId:null,frameId:'F',sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,nativeEntityId:'synthetic-'+id,validationSHA256:'c'.repeat(64),ringM});
 const l=[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2],[0,0]];
 const reversed=[[1,1],[2,1],[2,0],[0,0],[0,2],[1,2],[1,1]];
 const duplicates=Array.from({length:40},(_,i)=>fill('D'+i,i%2?reversed:l));
 const small=fill('S',[[2-1e-10,1],[3,1],[3,2],[2-1e-10,2],[2-1e-10,1]]);
 const disjoint=fill('Z',[[2,0],[3,0],[3,.5],[2,.5],[2,0]]);
 const run=(fills,objects=[upper,wall],frames=[frame])=>build(levels,objects,'r1',{projectSHA256:'r1',diagnosticUpperIds:['U1'],unmappedWallFaces:{projectSHA256:'r1',frames,pairs:[],solidFills:fills,multiStoreyProjectionUpperIds:['U1']}});
 const review=r=>r.rows[0].sourceOnlyMultiStoreyProjection;
 const base=review(run([duplicates[0],small,disjoint])), dup=review(run([...duplicates,small,disjoint])),m=dup.levels[0],b=dup.levels[1],c=m.sourceCoverageReview;
 const expected=3+1e-10; // three unit squares plus a disjoint narrow rectangular strip.
 ok(Math.abs(m.nativeFillKnownUnionM2-expected)<1e-12,'independent area with 40 exact duplicates');
 ok(m.nativeFillKnownUnionM2===base.levels[0].nativeFillKnownUnionM2,'duplicate count does not alter union');
 ok(c.duplicateFillGroups.length===1&&c.duplicateFillGroups[0].length===40,'all duplicate provenance retained');
 ok(new Set(c.duplicateFillGroups[0].map(x=>x.nativeEntityId)).size===40,'distinct source entities retained');
 ok(m.nativeFillChecks.length===42,'all individual checks preserved');
 ok(c.fillOverlapClasses.find(x=>x.fillId==='S').status==='numerical-near-zero','positive near-zero area separately classified');
 ok(m.nativeFillChecks.find(x=>x.fillId==='S').intersectionM2>0,'near-zero raw value not clamped');
 ok(c.fillOverlapClasses.find(x=>x.fillId==='Z').status==='computed-zero','edge contact computed zero');
 ok(c.memberOverlapClasses[0].status==='numerical-near-zero','member near-zero distinct');
 ok(c.coverageGaps.includes('no-member-overlap-above-reporting-threshold'),'near-zero does not close coverage gap');
 ok(b.sourceCoverageReview.coverageGaps.includes('no-source-frame')&&b.sourceCoverageReview.coverageGaps.includes('no-live-member'),'missing basement sources and members explicit');
 ok(b.nativeFillKnownUnionM2===null&&dup.coverageReview.gapLevelIds.join(',')==='M,B','unknown lower area and chain gaps');
 ok(!dup.solverEligible&&!m.solverEligible&&!c.solverEligible&&!dup.coverageReview.solverEligible,'no physical authorization');
 const change=review(run([duplicates[0],disjoint]));
 ok(change.levels[0].nativeFillKnownUnionM2===3&&JSON.stringify(change.levels[1])===JSON.stringify(b),'isolated removal keeps basement unchanged');
 const almost=fill('A',l.map(([x,y])=>[x+1e-9,y]));
 const shifted=review(run([duplicates[0],almost]));
 ok(shifted.levels[0].sourceCoverageReview.duplicateFillGroups.length===0,'near-coincident not deduplicated');
 const missing=review(run([], [upper], []));
 ok(missing.levels.every(x=>x.nativeFillKnownUnionM2===null&&x.sourceCoverageReview.coverageGaps.includes('no-source-frame')),'no source is unknown not zero');
 return {duplicateCount:40,knownUnionM2:m.nativeFillKnownUnionM2,smallIntersectionM2:m.nativeFillChecks.find(x=>x.fillId==='S').intersectionM2,removedM2:change.levels[0].nativeFillKnownUnionM2,basementM2:b.nativeFillKnownUnionM2,gapLevels:dup.coverageReview.gapLevelIds};
}
test('multi-storey coincident source provenance, numerical sliver, incomplete census and revision isolation',()=>runDuplicateSourceCoverageChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));

function runSourceWallVerticalRoleChecks(build,ok){
  const levels=[{id:'B',buildingId:'H',elevation:-6,height:3},{id:'M',buildingId:'H',elevation:-3,height:3},{id:'U',buildingId:'H',elevation:0,height:3}];
  const obj=(id,levelId,category,min,max,extra={})=>({objectId:id,levelId,category,phase:'new',dependencySHA256:'rev-'+id,boundsM:{min,max},...extra});
  const upper=obj('C','U','column',[0,0,0],[4,1,3]),wall=obj('W','M','wall',[0,0,-3],[2,1,-.25],{analysisId:'wall-W'});
  const frame=(id,levelId,elevationM)=>({id,levelId,elevationM,sourceSHA256:'a'.repeat(64),frameSHA256:'b'.repeat(64),units:'m',coordinates:'global-XY'});
  const frames=[frame('FM','M',-3),frame('FB','B',-6)];
  const f=(id,a,b,y)=>({id,source:'Independent synthetic segment '+id,startM:[a,y],endM:[b,y]});
  const pair=(id,fr,a,b,y=0)=>({id,frameId:fr.id,sourceSHA256:fr.sourceSHA256,frameSHA256:fr.frameSHA256,axis:'X',sideA:[f(id+'a',b,a,y)],sideB:[f(id+'b',a,b,y+1)]});
  const pairs=[pair('P',frames[0],0,4),pair('Q',frames[1],0,4)];
  const packet={projectSHA256:'r1',unmappedWallFaces:{projectSHA256:'r1',frames,pairs,multiStoreyProjectionUpperIds:['C']},
    wallPairs:[{objectId:'W',dependencySHA256:'rev-W',axis:'X',sideA:[f('wa',2,0,0)],sideB:[f('wb',0,2,1)]}]};
  const run=(objects,p=packet,rev='r1')=>build(levels,objects,rev,p).rows.find(x=>x.upperId==='C');
  const missing=run([upper],{...packet,wallPairs:[]}),c=missing.sourceWallCandidates[0];
  ok(c.intersectionM2===4&&c.projectedUncoveredM2===4&&c.currentWallChecks.length===0,'analytic missing wall strip, reversed segments');
  ok(c.sourceLevelDatumM===-3&&c.upperBottomToSourceDatumM===3&&c.sourceWallZGapM===null&&c.sourceWallTopM===null,'datum distance is not support gap');
  ok(c.sourceStructuralRole==='unconfirmed'&&c.sourcePhysicalConnectivity==='unverified'&&missing.candidateCount===0,'source-only not an approved transfer');
  const row=run([upper,wall]),m=row.sourceWallCandidates[0],w=m.currentWallChecks[0];
  ok(m.intersectionM2===4&&m.mappedFaceOverlapM2===2&&m.projectedUncoveredM2===2,'independent partial strip length 2 times width 1');
  ok(w.zGapM===.25&&w.verticalRelation==='gap-or-offset','model top gap independent of source plane');
  ok(w.analysisId==='wall-W'&&w.structuralRoleSource===null&&w.connectionSource===null&&!w.solverEligible,'mapped analysis identity is not a role');
  ok(row.columnContinuationReview.lowerSupportEvidence.sourceWallChecks[0].sourceWallCandidate===m,'column interface retains complete candidate');
  const declaration={upperId:'C',lowerId:'W',upperDependencySHA256:'rev-C',lowerDependencySHA256:'rev-W',status:'confirmed'};
  for(const k of ['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'])declaration[k]='Independent synthetic declaration '+k;
  const declared=run([upper,wall],{...packet,transfers:[declaration]}).sourceWallCandidates[0],dw=declared.currentWallChecks[0];
  ok(dw.transferDeclarationStatus==='confirmed'&&dw.missingPhysicalSources.length===0&&dw.structuralRoleSource===declaration.structuralRoleSource,'explicit declaration separate');
  ok(!dw.physicalTransferVerified&&!declared.objectMappingConfirmed&&!declared.solverEligible&&dw.zGapM===.25,'declaration cannot erase geometry gap or map source identity');
  const basement=row.sourceOnlyMultiStoreyProjection.levels[1].sourceWallCandidates[0];
  ok(basement.sourceLevelDatumM===-6&&basement.sourceWallZGapM===null&&basement.projectedUncoveredM2===4,'basement projection does not skip intermediate support');
  const off={...packet,unmappedWallFaces:{...packet.unmappedWallFaces,pairs:[pair('P',frames[0],0,4,2),pairs[1]]}};
  const disjoint=run([upper,wall],off);
  ok(disjoint.sourceWallProjectionChecks[0].intersectionM2===0&&disjoint.sourceWallCandidates.length===0,'offset strip computed disjoint');
  ok(JSON.stringify(disjoint.sourceOnlyMultiStoreyProjection.levels[1])===JSON.stringify(row.sourceOnlyMultiStoreyProjection.levels[1]),'unrelated basement unchanged');
  const moved={...upper,boundsM:{min:[0,0,0],max:[1,1,3]},dependencySHA256:'rev2-C'};
  const next={...packet,projectSHA256:'r2',unmappedWallFaces:{...packet.unmappedWallFaces,projectSHA256:'r2'}};
  ok(run([moved,wall],next,'r2').sourceWallCandidates[0].projectedUncoveredM2===0,'revision recomputes partial coverage');
  let rejected=false;try{run([moved,wall],packet,'r2')}catch{rejected=true}
  ok(rejected,'stale packet rejected');
  return {missingM2:c.projectedUncoveredM2,partialUncoveredM2:m.projectedUncoveredM2,modelGapM:w.zGapM,sourceGapM:c.sourceWallZGapM,offsetM2:disjoint.sourceWallProjectionChecks[0].intersectionM2};
}
test('source wall candidate retains separate role, connection, datum and partial strip coverage',()=>runSourceWallVerticalRoleChecks(buildCrossLevelTransfer,(v,label)=>assert.ok(v,label)));
