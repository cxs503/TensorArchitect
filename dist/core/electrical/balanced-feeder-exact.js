/** Balanced three-phase, two-bus constant-P/Q load, one series impedance per
 * phase. RMS line-to-line voltages, total three-phase powers. Only the upper
 * voltage solution is evaluated; existence is not a stability or protection proof. */
function record(o,ks){if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function n(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside domain');return x;}
function src(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
const near=(a,b)=>Math.abs(a-b)<=64*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export function solveBalancedFeederExact(raw){
  record(raw,['basis','sending','series','load','limits']);if(raw.basis!=='balanced-three-phase-two-bus-constant-pq')throw new TypeError('unsupported basis');
  const s=raw.sending,z=raw.series,l=raw.load,k=raw.limits;
  record(s,['lineVoltageV','source']);record(z,['resistanceOhmPerPhase','reactanceOhmPerPhase','source']);record(l,['realPowerW','reactivePowerVar','source']);record(k,['minimumReceivingLineVoltageV','maximumReceivingLineVoltageV','maximumLineCurrentA','maximumSendingApparentVA','source']);[s.source,z.source,l.source,k.source].forEach(src);
  const v=n(s.lineVoltageV,1,1e6),r=n(z.resistanceOhmPerPhase,0,1e4),x=n(z.reactanceOhmPerPhase,0,1e4),p=n(l.realPowerW,0,1e9),q=n(l.reactivePowerVar,0,1e9);
  if((p>0&&p<1e-9)||(q>0&&q<1e-9))throw new RangeError('positive power below supported domain');
  const vmin=n(k.minimumReceivingLineVoltageV,1,1e6),vmax=n(k.maximumReceivingLineVoltageV,vmin,1e6),imax=n(k.maximumLineCurrentA,0,1e9),smax=n(k.maximumSendingApparentVA,0,1e12);
  const base={model:raw.basis,input:structuredClone(raw),stabilityChecked:false,protectionChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  // In receiving-voltage coordinates: Vs^2 = Vr^2 + 2(RP+XQ) + |Z S|^2/Vr^2.
  // Normalize by Vs^2, and use the discriminant identity to avoid cancellation
  // of the squared dot product. Only the high voltage root is supported.
  const a=(r*p+x*q)/(v*v),c=(x*p-r*q)/(v*v),d=1-4*a-4*c*c,guard=64*Number.EPSILON*Math.max(1,4*a,4*c*c);
  const missing=status=>({...base,status,discriminant:d,solution:null,checks:null,allProvidedNumericChecksPassed:false});
  if(d < -guard)return missing('no-real-voltage-solution');
  if(d <= guard)return missing('voltage-root-requires-review');
  const u=(1-2*a+Math.sqrt(d))/2,vr=v*Math.sqrt(u),phase=vr/Math.sqrt(3),ir=p/(3*phase),ii=-q/(3*phase),i=Math.hypot(ir,ii);
  const sr=phase+r*ir-x*ii,si=x*ir+r*ii,send=Math.sqrt(3)*Math.hypot(sr,si),loss=3*r*i*i,react=3*x*i*i;
  // Compute sending complex power independently from the phasors.
  const ps=3*(sr*ir+si*ii),qs=3*(si*ir-sr*ii),ss=Math.hypot(ps,qs);
  const voltageResidualV=send-v,realResidualW=ps-p-loss,reactiveResidualVar=qs-q-react;
  if(!(u>0&&[vr,phase,ir,ii,i,sr,si,send,loss,react,ps,qs,ss].every(Number.isFinite)&&close(send,v)&&close(ps,p+loss)&&close(qs,q+react)&&close(ss,Math.sqrt(3)*v*i)))return missing('numerical-failure');
  function check(actual,limit,op){const violated=op==='min'?actual<limit:actual>limit;return {actual,limit,status:violated?'fail':near(actual,limit)&&!(actual===0&&limit===0)?'requires-review':'pass'};}
  const checks={minimumVoltage:check(vr,vmin,'min'),maximumVoltage:check(vr,vmax,'max'),lineCurrent:check(i,imax,'max'),sendingCapacity:check(ss,smax,'max')};
  const flags=Object.values(checks).map(c=>c.status),status=flags.includes('fail')?'fail':flags.includes('requires-review')?'requires-review':'pass-given-inputs';
  return {...base,status,discriminant:d,checks,allProvidedNumericChecksPassed:status==='pass-given-inputs',solution:{receivingLineVoltageV:vr,receivingVoltageFraction:vr/v,lineCurrentA:i,currentPhasorA:{real:ir,imag:ii},sendingPhaseVoltagePhasorV:{real:sr,imag:si},receivingPhaseVoltageV:phase,sendingRealPowerW:ps,sendingReactivePowerVar:qs,sendingApparentVA:ss,realLossW:loss,reactiveAbsorptionVar:react,voltageResidualV,realResidualW,reactiveResidualVar}};
}
