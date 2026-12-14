/** Fixed public offset candidate: repeat section equilibrium, not whole-building approval. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {solveRcBiaxialDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
import {csv} from '../../dist/core/production-data.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const need=(v,m)=>{if(!v)throw Error(m);};
const [root,offset,out]=process.argv.slice(2);need(root&&offset&&out&&!fs.existsSync(out),'new output required');
const fixed={candidate:'4c9a1f21c17b821bb0c392b95686180319ef6109c0253fb1966e33f434fb049f',analysis:'f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3',trialReceipt:'6737ce8860815564f67b9f8c0f01ddbb9c130cccba69f7cfd7de542867ae352c'};
const read=(d,n,h)=>{const b=fs.readFileSync(path.join(d,n));need(sha(b)===h,'source pin '+n);return b;};
const c=JSON.parse(read(root,'analysis/calculation-4.json',fixed.analysis)),o=JSON.parse(read(offset,'offset-candidate.json',fixed.candidate)),r=JSON.parse(read(root,'trial/receipt.json',fixed.trialReceipt));
const g=JSON.parse(read(root,'trial/candidate-geometry.json',r.files['candidate-geometry.json']));
const old=read(root,'trial/section-trial.csv',r.files['section-trial.csv']).toString().replace(/^\ufeff/,'').trim().split(/\r?\n/).map(v=>v.slice(1,-1).split('\",\"'));const head=old.shift();
need(head.join(',')==='trialSHA256,actionSHA256,memberId,objectId,caseId,station_m,N,Vy,Vz,T,My,Mz,RcN_kN,RcMx_kNm,RcMy_kNm,converged,scaledResidual,independentScaledError,strain,gx_per_mm,gy_per_mm','old CSV contract');
need(c.sourceModelHash===o.sourceModelSHA256&&c.sourceModelHash===g.sourceModelSHA256&&o.analysisSHA256===fixed.analysis&&o.parentTrialSHA256===g.trialHash&&o.adoptionAllowed===false&&c.engineeringApproved===false,'revision/status');
const previous=new Map(old.map(v=>[[v[2],v[4],Number(v[5])].join('|'),v]));need(previous.size===6240&&old.length===6240,'old coverage');
// Independent rectangular integration: split x at band intersections with horizontal edges,
// then split y at strain transitions; tensor Gauss rule, not the kernel's polygon clipping.
function integral(s,f){
 const {center:e,gradientXPerMm:gx,gradientYPerMm:gy}=f,c=s.concrete,st=s.steel,ey=st.yieldMPa/st.modulusMPa;
 const gauss=[[-Math.sqrt(3/5),5/9],[0,8/9],[Math.sqrt(3/5),5/9]],sum=[0,0,0];
 const breaks=(a,b,extra)=>[a,...extra.filter(x=>x>a&&x<b).sort((x,y)=>x-y),b];
 function rect(x0,x1,y0,y1,bands,stress,sign){
  const xs=breaks(x0,x1,gx?bands.flatMap(v=>[y0,y1].map(y=>(v-e-gy*y)/gx)):[]);
  for(let i=1;i<xs.length;i++){const dx=(xs[i]-xs[i-1])/2,cx=(xs[i]+xs[i-1])/2;
   for(const [a,w] of gauss){const x=cx+dx*a,ys=breaks(y0,y1,gy?bands.map(v=>(v-e-gx*x)/gy):[]);
    for(let j=1;j<ys.length;j++){const dy=(ys[j]-ys[j-1])/2,cy=(ys[j]+ys[j-1])/2;
     for(const [b,z] of gauss){const y=cy+dy*b,F=sign*w*z*dx*dy*stress(e+gx*x+gy*y);sum[0]+=F;sum[1]+=F*y;sum[2]+=F*x;}
    }
   }
  }
 }
 const concrete=v=>v<=0?0:v>=c.peakStrain?c.strengthMPa:c.strengthMPa*(2*v/c.peakStrain-(v/c.peakStrain)**2),steel=v=>Math.max(-st.yieldMPa,Math.min(st.yieldMPa,v*st.modulusMPa));
 rect(-s.widthMm/2,s.widthMm/2,-s.depthMm/2,s.depthMm/2,[0,c.peakStrain],concrete,1);
 for(const p of s.patches){const b=[p.xMm-p.widthMm/2,p.xMm+p.widthMm/2,p.yMm-p.depthMm/2,p.yMm+p.depthMm/2];rect(...b,[0,c.peakStrain],concrete,-1);rect(...b,[-ey,ey],steel,1);}
 return [sum[0]/1000,sum[1]/1e6,sum[2]/1e6];
}
const keys=['N','Vy','Vz','T','My','Mz'];const source='Public synthetic RC offset trial only';
const result=[['candidateSHA256','analysisSHA256','memberId','objectId','caseId','station_m',...keys,'axialKN','momentXKNm','momentYKNm','converged','scaledResidual','independentScaledError','oldWitnessScaledError','strain','gx_per_mm','gy_per_mm','sectionInputSHA256']];
const counts={};let maxResidual=0,maxIndependent=0,maxOld=0,oldInvalid=0,failed=0;const cases=[...c.loadCases,...c.combinations];
need(cases.length===3&&Object.keys(o.sectionPatchesByMember).length===160&&g.members.length===160,'model coverage');
for(const ca of cases){need(ca.members.length===160,'case coverage');for(const m of ca.members){const gm=g.members.find(x=>x.memberId===m.id);need(gm&&gm.objectId===m.objectId&&m.samples.length===13,'member identity');const patches=o.sectionPatchesByMember[m.id];need(patches?.length===4&&patches.every(p=>g.section.patches.some(q=>p.id===q.id&&p.widthMm===q.widthMm&&p.depthMm===q.depthMm&&p.source===q.source)),'section patch identity');const section={...g.section,patches};
 for(const a of m.samples){const key=[m.id,ca.selection.id,a.x].join('|'),p=previous.get(key);need(p&&p[0]===g.trialHash&&p[3]===m.objectId&&keys.every((k,i)=>Number(p[6+i])===a[k])&&p[15]==='true','old action identity');previous.delete(key);
 const demand={axialKN:-a.N/1000,momentXKNm:-a.My/1000,momentYKNm:a.Mz/1000,source};const target=[demand.axialKN,demand.momentXKNm,demand.momentYKNm];const error=v=>Math.max(...v.map((x,i)=>Math.abs(x-target[i])/Math.max(1,Math.abs(target[i]))));
 const oldError=error(integral(section,{center:Number(p[18]),gradientXPerMm:Number(p[19]),gradientYPerMm:Number(p[20])}));maxOld=Math.max(maxOld,oldError);if(oldError>1e-8)oldInvalid++;
 const check=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.id,objectId:m.objectId,sourceResultSHA256:fixed.analysis,section,demand});maxResidual=Math.max(maxResidual,check.maxScaledResidual);let e=null;if(check.converged){e=error(integral(section,check.witness.strain));maxIndependent=Math.max(maxIndependent,e);}const ok=check.converged&&e<=1e-8;if(!ok)failed++;counts[ca.selection.id]=(counts[ca.selection.id]??0)+1;
 result.push([fixed.candidate,fixed.analysis,m.id,m.objectId,ca.selection.id,a.x,...keys.map(k=>a[k]),...target,check.converged,check.maxScaledResidual,e,oldError,check.witness?.strain.center??null,check.witness?.strain.gradientXPerMm??null,check.witness?.strain.gradientYPerMm??null,check.inputSHA256]);
 }
}}
need(previous.size===0&&result.length===6241,'station coverage');
const tmp=fs.mkdtempSync(path.join(path.dirname(out),'.offset-recheck-'));try{const payload=csv(result);fs.writeFileSync(path.join(tmp,'section-recheck.csv'),payload);need(fs.readFileSync(path.join(tmp,'section-recheck.csv'),'utf8')===payload,'CSV readback');const evidence={candidateSHA256:fixed.candidate,analysisSHA256:fixed.analysis,sourceModelSHA256:c.sourceModelHash,members:160,stations:result.length-1,counts,failed,maxResidual,maxIndependent,oldInvalid,maxOld,oldWitnessReused:false,adoptionAllowed:false,engineeringApproved:false,limitations:'Section equilibrium against retained actions only, not a capacity surface, new stiffness model, whole-building reanalysis or compliance. Remaining joint hoops/anchors unresolved.',files:{'section-recheck.csv':sha(Buffer.from(payload))}};fs.writeFileSync(path.join(tmp,'receipt.json'),JSON.stringify(evidence,null,2)+'\n');fs.renameSync(tmp,out);console.log(JSON.stringify(evidence,null,2));}catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e;}
