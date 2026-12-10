import {solveFanSystemOperatingPoint} from './fan-system-operating-point.js';
import {solvePressureDrivenSupplyTree} from './pressure-driven-supply-tree.js';

/** One fixed-speed fan and a radial quadratic network sharing total-pressure
 * reference and density. No extra pressure offset, bypass or passive flow. */
export function solveFanSupplyTree(raw){
  const keys=['basis','densityKgM3','densitySource','curveSource','curve','rootId','ducts','terminals'];
  if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw))||Reflect.ownKeys(raw).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(raw,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('invalid coupled input');
  const {basis,densityKgM3,densitySource,curveSource,curve,rootId,ducts,terminals}=raw;
  const treeInput={rootId,densityKgM3,densitySource,ducts,terminals};
  // Zero pressure extracts resistance only; its service/range flags are not operating results.
  const probe=solvePressureDrivenSupplyTree({...treeInput,inletTotalPressurePa:0,pressureSource:'zero-pressure topology probe only'});
  const equivalentLossK=probe.equivalentLossK;
  const fan=solveFanSystemOperatingPoint({basis,densityKgM3,densitySource,curveSource,curve,system:{offsetPa:0,resistancePaPerM6S2:equivalentLossK,source:'derived from supplied radial duct and terminal coefficients'}});
  const base={model:'fixed-speed-fan-radial-supply-tree',equivalentLossK,fan,network:null,interfaceResiduals:null,serviceComplete:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  if(!fan.operatingPoint)return {...base,status:fan.status};
  const p=fan.operatingPoint;
  // Use the solved system pressure; separately verify the fan pressure mismatch.
  const network=solvePressureDrivenSupplyTree({...treeInput,inletTotalPressurePa:p.systemTotalPressurePa,pressureSource:'coupled fan/system operating point'});
  const flowM3S=p.flowM3S-network.totalFlowM3S,pressurePa=p.fanTotalPressurePa-network.inletTotalPressurePa,powerW=p.airPowerW-network.dissipationW;
  const error=Math.max(Math.abs(flowM3S)/Math.max(1,p.flowM3S),Math.abs(pressurePa)/Math.max(1,p.fanTotalPressurePa,network.inletTotalPressurePa),Math.abs(powerW)/Math.max(1,p.airPowerW,network.dissipationW));
  const status=!network.conserved||error>1e-10?'numerical-failure':fan.status!=='solved-given-inputs'?fan.status:network.status;
  return {...base,network,interfaceResiduals:{flowM3S,pressurePa,powerW,maxNormalized:error},status,serviceComplete:status==='pass-given-inputs'};
}
