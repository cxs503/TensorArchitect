/** Conservative passive duplex optical link budget, using explicit equipment/route envelopes. */
function record(v,keys,p){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(p+' must be an object');for(const k of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!keys.includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(p+' invalid property '+String(k));}for(const k of keys)if(!Object.hasOwn(v,k))throw new TypeError(p+' missing '+k);return v;}
function text(v,p){if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(p+' text required');return v.trim();}
function number(v,lo,hi,p){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(p+' out of bounds');return v;}
function rows(v,min,max,p){if(!Array.isArray(v)||v.length<min||v.length>max||Object.keys(v).length!==v.length)throw new TypeError(p+' invalid array');for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(p+' invalid element');}return v;}
const id=(v,p)=>text(v,p);
// Use the canonical decimal spelling of each validated Number, including scientific notation.
// The endpoint and route validators bound both operand size and the number of terms.
function decimal(value) {
  const [mantissa, power = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { coefficient: BigInt(whole + fraction), exponent: Number(power) - fraction.length };
}

function add(left, right) {
  const exponent = Math.min(left.exponent, right.exponent);
  return {
    coefficient: left.coefficient * 10n ** BigInt(left.exponent - exponent)
      + right.coefficient * 10n ** BigInt(right.exponent - exponent),
    exponent,
  };
}

function subtract(left, right) {
  return add(left, { coefficient: -right.coefficient, exponent: right.exponent });
}

function cableLoss(lengthM, dbPerKm) {
  const rate = decimal(dbPerKm);
  return {
    coefficient: lengthM.coefficient * rate.coefficient,
    exponent: lengthM.exponent + rate.exponent - 3,
  };
}

function asNumber({ coefficient, exponent }) {
  return Number(coefficient.toString() + 'e' + exponent);
}

function check(exactActual, limit, operator, source) {
  const delta = subtract(exactActual, decimal(limit)).coefficient;
  const comparison = delta === 0n ? 'equal' : delta < 0n ? 'below' : 'above';
  const passes = operator === 'gte' ? delta >= 0n : delta <= 0n;
  return { actual: asNumber(exactActual), limit, operator, source, comparison, status: passes ? 'pass' : 'fail' };
}

function endpoint(v,p){record(v,['deviceId','portId','profile','medium','rateMbps','txWavelengthNm','rxWavelengthMinNm','rxWavelengthMaxNm','txMinDbm','txMaxDbm','rxSensitivityDbm','rxOverloadDbm','maxLengthM','source'],p);const rxWavelengthMinNm=number(v.rxWavelengthMinNm,100,3000,p+'.rxWavelengthMinNm'),txMinDbm=number(v.txMinDbm,-100,30,p+'.txMinDbm'),rxSensitivityDbm=number(v.rxSensitivityDbm,-100,30,p+'.rxSensitivityDbm');return {deviceId:id(v.deviceId,p),portId:id(v.portId,p),profile:text(v.profile,p),medium:text(v.medium,p),rateMbps:number(v.rateMbps,1,1e7,p),txWavelengthNm:number(v.txWavelengthNm,100,3000,p),rxWavelengthMinNm,rxWavelengthMaxNm:number(v.rxWavelengthMaxNm,rxWavelengthMinNm,3000,p),txMinDbm,txMaxDbm:number(v.txMaxDbm,txMinDbm,30,p),rxSensitivityDbm,rxOverloadDbm:number(v.rxOverloadDbm,rxSensitivityDbm,30,p),maxLengthM:number(v.maxLengthM,0.001,1e7,p),source:text(v.source,p)};}
function path(v,p){record(v,['wavelengthNm','segments','components','reserveDb','reserveSource'],p);const segments=rows(v.segments,1,300,p).map(s=>{record(s,['id','medium','lengthM','minDbPerKm','maxDbPerKm','source'],p);const minDbPerKm=number(s.minDbPerKm,0,100,p);return {id:id(s.id,p),medium:text(s.medium,p),lengthM:number(s.lengthM,0.001,1e7,p),minDbPerKm,maxDbPerKm:number(s.maxDbPerKm,minDbPerKm,100,p),source:text(s.source,p)};});const components=rows(v.components,0,300,p).map(c=>{record(c,['id','minLossDb','maxLossDb','source'],p);const minLossDb=number(c.minLossDb,0,100,p);return {id:id(c.id,p),minLossDb,maxLossDb:number(c.maxLossDb,minLossDb,100,p),source:text(c.source,p)};});const ids=[...segments,...components].map(x=>x.id);if(new Set(ids).size!==ids.length)throw new TypeError(p+' duplicate route element');return {wavelengthNm:number(v.wavelengthNm,100,3000,p),segments,components,reserveDb:number(v.reserveDb,0,100,p),reserveSource:text(v.reserveSource,p)};}
function direction(tx, rx, route) {
  let length = decimal(0);
  const exactLosses = route.segments.map(segment => {
    const segmentLength = decimal(segment.lengthM);
    length = add(length, segmentLength);
    return {
      id: segment.id,
      min: cableLoss(segmentLength, segment.minDbPerKm),
      max: cableLoss(segmentLength, segment.maxDbPerKm),
    };
  });
  for (const component of route.components) {
    exactLosses.push({ id: component.id, min: decimal(component.minLossDb), max: decimal(component.maxLossDb) });
  }
  const minLoss = exactLosses.reduce((total, loss) => add(total, loss.min), decimal(0));
  const maxLoss = exactLosses.reduce((total, loss) => add(total, loss.max), decimal(0));
  const compatibility = {
    profile: tx.profile === rx.profile,
    rate: tx.rateMbps === rx.rateMbps,
    medium: tx.medium === rx.medium && route.segments.every(segment => segment.medium === tx.medium),
    wavelength: route.wavelengthNm === tx.txWavelengthNm
      && route.wavelengthNm >= rx.rxWavelengthMinNm && route.wavelengthNm <= rx.rxWavelengthMaxNm,
  };
  const lengthCheck = check(length, Math.min(tx.maxLengthM, rx.maxLengthM), 'lte', [tx.source, rx.source]);
  const base = {
    from: tx.portId, to: rx.portId, lengthM: lengthCheck.actual, lengthCheck, compatibility,
    losses: exactLosses.map(({ id, min, max }) => ({ id, minLossDb: asNumber(min), maxLossDb: asNumber(max) })),
    minLossDb: asNumber(minLoss), maxLossDb: asNumber(maxLoss),
  };
  if (!Object.values(compatibility).every(Boolean)) {
    return {
      ...base, status: 'incompatible', receivedMinDbm: null, receivedMaxDbm: null,
      sensitivityMarginDb: null, overloadMarginDb: null, sensitivityCheck: null, overloadCheck: null,
    };
  }
  const receivedMin = subtract(decimal(tx.txMinDbm), maxLoss);
  const receivedMax = subtract(decimal(tx.txMaxDbm), minLoss);
  const sensitivityMargin = subtract(receivedMin, decimal(rx.rxSensitivityDbm));
  const overloadMargin = subtract(decimal(rx.rxOverloadDbm), receivedMax);
  const sensitivityCheck = check(sensitivityMargin, route.reserveDb, 'gte', [tx.source, rx.source, route.reserveSource]);
  const overloadCheck = check(overloadMargin, 0, 'gte', [tx.source, rx.source]);
  return {
    ...base, receivedMinDbm: asNumber(receivedMin), receivedMaxDbm: asNumber(receivedMax),
    sensitivityMarginDb: sensitivityCheck.actual, overloadMarginDb: overloadCheck.actual,
    sensitivityCheck, overloadCheck,
    status: [lengthCheck, sensitivityCheck, overloadCheck].every(item => item.status === 'pass') ? 'pass-given-inputs' : 'fail',
  };
}
export function checkDuplexOpticalLink(raw){record(raw,['linkId','topology','a','b','aToB','bToA'],'input');if(raw.topology!=='passive-duplex-point-to-point')throw new TypeError('only passive duplex point-to-point supported');const a=endpoint(raw.a,'a'),b=endpoint(raw.b,'b');if(a.deviceId===b.deviceId&&a.portId===b.portId)throw new TypeError('endpoints must differ');const input={linkId:id(raw.linkId,'linkId'),topology:raw.topology,a,b,aToB:path(raw.aToB,'aToB'),bToA:path(raw.bToA,'bToA')};const aToB=direction(a,b,input.aToB),bToA=direction(b,a,input.bToA);return {input,aToB,bToA,status:[aToB,bToA].every(x=>x.status==='pass-given-inputs')?'pass-given-inputs':'fail',regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};}
