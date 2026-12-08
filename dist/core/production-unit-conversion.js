/** Named, explicit linear unit changes at production task boundaries. */
const pairs=[
 ['W-to-kW','W','kW',.001],['kW-to-W','kW','W',1000],
 ['N-to-kN','N','kN',.001],['kN-to-N','kN','N',1000],
 ['Nm-to-kNm','N·m','kN·m',.001],['kNm-to-Nm','kN·m','N·m',1000],
 ['m-to-mm','m','mm',1000],['mm-to-m','mm','m',.001],
 ['Pa-to-kPa','Pa','kPa',.001],['kPa-to-Pa','kPa','Pa',1000],
 ['Pa-to-MPa','Pa','MPa',1e-6],['MPa-to-Pa','MPa','Pa',1e6],
 ['m3s-to-Ls','m³/s','L/s',1000],['Ls-to-m3s','L/s','m³/s',.001],
 ['m3s-to-m3h','m³/s','m³/h',3600],['m3h-to-m3s','m³/h','m³/s',1/3600],
 ['Wh-to-kWh','Wh','kWh',.001],['kWh-to-Wh','kWh','Wh',1000],
];
export const PRODUCTION_UNIT_CONVERSIONS=Object.freeze(pairs.map(([id,fromUnit,toUnit,factor])=>Object.freeze({id,fromUnit,toUnit,factor})));
export function validateProductionConversion(fromUnit,toUnit,conversion){
 if(conversion===undefined){if(fromUnit!==toUnit)throw new TypeError('绑定单位不一致；必须明确选择受支持的单位换算');return null;}
 const spec=PRODUCTION_UNIT_CONVERSIONS.find(c=>c.id===conversion);
 if(!spec||spec.fromUnit!==fromUnit||spec.toUnit!==toUnit)throw new TypeError('明示单位换算与来源或目标单位不匹配');
 return spec;
}
export function convertProductionBinding(value,fromUnit,toUnit,conversion){
 const spec=validateProductionConversion(fromUnit,toUnit,conversion);if(!spec)return structuredClone(value);
 if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError('单位换算只接受有限数值，不能换算对象或文字');
 const output=value*spec.factor;if(!Number.isFinite(output)||value!==0&&output===0)throw new RangeError('单位换算结果超出有限数值范围');return output;
}
