/** Fixed public #320/#322 frame, explicit RC trial only; never adopts a BIM revision. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {solveRcBiaxialDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
import {createRcLongitudinalBarSolids} from '../../dist/core/structural-detailing/rc-longitudinal-bar-solids.js';
import {createRcClosedHoopGeometry} from '../../dist/core/structural-detailing/rc-closed-hoop-geometry.js';
import {screenRcClosedHoopShearTorsion} from '../../dist/core/structural-detailing/rc-closed-hoop-shear-torsion.js';
import {checkRcLinkBarClearance} from '../../dist/core/structural-detailing/rc-link-bar-clearance.js';
import {csv,hashJSON} from '../../dist/core/production-data.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const need=(v,m)=>{if(!v)throw Error(m);};
const read=(d,n)=>fs.readFileSync(path.join(d,n));
const parse=b=>JSON.parse(b);
const close=(a,b,t=1e-8)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=t*Math.max(1,Math.abs(a),Math.abs(b));
const keys=['N','Vy','Vz','T','My','Mz'];
const fixed={receipt:'4933558aeb421d940fb30fdf9fefb81dc99b5dc4a880fc15c5efdaf32aed10f3',calculation:'f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3',actions:'e943f00d47dcfb253bf49b79868621321e7083f2f74d1111e4c5d72dbcd88425',manifest:'bfac5bb42017a904951ed6038c53574f0f12893e8370bc6ca94ccfc04dbac3f9'};
const source='Public synthetic RC trial, not approved material or code design';
const bars=[-145,145].flatMap(x=>[-145,145].map(y=>({id:`B${x}:${y}`,xMm:x,yMm:y,diameterMm:20})));
const side=Math.sqrt(Math.PI)*10;
const section={widthMm:400,depthMm:400,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},patches:bars.map(({id,xMm,yMm})=>({id,xMm,yMm,widthMm:side,depthMm:side,source}))};
const ring=createRcClosedHoopGeometry({diameterMm:10,outerWidthMm:340,outerHeightMm:340,innerRadiusMm:15,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:16,stationMm:0,geometrySource:source,densitySource:source});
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
function validate(rb,cb,ab,mb){
 for(const [k,b] of Object.entries({receipt:rb,calculation:cb,actions:ab,manifest:mb}))need(sha(b)===fixed[k],`stale or modified ${k}`);
 const r=parse(rb),c=parse(cb);need(r.syntheticOnly&&c.sourceRevision===1&&c.status==='calculated'&&c.converged&&c.engineeringApproved===false,'source status');
 const lines=ab.toString().trim().split(/\r?\n/).map(l=>l.split(','));const head=lines.shift();
 need(head.join(',')==='sourceRevision,sourceModelSHA256,retainedCalculationSHA256,caseId,memberId,objectId,sectionId,materialId,station_m,worldX_m,worldY_m,worldZ_m,N_N,Vy_N,Vz_N,T_Nm,My_Nm,Mz_Nm','CSV contract');
 const table=new Map();for(const a of lines){need(a.length===18&&a[0]==='1'&&a[1]===c.sourceModelHash&&a[2]===fixed.calculation,'row identity');const k=[a[3],a[4],Number(a[8])].join('|');need(!table.has(k),'duplicate station');table.set(k,a);}
 const members=new Map();const cases=[...c.loadCases,...c.combinations];need(cases.length===3&&c.input.members.length===160&&table.size===6240,'coverage');
 for(const m of c.input.members){const s=c.input.sections.find(s=>s.id===m.sectionId);need(s&&close(s.A,.16)&&close(s.Iy,.4**4/12)&&close(s.Iz,.4**4/12),'gross section mismatch');members.set(m.id,{m,actions:[]});}
 for(const ca of cases)for(const m of ca.members){const group=members.get(m.id);need(group&&m.objectId===group.m.objectId&&m.materialId===group.m.materialId&&m.sectionId===group.m.sectionId&&m.samples.length===13,'member identity');need(m.uniformLoad.forcePerLength.every(x=>x===0)&&m.uniformLoad.torsionPerLength===0,'nodal-only scope');
  for(const s of m.samples){const k=[ca.selection.id,m.id,s.x].join('|'),a=table.get(k);need(a&&a[5]===m.objectId&&a[6]===m.sectionId&&a[7]===m.materialId&&keys.every((v,i)=>close(Number(a[12+i]),s[v]))&&s.position.every((v,i)=>close(v,Number(a[9+i]))),'same-station mismatch');table.delete(k);group.actions.push({caseId:ca.selection.id,station:s.x,axes:m.localAxes,position:s.position,...Object.fromEntries(keys.map(k=>[k,s[k]]))});}
 }
 need(!table.size&&[...members.values()].every(g=>g.actions.length===39),'missing station');return {c,members};
}
const [input,receipts,out]=process.argv.slice(2);need(input&&receipts&&out,'usage: node frame-rc-trial.mjs results receipt-dir new-output');need(!fs.existsSync(out),'output must be new');
const rb=read(receipts,'receipt.json'),cb=read(input,'calculation-4.json'),ab=read(receipts,'concurrent-actions.csv'),mb=read(input,'manifest-4.json');const {c,members}=validate(rb,cb,ab,mb);
const negative={};for(const [name,args] of [['stale-receipt',[Buffer.concat([rb,Buffer.from(' ')]),cb,ab,mb]],['changed-calculation',[rb,Buffer.concat([cb,Buffer.from(' ')]),ab,mb]],['missing-station',[rb,cb,Buffer.from(ab.toString().split('\n').slice(0,-2).join('\n')),mb]]]){try{validate(...args);}catch(e){negative[name]=e.message;}need(negative[name],name);}
const trialHash=await hashJSON({section,ring:{diameterMm:10,outerWidthMm:340,innerRadiusMm:15},barEndCoverMm:20,hoopEndMm:50,stressMPa:300,pitchesMm:[100,150,200],densityKgM3:7850,source});
const records=[],geometry=[],schedule=[];let maxResidual=0,maxIndependent=0,maxShear=0,minGap=Infinity,blocked=0,failedStations=0,weakBlocked=0;
for(const {m,actions} of members.values()){
 const first=actions[0],origin=c.input.nodes.find(v=>v.id===m.from).position.map(v=>v*1000),end=c.input.nodes.find(v=>v.id===m.to).position.map(v=>v*1000),L=Math.hypot(...end.map((v,i)=>v-origin[i]));
 const [z,x,y]=first.axes;need(actions.every(a=>JSON.stringify(a.axes)===JSON.stringify(first.axes)),'local axes changed');
 const solids=createRcLongitudinalBarSolids({hostId:m.objectId,originMm:origin,endMm:end,sectionX:x,widthMm:400,heightMm:400,sideCoverMm:40,startCoverMm:20,endCoverMm:20,minimumGapMm:5,densityKgM3:7850,sides:24,bars,geometrySource:source,densitySource:source,clearanceSource:source});need(solids.axes.y.every((v,i)=>close(v,y[i]))&&solids.axes.z.every((v,i)=>close(v,z[i])),'right-hand axis mismatch');
 const actionHash=await hashJSON(actions);let ok=true;
 for(const a of actions){const demand={axialKN:-a.N/1000,momentXKNm:-a.My/1000,momentYKNm:a.Mz/1000,source};const r=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:m.id,objectId:m.objectId,sourceResultSHA256:fixed.calculation,section,demand});maxResidual=Math.max(maxResidual,r.maxScaledResidual);let err=null;
  if(r.converged){const target=[demand.axialKN,demand.momentXKNm,demand.momentYKNm],v=integral(section,r.witness.strain);err=Math.max(...v.map((x,i)=>Math.abs(x-target[i])/Math.max(1,Math.abs(target[i]))));maxIndependent=Math.max(maxIndependent,err);}
  if(!r.converged||err>1e-8){ok=false;failedStations++;}records.push([trialHash,actionHash,m.id,m.objectId,a.caseId,a.station,...keys.map(k=>a[k]),...Object.values(demand).slice(0,3),r.converged,r.maxScaledResidual,err,r.witness?.strain.center??null,r.witness?.strain.gradientXPerMm??null,r.witness?.strain.gradientYPerMm??null]);
 }
 const screenInput={format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:m.objectId,sourceActionSHA256:actionHash,model:{effectiveCellAreaMm2:ring.enclosedCenterlineAreaMm2,leverArmXmm:300,leverArmYmm:300,diameterUm:10000,steelYieldMPa:400,effectiveSteelStressMPa:300,cotTheta:1,geometrySource:source,steelSource:source,applicabilitySource:source},stations:{lengthUm:Math.round(L*1000),endCoverUm:20000,minimumClearGapUm:5000,firstCenterUm:50000,lastCenterUm:Math.round(L*1000)-50000,source},cases:actions.map(a=>({id:`${a.caseId}:${a.station}`,VxN:a.Vy,VyN:a.Vz,torqueNmm:1000*a.T,source})),candidates:[100,150,200].map(p=>({id:`P${p}`,maximumPitchUm:p*1000,source}))};
 const screen=screenRcClosedHoopShearTorsion(screenInput),selected=screen.trials.find(t=>t.id===screen.selectedCandidateId);const weak=screenRcClosedHoopShearTorsion({...screenInput,model:{...screenInput.model,effectiveSteelStressMPa:1e-6}});if(!weak.selectedCandidateId)weakBlocked++;
 if(!ok||!selected){blocked++;continue;}
 const stations=selected.layout.stationsUm.map(v=>v/1000);const gap=checkRcLinkBarClearance({hostId:m.objectId,lengthMm:L,minimumGapMm:1,geometrySource:source,clearanceSource:source,link:{diameterMm:10,maxChordErrorMm:.1,boundSource:source,polylineMm:[...ring.centerlineMm,ring.centerlineMm[0]]},stationsMm:stations,bars:bars.map(b=>({...b,startZMm:20,endZMm:L-20}))});
 if(!gap.pass){blocked++;continue;}minGap=Math.min(minGap,...gap.results.map(r=>r.lowerGapMm));
 const pitch=selected.effectivePitchUm/1000;const util=Math.max(...actions.map(a=>{const t=1000*a.T/(2*ring.enclosedCenterlineAreaMm2),u=a.Vy/600,v=a.Vz/600;return Math.max(Math.abs(u+t),Math.abs(u-t),Math.abs(v+t),Math.abs(v-t))*pitch/(Math.PI*25*300);}));need(close(util,selected.maxUtilization),'independent shear formula mismatch');maxShear=Math.max(maxShear,util);
 const longitudinal=solids.solids.map(({id,diameterMm,startMm,endMm,lengthMm,massKg})=>({id,diameterMm,startMm,endMm,lengthMm,massKg}));
 geometry.push({memberId:m.id,objectId:m.objectId,trialHash,actionHash,originMm:origin,axes:{x,y,z},longitudinal,stationsMm:stations});
 for(const b of longitudinal)schedule.push([trialHash,actionHash,m.id,m.objectId,b.id,'straight',b.diameterMm,b.lengthMm,b.massKg]);
 for(let i=0;i<stations.length;i++)schedule.push([trialHash,actionHash,m.id,m.objectId,`H${i+1}`,'nominal-closed-hoop',10,ring.centerlineLengthMm,ring.nominalMassKg]);
}
need(records.length===6240,'station count');need(geometry.length+blocked===160,'member count');
const bad=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'TEST',objectId:'TEST',sourceResultSHA256:fixed.calculation,section,demand:{axialKN:100000,momentXKNm:0,momentYKNm:0,source}});need(!bad.converged&&!bad.witness,'overload must not pass');negative.overload=bad.status;
fs.mkdirSync(out);const write=(n,v)=>fs.writeFileSync(path.join(out,n),v);const pretty=v=>JSON.stringify(v,null,2)+'\n';
write('section-trial.csv',csv([['trialSHA256','actionSHA256','memberId','objectId','caseId','station_m',...keys,'RcN_kN','RcMx_kNm','RcMy_kNm','converged','scaledResidual','independentScaledError','strain','gx_per_mm','gy_per_mm'],...records]));
write('candidate-quantity.csv',csv([['trialSHA256','actionSHA256','memberId','objectId','barId','kind','diameter_mm','length_mm','mass_kg'],...schedule]));
write('candidate-geometry.json',pretty({sourceRevision:1,sourceModelSHA256:c.sourceModelHash,retainedCalculationSHA256:fixed.calculation,trialHash,section,ring:{centerlineMm:ring.centerlineMm,diameterMm:ring.diameterMm,centerlineLengthMm:ring.centerlineLengthMm,nominalMassKg:ring.nominalMassKg},members:geometry,engineeringApproved:false,readyForConstruction:false}));
const files=Object.fromEntries(['section-trial.csv','candidate-quantity.csv','candidate-geometry.json'].map(n=>[n,sha(read(out,n))]));
const evidence={base:'e7198b11eb9734bc6df41fb95e2804e170ccecde',claim:7676511380,source:fixed,sourceModelSHA256:c.sourceModelHash,trialHash,stations:records.length,members:members.size,failedStations,blockedMembers:blocked,candidateMembers:geometry.length,longitudinalBars:schedule.filter(r=>r[5]==='straight').length,hoops:schedule.filter(r=>r[5]!=='straight').length,totalNominalMassKg:schedule.reduce((a,r)=>a+r[8],0),maxResidual,maxIndependent,maxIdealSteelUtilization:maxShear,minimumWithinHostGapMm:Number.isFinite(minGap)?minGap:null,weakSteelBlockedMembers:weakBlocked,negative,files,engineeringApproved:false,readyForConstruction:false,limitations:['Public fixed nodal-only frame; explicit new trial materials not actual or approved. Equivalent steel squares vs circular geometry; no stiffness feedback, continuous capacity, concrete strut, joint, anchorage, cross-host clearance, wall/slab/foundation, stability or seismic verification.','Ideal ring centerlines and straight cylinders are candidates, not fabrication or adoption. No actual-project denominator; source digest is retained file bytes, not task result hash.']};write('receipt.json',pretty(evidence));console.log(pretty(evidence));
