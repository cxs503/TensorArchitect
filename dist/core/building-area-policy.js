/** Software target-fit checks on normalized project objects.
 * This is a declared design-comparison policy, not a statutory area rule.
 * Kept free of project imports so the editor, analysis and adoption gate agree.
 */
export const BUILDING_AREA_POLICY = Object.freeze({
  id: 'target-area-fit-v1', areaTolerancePercent: 1,
  description: '逐个需求空间净面积须处于目标 ±1% 且不低于原任务书最低面积；数量与用途须一致。软件设计拟合规则，非建筑规范或工程签审。',
});
const EPS = 1e-6;

export function measureBuildingAreaQuality(project) {
  let matchedRoomCount=0,totalAbsoluteRelativeDeviation=0,maxDeviation=null;
  const issues=[],programs=project.program.map(program=>{
    const related=project.spaces.filter(space=>space.programId===program.id);
    const rooms=related.filter(space=>space.kind===program.kind),mismatched=related.filter(space=>space.kind!==program.kind);
    const areas=rooms.map(space=>space.width*space.depth),aspectRatios=rooms.map(space=>Math.max(space.width,space.depth)/Math.min(space.width,space.depth));
    const deviations=areas.map(area=>Math.abs(area-program.targetArea)/program.targetArea*100);
    const acceptedAreaRange=[Math.max(program.minArea,program.targetArea*(1-BUILDING_AREA_POLICY.areaTolerancePercent/100)),program.targetArea*(1+BUILDING_AREA_POLICY.areaTolerancePercent/100)];
    const outOfRangeIds=rooms.filter((space,i)=>areas[i]<acceptedAreaRange[0]-EPS||areas[i]>acceptedAreaRange[1]+EPS).map(space=>space.id);
    const missingCount=Math.max(0,program.count-rooms.length),extraCount=Math.max(0,rooms.length-program.count);
    const add=(code,message,objectIds)=>issues.push({code,programId:program.id,status:'fail',source:'design-target-fit',message,objectIds});
    if(missingCount||extraCount)add('target-room-count',program.name+'：需求 '+program.count+' 间，符合用途的实际空间 '+rooms.length+' 间。',[program.id]);
    if(mismatched.length)add('target-room-kind',program.name+' 有关联空间的用途不符合原任务书。',mismatched.map(s=>s.id));
    if(outOfRangeIds.length)add('target-room-area',program.name+' 有 '+outOfRangeIds.length+' 间超出声明的目标拟合区间 '+acceptedAreaRange.map(v=>Number(v.toFixed(3))).join('–')+' ㎡；原面积目标未修改。',outOfRangeIds);
    matchedRoomCount+=rooms.length;totalAbsoluteRelativeDeviation+=deviations.reduce((sum,value)=>sum+value,0);
    if(deviations.length)maxDeviation=Math.max(maxDeviation??0,...deviations);
    return {programId:program.id,name:program.name,targetArea:program.targetArea,requestedCount:program.count,actualCount:rooms.length,
      areaMin:areas.length?Math.min(...areas):null,areaMax:areas.length?Math.max(...areas):null,
      averageAbsoluteRelativeDeviationPercent:deviations.length?deviations.reduce((sum,value)=>sum+value,0)/deviations.length:null,
      maxAbsoluteRelativeDeviationPercent:deviations.length?Math.max(...deviations):null,
      aspectRatioMin:aspectRatios.length?Math.min(...aspectRatios):null,aspectRatioMax:aspectRatios.length?Math.max(...aspectRatios):null,
      acceptedAreaRange,outOfRangeIds,missingCount,extraCount,mismatchedKindIds:mismatched.map(s=>s.id),
      status:missingCount||extraCount||mismatched.length||outOfRangeIds.length?'fail':'pass'};
  });
  const evaluated=project.program.some(p=>p.count>0),status=issues.length?'fail':evaluated?'pass':'not-evaluated';
  const unassigned=project.spaces.filter(space=>space.programId===null),reserve=unassigned.filter(space=>!['stair','lift','circulation'].includes(space.kind));
  const area=spaces=>spaces.reduce((sum,space)=>sum+space.width*space.depth,0);
  return {programs,matchedRoomCount,unassignedSpaceCount:project.spaces.length-matchedRoomCount,
    averageAbsoluteRelativeDeviationPercent:matchedRoomCount?totalAbsoluteRelativeDeviation/matchedRoomCount:null,
    maxAbsoluteRelativeDeviationPercent:maxDeviation,unassignedAreaM2:area(unassigned),reserveAreaM2:area(reserve),
    areaTolerancePercent:BUILDING_AREA_POLICY.areaTolerancePercent,status,readyForDesignReview:status==='pass',issues,
    acceptance:{status,policy:{...BUILDING_AREA_POLICY},issues},purpose:'design-comparison',engineeringApproved:false};
}
