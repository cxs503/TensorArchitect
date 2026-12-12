/** Balanced radial 3-phase constant-PQ power flow. RMS line-line V,
 * total 3-phase P/Q, per-phase series impedance; no shunts or transformers.
 * A conservative fixed-point contraction certificate is required. */
const add=([a,b],[c,d])=>[a+c,b+d],sub=([a,b],[c,d])=>[a-c,b-d];
const mul=([a,b],[c,d])=>[a*c-b*d,a*d+b*c],abs=z=>Math.hypot(...z);
const conj=([a,b])=>[a,-b],scale=([a,b],s)=>[a*s,b*s];
const div=(a,b)=>scale(mul(a,conj(b)),1/(b[0]**2+b[1]**2));
function record(o,keys){if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function dense(x,min,max){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<min||x.length>max||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense array required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function n(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
function id(x){if(typeof x!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(x))throw new TypeError('invalid id');return x;}
function check(actual,limit,min=false){return {actual,limit,status:(min?actual<limit:actual>limit)?'fail':Math.abs(actual-limit)<=1e-10*Math.max(1,actual,limit)&&!(actual===0&&limit===0)?'requires-review':'pass'};}
export function solveRadialPQNetwork(raw){
  record(raw,['basis','sending','nodes','branches']);if(raw.basis!=='balanced-three-phase-radial-constant-pq')throw new TypeError('unsupported basis');
  record(raw.sending,['id','lineVoltageV','maximumApparentVA','source']);const root=id(raw.sending.id),v=n(raw.sending.lineVoltageV,1,1e6),smax=n(raw.sending.maximumApparentVA,0,1e12);source(raw.sending.source);
  const nodeList=dense(raw.nodes,1,500),branchList=dense(raw.branches,nodeList.length,nodeList.length);
  const nodes=new Map(),edges=new Map(),children=new Map([[root,[]]]);
  for(const l of nodeList){record(l,['id','realPowerW','reactivePowerVar','minimumLineVoltageV','maximumLineVoltageV','source']);const k=id(l.id);if(k===root||nodes.has(k))throw new TypeError('duplicate node');const p=n(l.realPowerW,0,1e9),q=n(l.reactivePowerVar,0,1e9),lo=n(l.minimumLineVoltageV,1,1e6),hi=n(l.maximumLineVoltageV,lo,1e6);source(l.source);if((p>0&&p<1e-9)||(q>0&&q<1e-9))throw new RangeError('positive load below supported domain');nodes.set(k,{p,q,lo,hi,s:[p/v**2,q/v**2]});children.set(k,[]);}
  const ids=new Set();for(const b of branchList){record(b,['id','from','to','resistanceOhmPerPhase','reactanceOhmPerPhase','maximumLineCurrentA','source']);const k=id(b.id),a=id(b.from),c=id(b.to);if(ids.has(k)||!children.has(a)||!nodes.has(c)||a===c||edges.has(c))throw new TypeError('invalid radial branch');ids.add(k);const z=[n(b.resistanceOhmPerPhase,0,1e4),n(b.reactanceOhmPerPhase,0,1e4)],imax=n(b.maximumLineCurrentA,0,1e9);source(b.source);edges.set(c,{id:k,from:a,z,imax});children.get(a).push(c);}
  const order=[root];for(let i=0;i<order.length;i++)order.push(...children.get(order[i]));if(order.length!==nodes.size+1)throw new TypeError('disconnected or cyclic topology');
  // With normalized V=Vphase/Vsourcephase and J=I/Vsourcephase,
  // J_load=conj((P+jQ)/Vline^2/V). Bound ||Zbus diag(S)||_inf
  // by path sums of |z| times downstream sums of |S|. Disk radius rho
  // satisfies alpha/(1-rho)<=rho, Lipschitz alpha/(1-rho)^2<1.
  const downstream=new Map(),path=new Map([[root,0]]);let alpha=0;
  for(const k of order.slice(1).reverse())downstream.set(k,abs(nodes.get(k).s)+children.get(k).reduce((s,c)=>s+downstream.get(c),0));
  for(const k of order.slice(1)){const e=edges.get(k),a=path.get(e.from)+abs(e.z)*downstream.get(k);path.set(k,a);alpha=Math.max(alpha,a);}
  const base={model:raw.basis,input:structuredClone(raw),stabilityChecked:false,protectionChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const missing=(status,certificate)=>({...base,status,certificate,solution:null,allProvidedNumericChecksPassed:false});
  if(!Number.isFinite(alpha)||alpha>=0.25-1e-12)return missing('outside-certified-domain',{alpha});
  const rho=2*alpha/(1+Math.sqrt(1-4*alpha)),lipschitz=alpha/(1-rho)**2,cert={alpha,rho,lipschitz};
  let u=new Map(order.map(k=>[k,[1,0]])),j,load,iterations=0,delta=Infinity;
  function currents(volts){const l=new Map(),f=new Map();for(const k of order.slice(1).reverse()){const a=conj(div(nodes.get(k).s,volts.get(k)));l.set(k,a);f.set(k,children.get(k).reduce((s,c)=>add(s,f.get(c)),a));}return {l,f};}
  for(let i=0;i<2000;i++){const {f}=currents(u),next=new Map([[root,[1,0]]]);delta=0;for(const k of order.slice(1)){const e=edges.get(k),w=sub(next.get(e.from),mul(e.z,f.get(k)));next.set(k,w);delta=Math.max(delta,abs(sub(w,u.get(k))));if(!Number.isFinite(delta)||abs(sub(w,[1,0]))>rho+1e-12)return missing('numerical-failure',cert);}u=next;iterations=i+1;if(delta*lipschitz/(1-lipschitz)<=1e-12&&delta<=1e-12)break;}
  if(delta>1e-12||delta*lipschitz/(1-lipschitz)>1e-12)return missing('iteration-not-converged',cert);
  ({l:load,f:j}=currents(u));const phase=v/Math.sqrt(3),volts=[],lines=[],checks=[];let loss=0,react=0,p=0,q=0,kvl=0,kcl=0;
  for(const k of order.slice(1)){const l=nodes.get(k),e=edges.get(k),w=u.get(k),a=j.get(k),I=abs(a)*phase,V=abs(w)*v;const L=3*I**2*e.z[0],Q=3*I**2*e.z[1];loss+=L;react+=Q;p+=l.p;q+=l.q;kvl=Math.max(kvl,abs(sub(sub(u.get(e.from),w),mul(e.z,a))));kcl=Math.max(kcl,abs(sub(a,children.get(k).reduce((s,c)=>add(s,j.get(c)),load.get(k)))));const min=check(V,l.lo,true),max=check(V,l.hi),amp=check(I,e.imax);checks.push(min,max,amp);volts.push({id:k,lineVoltageV:V,phaseVoltagePhasorV:scale(w,phase),minimumVoltage:min,maximumVoltage:max});lines.push({id:e.id,from:e.from,to:k,lineCurrentA:I,currentPhasorA:scale(a,phase),realLossW:L,reactiveAbsorptionVar:Q,current:amp});}
  const inlet=children.get(root).reduce((s,k)=>add(s,j.get(k)),[0,0]),[ps,qs]=scale(conj(inlet),v**2),ss=Math.hypot(ps,qs),residual=Math.max(kvl,kcl,Math.abs(ps-p-loss)/Math.max(1,ps,p+loss),Math.abs(qs-q-react)/Math.max(1,qs,q+react));
  if(!Number.isFinite(residual)||residual>1e-9)return missing('numerical-failure',cert);
  const capacity=check(ss,smax);checks.push(capacity);const status=checks.some(x=>x.status==='fail')?'fail':checks.some(x=>x.status==='requires-review')?'requires-review':'pass-given-inputs';
  return {...base,status,certificate:cert,allProvidedNumericChecksPassed:status==='pass-given-inputs',solution:{iterations,nodes:volts,branches:lines,sendingRealPowerW:ps,sendingReactivePowerVar:qs,sendingApparentVA:ss,realLossW:loss,reactiveAbsorptionVar:react,capacity,maxNormalizedResidual:residual}};
}
