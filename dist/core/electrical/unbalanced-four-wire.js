/** Radial three-phase four-wire fixed PQ, balanced ideal source, diagonal
 * conductor impedances, phase-neutral loads, single neutral reference.
 * All powers per phase, RMS phasors; no ground-return path or mutual impedance. */
const add=([a,b],[c,d])=>[a+c,b+d],sub=([a,b],[c,d])=>[a-c,b-d],mul=([a,b],[c,d])=>[a*c-b*d,a*d+b*c];
const abs=z=>Math.hypot(...z),conj=([a,b])=>[a,-b],scale=([a,b],s)=>[a*s,b*s],div=(a,b)=>scale(mul(a,conj(b)),1/(b[0]**2+b[1]**2));
const sum=a=>a.reduce(add,[0,0]),phases=[0,1,2],conductors=[0,1,2,3];
const sourcePhases=[[1,0],[-.5,-Math.sqrt(3)/2],[-.5,Math.sqrt(3)/2]];
function record(o,keys){if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||Reflect.ownKeys(o).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(o,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function n(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
function id(x){if(typeof x!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(x))throw new TypeError('invalid id');return x;}
function array(a,len){if(!Array.isArray(a)||a.length!==len||Object.keys(a).length!==len||!Array.from({length:len},(_,i)=>Object.hasOwn(a,i)).every(Boolean))throw new TypeError('explicit ordered array required');return a;}
function check(actual,limit,min=false){return {actual,limit,status:(min?actual<limit:actual>limit)?'fail':Math.abs(actual-limit)<=1e-10*Math.max(1,actual,limit)&&!(actual===0&&limit===0)?'requires-review':'pass'};}
export function solveUnbalancedFourWire(raw){
  record(raw,['basis','sending','nodes','branches']);if(raw.basis!=='radial-four-wire-phase-neutral-pq')throw new TypeError('unsupported basis');
  const s=raw.sending;record(s,['id','phaseVoltageV','maximumSumPhaseApparentVA','source']);const root=id(s.id),v=n(s.phaseVoltageV,1,1e6),smax=n(s.maximumSumPhaseApparentVA,0,1e12);source(s.source);
  if(!Array.isArray(raw.nodes)||!Array.isArray(raw.branches)||raw.nodes.length<1||raw.nodes.length>500||raw.nodes.length!==raw.branches.length)throw new RangeError('1–500 nodes and one incoming branch each required');
  const nodes=new Map(),edges=new Map(),children=new Map([[root,[]]]);
  for(const l of raw.nodes){record(l,['id','phaseLoads','minimumPhaseVoltageV','maximumPhaseVoltageV','maximumNegativeSequenceRatio','source']);const k=id(l.id);if(k===root||nodes.has(k))throw new TypeError('duplicate node');source(l.source);const p=array(l.phaseLoads,3).map(x=>{record(x,['realPowerW','reactivePowerVar']);return [n(x.realPowerW,0,1e9),n(x.reactivePowerVar,0,1e9)];});const lo=n(l.minimumPhaseVoltageV,1,1e6),hi=n(l.maximumPhaseVoltageV,lo,1e6);nodes.set(k,{p,s:p.map(z=>scale(z,1/v**2)),lo,hi,unbalance:n(l.maximumNegativeSequenceRatio,0,1)});children.set(k,[]);}
  const ids=new Set();for(const b of raw.branches){record(b,['id','from','to','conductors','source']);const k=id(b.id),a=id(b.from),c=id(b.to);if(ids.has(k)||!children.has(a)||!nodes.has(c)||a===c||edges.has(c))throw new TypeError('invalid radial branch');source(b.source);ids.add(k);const wires=array(b.conductors,4).map(w=>{record(w,['resistanceOhm','reactanceOhm','maximumCurrentA']);return {z:[n(w.resistanceOhm,0,1e4),n(w.reactanceOhm,0,1e4)],imax:n(w.maximumCurrentA,0,1e9)};});edges.set(c,{id:k,from:a,wires});children.get(a).push(c);}
  const order=[root];for(let i=0;i<order.length;i++)order.push(...children.get(order[i]));if(order.length!==nodes.size+1)throw new TypeError('disconnected or cyclic topology');
  const tail=order.slice(1),reverse=tail.slice().reverse(),down=new Map(),bounds=new Map([[root,[0,0,0]]]);let alpha=0;
  // Normalize phase-neutral voltages by source phase voltage. Each phase drop
  // is Z_phase*I_phase + Z_neutral*sum(I_phase). Triangle bounds include
  // all downstream phases in neutral term, even when balanced cancellation occurs.
  for(const k of reverse)down.set(k,phases.map(i=>abs(nodes.get(k).s[i])+children.get(k).reduce((a,c)=>a+down.get(c)[i],0)));
  for(const k of tail){const e=edges.get(k),d=down.get(k),total=d.reduce((a,b)=>a+b,0),b=phases.map(i=>bounds.get(e.from)[i]+abs(e.wires[i].z)*d[i]+abs(e.wires[3].z)*total);bounds.set(k,b);alpha=Math.max(alpha,...b);}
  const base={model:raw.basis,input:structuredClone(raw),stabilityChecked:false,protectionChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const missing=(status,certificate)=>({...base,status,certificate,solution:null,allProvidedNumericChecksPassed:false});
  if(!Number.isFinite(alpha)||alpha>=.25-1e-12)return missing('outside-certified-domain',{alpha});
  const rho=2*alpha/(1+Math.sqrt(1-4*alpha)),lipschitz=alpha/(1-rho)**2,certificate={alpha,rho,lipschitz};
  let u=new Map(order.map(k=>[k,sourcePhases])),iterations=0,delta=Infinity;
  function currents(volts){const load=new Map(),flow=new Map();for(const k of reverse){const a=phases.map(i=>conj(div(nodes.get(k).s[i],volts.get(k)[i])));load.set(k,a);flow.set(k,phases.map(i=>add(a[i],sum(children.get(k).map(c=>flow.get(c)[i])))));}return {load,flow};}
  for(let j=0;j<2000;j++){const {flow}=currents(u),next=new Map([[root,sourcePhases]]);delta=0;for(const k of tail){const e=edges.get(k),f=flow.get(k),neutral=mul(e.wires[3].z,sum(f)),w=phases.map(i=>sub(sub(next.get(e.from)[i],mul(e.wires[i].z,f[i])),neutral));next.set(k,w);for(const i of phases){delta=Math.max(delta,abs(sub(w[i],u.get(k)[i])));if(!Number.isFinite(delta)||abs(sub(w[i],sourcePhases[i]))>rho+1e-12)return missing('numerical-failure',certificate);}}u=next;iterations=j+1;if(delta<=1e-12&&delta*lipschitz/(1-lipschitz)<=1e-12)break;}
  if(delta>1e-12||delta*lipschitz/(1-lipschitz)>1e-12)return missing('iteration-not-converged',certificate);
  const {load,flow}=currents(u),neutral=new Map([[root,[0,0]]]),volts=[],lines=[],checks=[];let loss=0,react=0,p=0,q=0,kvl=0,kcl=0;
  const a=sourcePhases[2],a2=sourcePhases[1];
  for(const k of tail){const e=edges.get(k),l=nodes.get(k),w=u.get(k),f=flow.get(k),j=[...f,scale(sum(f),-1)],nn=sub(neutral.get(e.from),mul(e.wires[3].z,j[3]));neutral.set(k,nn);
    const pos=scale(sum([w[0],mul(a,w[1]),mul(a2,w[2])]),1/3),neg=scale(sum([w[0],mul(a2,w[1]),mul(a,w[2])]),1/3),ratio=abs(neg)/abs(pos);if(!Number.isFinite(ratio))return missing('numerical-failure',certificate);
    const phase=phases.map(i=>{const V=abs(w[i])*v,min=check(V,l.lo,true),max=check(V,l.hi);checks.push(min,max);p+=l.p[i][0];q+=l.p[i][1];const va=add(w[i],nn),vp=add(u.get(e.from)[i],neutral.get(e.from));kvl=Math.max(kvl,abs(sub(sub(vp,va),mul(e.wires[i].z,j[i]))));kcl=Math.max(kcl,abs(sub(f[i],add(load.get(k)[i],sum(children.get(k).map(c=>flow.get(c)[i]))))));return {phase:'ABC'[i],voltageV:V,phaseNeutralPhasorV:scale(w[i],v),conductorToSourceNeutralPhasorV:scale(va,v),minimumVoltage:min,maximumVoltage:max};});
    kvl=Math.max(kvl,abs(sub(sub(neutral.get(e.from),nn),mul(e.wires[3].z,j[3]))));
    const unbalance=check(ratio,l.unbalance);checks.push(unbalance);volts.push({id:k,phases:phase,neutralDisplacementPhasorV:scale(nn,v),neutralDisplacementV:abs(nn)*v,negativeSequenceRatio:ratio,unbalance});
    const wires=conductors.map(i=>{const I=abs(j[i])*v,L=I**2*e.wires[i].z[0],Q=I**2*e.wires[i].z[1],current=check(I,e.wires[i].imax);loss+=L;react+=Q;checks.push(current);return {conductor:'ABCN'[i],currentA:I,currentPhasorA:scale(j[i],v),realLossW:L,reactiveAbsorptionVar:Q,current};});lines.push({id:e.id,from:e.from,to:k,conductors:wires});
  }
  const inlet=phases.map(i=>sum(children.get(root).map(c=>flow.get(c)[i]))),powers=phases.map(i=>scale(mul(sourcePhases[i],conj(inlet[i])),v**2)),[ps,qs]=sum(powers),scalarVA=powers.reduce((s,z)=>s+abs(z),0),residual=Math.max(kvl,kcl,Math.abs(ps-p-loss)/Math.max(1,ps,p+loss),Math.abs(qs-q-react)/Math.max(1,qs,q+react));
  if(!Number.isFinite(residual)||residual>1e-9)return missing('numerical-failure',certificate);const capacity=check(scalarVA,smax);checks.push(capacity);const status=checks.some(x=>x.status==='fail')?'fail':checks.some(x=>x.status==='requires-review')?'requires-review':'pass-given-inputs';
  return {...base,status,certificate,allProvidedNumericChecksPassed:status==='pass-given-inputs',solution:{iterations,nodes:volts,branches:lines,sendingPhasePowersVA:powers,sendingRealPowerW:ps,sendingReactivePowerVar:qs,sendingVectorApparentVA:Math.hypot(ps,qs),sendingSumPhaseApparentVA:scalarVA,sendingNeutralCurrentA:abs(sum(inlet))*v,realLossW:loss,reactiveAbsorptionVar:react,capacity,maxNormalizedResidual:residual}};
}
