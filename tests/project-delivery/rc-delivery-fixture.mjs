import assert from 'node:assert/strict';
import {elementGeometry} from '../../dist/core/bim-geometry.js';
import {buildBuildingReview} from '../../dist/core/structural/building-review.js';

// Synthetic four-storey test only. Rectangular gross inertia differs from the
// axial-series benchmark. Re-solve first, then bind the explicit trial section
// and conditional hoop proposal to the new result and replay digests.
export async function reviewedReinforcementPacket(project,packet) {
  const input=structuredClone(packet);
  const source='Synthetic four-storey trial only, no design or quantity release';
  assert.equal(input.conditions.frame.sections.length,1);
  Object.assign(input.conditions.frame.sections[0],{
    A:.4*.25,Iy:.4*.25**3/12,Iz:.25*.4**3/12,
    source:'Gross 400 x 250 mm. Retain the synthetic torsion input for this test.'
  });
  const solved=await buildBuildingReview(project,input);
  const {request,result}=solved.coupled.combinations.results[0];
  const section={widthMm:400,depthMm:250,source,
    concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},
    steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source},
    patches:[[-150,-80],[-150,80],[150,-80],[150,80]].map(([xMm,yMm],i)=>
      ({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source}))};
  const members=request.model.frame.members.map(m=>{
    // The actual mesh width and depth must align with signed local +y and +z.
    // Check every beam direction and every vertical column before assigning.
    const host=project.bim.elements.find(e=>e.id===m.objectId);
    const {vertices:v,quantities}=elementGeometry(host,project);
    assert.equal(v.length,8);
    const axes=result.frameMembers.find(s=>s.id===m.id).localAxes;
    for(const [corner,axis,length] of [[4,0,quantities.length],[1,1,.4],[3,2,.25]])
      for(let k=0;k<3;k++)assert.ok(Math.abs(v[corner][k]-v[0][k]-axes[axis][k]*length)<1e-10);
    return {memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,
      sectionAxes:{x:'+y',y:'+z'},basis:source,section:structuredClone(section)};
  });
  input.rcReview={expectedCombinationResultSHA256:solved.coupled.combinationResultSHA256,members};
  const {rcBook}= (await buildBuildingReview(project,input)).calculationBook;
  input.rcReview.hoopReview={expectedReplaySHA256:rcBook.replaySHA256,members:rcBook.replay.members.map(m=>({
    memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,
    geometry:{angularSampling:'binary64-v1',diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,
      radialSides:24,geometrySource:source,densitySource:source},
    steel:{yieldMPa:400,effectiveStressMPa:300,source},
    truss:{leverArmXmm:150,leverArmYmm:280,cotTheta:1,source},
    stations:{endCoverUm:20000,minimumClearGapUm:10000,firstCenterUm:30000,
      lastCenterUm:Math.round(m.lengthM*1e6)-30000,source},
    candidates:[{id:'P100',maximumPitchUm:100000,source},{id:'P200',maximumPitchUm:200000,source}]
  }))};
  return input;
}

import {createDesignProduction} from '../../dist/core/design-production.js';
import {runReviewedFloorCoupledHoopsFromConditions} from '../../dist/core/structural/reviewed-floor-coupled.js';

export async function reviewedCagePacket(project,packet,limit=32) {
  const input=await reviewedReinforcementPacket(project,packet);
  const {review,conditions,geometrySources,rcReview:{members,hoopReview}}=input;
  const h=await runReviewedFloorCoupledHoopsFromConditions(createDesignProduction({project}),
    review,conditions,geometrySources,members,hoopReview);
  const src='Synthetic four-storey straight bars and ideal hoops, mm';
  const assignments=h.rc.replay.members.slice(0,limit).map(m=>({
    memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,
    bars:members.find(v=>v.memberId===m.memberId).section.patches.map(p=>({
      id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:24/Math.sqrt(Math.PI)})),
    geometry:{angularSampling:'binary64-v1',sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:24,
      geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:0
  }));
  return {...input,cageReview:{expectedReceiptSHA256:h.receiptSHA256,assignments}};
}
