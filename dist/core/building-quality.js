/** Measured design comparison and the explicitly declared target-fit software gate.
 * The ±1% target policy is not a regulatory area rule or engineering approval.
 */
import {normalizeBuildingProject} from './building-project.js';
import {measureBuildingAreaQuality} from './building-area-policy.js';
export {BUILDING_AREA_POLICY} from './building-area-policy.js';

export function analyzeBuildingDesignQuality(input){
  return measureBuildingAreaQuality(normalizeBuildingProject(input));
}
