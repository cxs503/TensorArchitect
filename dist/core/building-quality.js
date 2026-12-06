/** Descriptive design comparison, calculated only from the saved candidate geometry.
 * No tolerances, performance verdicts or regulatory approval are inferred here.
 */
import {normalizeBuildingProject} from './building-project.js';

export function analyzeBuildingDesignQuality(input){
  const project=normalizeBuildingProject(input);
  let matchedRoomCount=0,totalAbsoluteRelativeDeviation=0;
  const programs=project.program.map(program=>{
    const rooms=project.spaces.filter(space=>space.programId===program.id);
    const areas=rooms.map(space=>space.width*space.depth);
    const aspectRatios=rooms.map(space=>Math.max(space.width,space.depth)/Math.min(space.width,space.depth));
    const deviations=areas.map(area=>Math.abs(area-program.targetArea)/program.targetArea*100);
    matchedRoomCount+=rooms.length;totalAbsoluteRelativeDeviation+=deviations.reduce((sum,value)=>sum+value,0);
    return {programId:program.id,name:program.name,targetArea:program.targetArea,requestedCount:program.count,actualCount:rooms.length,
      areaMin:areas.length?Math.min(...areas):null,areaMax:areas.length?Math.max(...areas):null,
      averageAbsoluteRelativeDeviationPercent:deviations.length?deviations.reduce((sum,value)=>sum+value,0)/deviations.length:null,
      aspectRatioMin:aspectRatios.length?Math.min(...aspectRatios):null,aspectRatioMax:aspectRatios.length?Math.max(...aspectRatios):null};
  });
  return {programs,matchedRoomCount,unassignedSpaceCount:project.spaces.length-matchedRoomCount,
    averageAbsoluteRelativeDeviationPercent:matchedRoomCount?totalAbsoluteRelativeDeviation/matchedRoomCount:null,
    purpose:'design-comparison',engineeringApproved:false};
}
