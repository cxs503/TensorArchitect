/** Fixed public synthetic four-storey trial. Uncracked transformed stiffness, never adoption. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runFrame3DLoadCombinations} from '../../dist/core/structural-frame3d.js';
import {solveRcBiaxialDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
import {evaluateRcBiaxialStrain} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
import {screenRcClosedHoopShearTorsion} from '../../dist/core/structural-detailing/rc-closed-hoop-shear-torsion.js';
import {csv} from '../../dist/core/production-data.js';
const need=(b,m)=>{if(!b)throw Error(m)}, sha=b=>createHash('sha256').update(b).digest('hex'), pretty=x=>JSON.stringify(x,null,2)+'\n', dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0), close=(a,b,t=1e-9)=>Math.abs(a-b)<=t*Math.max(1,Math.abs(a),Math.abs(b));
const [root,out]=process.argv.slice(2);need(root&&out&&!fs.existsSync(out),'new output required');
const pins={'analysis/calculation-4.json':'f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3','trial/candidate-geometry.json':'0371f5edce908052632253a7f24c6323965308e2a04fcf36f1419969fb693d69','result/candidate.json':'bc71781e684c5ad454bddda6865d650d2332253051f926957b1468d79711e943','result/receipt.json':'f37f60ced54c9ab37d3ea8af2f1e94745d6b7631cd2461eb00dc64552b71138b','recheck/receipt.json':'79b0b36394e81d5d26b8da45bbd58cdf53dcfe527642bc08f4995b4f99ca44e4','recheck/section-recheck.csv':'b8d44a76fbce6f2421fb87a92cf81d2142a6da09205c126ad60680dd4e72ac65'};
const bytes=n=>{const b=fs.readFileSync(path.join(root,n));need(sha(b)===pins[n],'stale or modified '+n);return b}, get=n=>JSON.parse(bytes(n));
const old=get('analysis/calculation-4.json'), g=get('trial/candidate-geometry.json'), c=get('result/candidate.json'), receipt=get('result/receipt.json'), r=get('recheck/receipt.json');
const oldRows=bytes('recheck/section-recheck.csv').toString().replace(/^\ufeff/,'').trim().split(/\r?\n/).slice(1).map(l=>l.slice(1,-1).split('\",\"'));
const oldByKey=new Map(oldRows.map(v=>[[v[2],v[4],Number(v[5])].join('|'),v]));
need(oldByKey.size===6240&&oldRows.length===6240&&old.sourceRevision===1&&old.sourceModelHash===c.sourceModelSHA256&&g.sourceModelSHA256===c.sourceModelSHA256&&receipt.candidateSHA256===pins['result/candidate.json']&&r.analysisSHA256===pins['analysis/calculation-4.json']&&r.failed===0&&c.adoptionAllowed===false&&old.engineeringApproved===false,'version/status');
const model=old.input, source='Public synthetic uncracked fully bonded transformed elastic section, nodal-load sensitivity only; no adoption';
need(model.nodes.length===80&&model.members.length===160&&model.loadCases.every(x=>!x.gravity&&!x.memberLoads.length)&&model.sections.length===1&&model.materials.length===1&&model.materials[0].E===30e9&&model.sections[0].A===.16,'fixed model scope');
const ratio=g.section.steel.modulusMPa*1e6/model.materials[0].E, alpha=ratio-1;
const geom=new Map(g.members.map(m=>[m.memberId,m])), mapping=new Map();
for(const ch of c.chains)for(const [host,id] of ch.sources){const key=host+'|'+id;need(!mapping.has(key),'duplicate chain host');mapping.set(key,ch)}
need(mapping.size===640&&geom.size===160&&c.hoops.length===3232,'candidate coverage');
const rows=[['memberId','objectId','axis','originalA_m2','originalIy_m4','originalIz_m4','offsetA_m2','offsetIy_m4','offsetIz_m4','J_retained_m4']];
function transformed(patches,host){
 const d=.02,a=Math.PI*d*d/4,i=Math.PI*d**4/64, pts=patches.map(p=>[p.xMm/1000,p.yMm/1000]);
 need(pts.length===4&&pts.every(p=>p.every(x=>Math.abs(x)+d/2<.2))&&close(pts.reduce((s,p)=>s+p[0],0),0)&&close(pts.reduce((s,p)=>s+p[1],0),0)&&close(pts.reduce((s,p)=>s+p[0]*p[1],0),0),'unsupported eccentric or coupled section '+host);
 return {A:.16+alpha*4*a,Iy:.4**4/12+alpha*pts.reduce((s,p)=>s+i+a*p[1]**2,0),Iz:.4**4/12+alpha*pts.reduce((s,p)=>s+i+a*p[0]**2,0),J:model.sections[0].J};
}
const a=structuredClone(model), b=structuredClone(model);a.id+='-transformed-original';b.id+='-transformed-offset';for(const m of [a,b]){m.basis={source,sourceDocumentHash:null,confirmedBy:null};m.assumptions.push(source);m.sections=[];}
for(let j=0;j<model.members.length;j++){
 const m=model.members[j], gm=geom.get(m.id), patches=c.sectionPatchesByMember[m.id];need(gm?.objectId===m.objectId&&patches?.length===4,'missing host');
 for(const p of patches){const ch=mapping.get(m.id+'|'+p.id);need(ch?.diameterMm===20&&gm.longitudinal.some(q=>q.id===p.id&&q.diameterMm===20),'chain identity');const v=ch.startMm.map((x,k)=>x-gm.originMm[k]);need(close(dot(v,gm.axes.x),p.xMm)&&close(dot(v,gm.axes.y),p.yMm),'section/world mismatch');}
 const p=transformed(g.section.patches,m.id),q=transformed(patches,m.id),id='TR-'+j;
 for(const [v,s] of [[a,p],[b,q]]){v.sections.push({id,...s,source});v.members[j].sectionId=id;}
 rows.push([m.id,m.objectId,gm.axes.z.findIndex(x=>Math.abs(x)===1),p.A,p.Iy,p.Iz,q.A,q.Iy,q.Iz,q.J]);
}
const base=runFrame3DLoadCombinations(model), pre=runFrame3DLoadCombinations(a), post=runFrame3DLoadCombinations(b), cases=x=>[...x.loadCases,...x.combinations];
need(base.inputHash===old.inputHash&&base.inputHash!==pre.inputHash&&pre.inputHash!==post.inputHash&&[base,pre,post].every(x=>x.converged&&x.status==='calculated'),'replay or variant solve failed');
const postText=pretty(post), postSHA=sha(postText), demandRows=[['candidateSHA256','analysisSHA256','memberId','objectId','caseId','station_m','N','Vy','Vz','T','My','Mz','axialKN','momentXKNm','momentYKNm','scaledResidual','oldWitnessScaledError','strain','gx_per_mm','gy_per_mm','sectionInputSHA256']];
let oldInvalid=0,maxOld=0,maxResidual=0,maxReplayDiff=0,maxShear=0;const actions=new Map(model.members.map(m=>[m.id,[]]));
for(let i=0;i<3;i++){
 const ca=cases(post)[i], orig=cases(old)[i], rep=cases(base)[i];need(ca.selection.id===orig.selection.id,'case identity');
 for(let j=0;j<ca.members.length;j++){
  const m=ca.members[j], q=orig.members[j], repm=rep.members[j];need(m.id===q.id&&q.id===repm.id&&m.samples.length===13,'member/sample identity');
  for(let k=0;k<13;k++){
   const v=m.samples[k], z=q.samples[k], z2=repm.samples[k], keys=['N','Vy','Vz','T','My','Mz'];maxReplayDiff=Math.max(maxReplayDiff,...keys.map(k=>Math.abs(z[k]-z2[k])));need(close(v.x,z.x),'station identity');
   const key=[m.id,ca.selection.id,v.x].join('|'), prev=oldByKey.get(key);need(prev&&prev[0]===c.parentOffsetSHA256&&prev[1]===pins['analysis/calculation-4.json']&&keys.every((k,i)=>Number(prev[6+i])===z[k]),'old witness identity');oldByKey.delete(key);
   const section={...g.section,patches:c.sectionPatchesByMember[m.id]}, demand={axialKN:-v.N/1000,momentXKNm:-v.My/1000,momentYKNm:v.Mz/1000,source};
   const oldWitness=evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain:{center:Number(prev[19]),gradientXPerMm:Number(prev[20]),gradientYPerMm:Number(prev[21]),source}}), err=Math.max(...['axialKN','momentXKNm','momentYKNm'].map(k=>Math.abs(oldWitness[k]-demand[k])/Math.max(1,Math.abs(demand[k]))));maxOld=Math.max(maxOld,err);if(err>1e-8)oldInvalid++;
   const w=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.id,objectId:m.objectId,sourceResultSHA256:postSHA,section,demand});need(w.converged&&w.maxScaledResidual<=1e-8,'new section failed '+key);maxResidual=Math.max(maxResidual,w.maxScaledResidual);
   demandRows.push([pins['result/candidate.json'],postSHA,m.id,m.objectId,ca.selection.id,v.x,...keys.map(k=>v[k]),demand.axialKN,demand.momentXKNm,demand.momentYKNm,w.maxScaledResidual,err,w.witness.strain.center,w.witness.strain.gradientXPerMm,w.witness.strain.gradientYPerMm,w.inputSHA256]);
   actions.get(m.id).push({id:ca.selection.id+':'+v.x,VxN:v.Vy,VyN:v.Vz,torqueNmm:v.T*1000,source});
  }
 }
}
need(maxReplayDiff<1e-8&&oldByKey.size===0&&demandRows.length===6241&&oldInvalid>0,'old result replay/invalidity');
const shearRows=[['candidateSHA256','analysisSHA256','memberId','objectId','maxIdealSteelUtilization','pitch_mm']];
for(const m of model.members){const gm=geom.get(m.id), ring=c.ringFamilies[gm.axes.z.findIndex(x=>Math.abs(x)===1)], L=cases(post)[0].members.find(x=>x.id===m.id).length*1000;
 const z=screenRcClosedHoopShearTorsion({format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:m.objectId,sourceActionSHA256:sha(pretty(actions.get(m.id))),model:{effectiveCellAreaMm2:ring.enclosedCenterlineAreaMm2,leverArmXmm:ring.leverArmXmm,leverArmYmm:ring.leverArmYmm,diameterUm:10000,steelYieldMPa:400,effectiveSteelStressMPa:300,cotTheta:1,geometrySource:source,steelSource:source,applicabilitySource:source},stations:{lengthUm:Math.round(L*1000),endCoverUm:20000,minimumClearGapUm:5000,firstCenterUm:50000,lastCenterUm:Math.round(L*1000)-50000,source},cases:actions.get(m.id),candidates:[{id:'P200',maximumPitchUm:200000,source}]});
 const t=z.trials[0];need(z.selectedCandidateId==='P200'&&t.layout.stationsUm.length===gm.stationsMm.length&&t.layout.stationsUm.every((s,i)=>s===Math.round(gm.stationsMm[i]*1000)),'new shear screen/geometry failed');maxShear=Math.max(maxShear,t.maxUtilization);shearRows.push([pins['result/candidate.json'],postSHA,m.id,m.objectId,t.maxUtilization,t.effectivePitchUm/1000]);
}
const files={'base.json':pretty(base),'original-transformed.json':pretty(pre),'offset-transformed.json':postText,'sections.csv':csv(rows),'section-recheck.csv':csv(demandRows),'shear-recheck.csv':csv(shearRows)};
const evidence={pins,sourceModelSHA256:c.sourceModelSHA256,analysisSHA256:postSHA,modelInputHash:post.inputHash,stations:demandRows.length-1,members:model.members.length,oldInvalid,maxOld,maxResidual,maxReplayDiff,maxShear,caseSummaries:[base,pre,post].map(x=>cases(x).map(v=>({id:v.selection.id,maxNodalDisplacement:v.maxNodalDisplacement,residuals:v.residuals}))),files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(v)])),independentAcceptance:false,adoptionAllowed:false,engineeringApproved:false,readyForConstruction:false,realProjectCoverageDenominator:null,limitations:'Gross uncracked fully bonded sensitivity only; circles replace concrete by (Es/Ec-1), J and nodal loads held fixed; no self-weight, cracking, bond, anchorage, wall/slab/foundation, dynamics, seismic or code approval.'};
const tmp=fs.mkdtempSync(path.join(path.dirname(out),'.feedback-'));try{for(const [k,v] of Object.entries(files))fs.writeFileSync(path.join(tmp,k),v);fs.writeFileSync(path.join(tmp,'draft.json'),pretty(evidence));fs.renameSync(tmp,out);}catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e;}console.log(pretty(evidence));
