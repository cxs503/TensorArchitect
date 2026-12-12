// Uniform cold/hot liquid inventory in a rigid closed circuit with one ideal gas bladder.
// All pressures absolute; no inferred static head, relief setting, or product approval.
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(v,lo,hi){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('outside supported domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('source required');}
const near=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1e-12,Math.abs(a),Math.abs(b));
export function solveClosedExpansionVessel(x){
  fields(x,['basis','circuit','liquid','gas','limits','vessel']);
  if(x.basis!=='rigid-circuit-uniform-liquid-polytropic-bladder')throw new TypeError('unsupported basis');
  const {circuit:c,liquid:l,gas:g,limits:s,vessel:v}=x;
  fields(c,['coldVolumeM3','source']);fields(l,['coldDensityKgM3','hotDensityKgM3','source']);fields(g,['prechargeAbsPa','coldAbsPa','polytropicExponent','source']);fields(s,['maximumHotAbsPa','minimumColdReserveM3','source']);fields(v,['nominalVolumeM3','source']);[c,l,g,s,v].forEach(a=>source(a.source));
  const C=num(c.coldVolumeM3,1e-6,1e6),rho0=num(l.coldDensityKgM3,1,3000),rho1=num(l.hotDensityKgM3,1,rho0),p0=num(g.prechargeAbsPa,1000,1e8),pc=num(g.coldAbsPa,p0,1e8),pm=num(s.maximumHotAbsPa,pc,1e8),n=num(g.polytropicExponent,1,2),reserve=num(s.minimumColdReserveM3,0,1e6),V=num(v.nominalVolumeM3,1e-6,1e6);
  if(!(p0<pc&&pc<pm))throw new RangeError('strictly ordered absolute pressures required');
  const logCold=-Math.log1p((pc-p0)/p0)/n,rc=Math.exp(logCold),fill=-Math.expm1(logCold),e=(rho0-rho1)/rho1;
  const acceptance=rc*-Math.expm1(-Math.log1p((pm-pc)/pc)/n),denom=acceptance-e*fill;
  // Expansion includes cold liquid already in the vessel, not only the external circuit.
  const minimumPressureVolumeM3=denom>0&&!near(acceptance,e*fill)?C*e/denom:null;
  const minimumReserveVolumeM3=reserve/fill;
  const minimumNominalVolumeM3=minimumPressureVolumeM3===null?null:Math.max(minimumPressureVolumeM3,minimumReserveVolumeM3);
  const coldLiquidM3=V*fill,coldGasM3=V*rc,totalColdLiquidM3=C+coldLiquidM3,expandedLiquidM3=totalColdLiquidM3*e;
  const hotLiquidM3=coldLiquidM3+expandedLiquidM3,hotGasM3=coldGasM3-expandedLiquidM3;
  const hotAbsPa=hotGasM3>0?pc*Math.exp(-n*Math.log1p(-expandedLiquidM3/coldGasM3)):null;
  const finiteHot=hotAbsPa!==null&&Number.isFinite(hotAbsPa);
  const coldMassKg=rho0*totalColdLiquidM3,hotMassKg=rho1*(C+hotLiquidM3),massResidualKg=hotMassKg-coldMassKg;
  const volumeResidualM3=hotGasM3+hotLiquidM3-V;
  const gasResidualPa=finiteHot?hotAbsPa*Math.exp(n*Math.log(hotGasM3/V))-p0:null;
  const balanced=finiteHot&&near(hotMassKg,coldMassKg)&&Math.abs(volumeResidualM3)<=1e-10*V&&near(gasResidualPa+p0,p0);
  const boundary=near(coldLiquidM3,reserve)||(finiteHot&&near(hotAbsPa,pm))||(minimumNominalVolumeM3!==null&&near(V,minimumNominalVolumeM3));
  const fails=(!finiteHot||!balanced||minimumNominalVolumeM3===null||coldLiquidM3<reserve&&!near(coldLiquidM3,reserve)||hotAbsPa>pm&&!near(hotAbsPa,pm)||V<minimumNominalVolumeM3&&!near(V,minimumNominalVolumeM3));
  return {model:x.basis,input:structuredClone(x),minimumPressureVolumeM3,minimumReserveVolumeM3,minimumNominalVolumeM3,coldLiquidM3,coldGasM3,totalColdLiquidM3,expandedLiquidM3,hotLiquidM3,hotGasM3:finiteHot?hotGasM3:null,hotAbsPa:finiteHot?hotAbsPa:null,coldMassKg,hotMassKg,massResidualKg,volumeResidualM3,gasResidualPa,balanced,status:fails?'fail':boundary?'requires-review':'pass-given-inputs',usableSelection:!fails&&!boundary,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
