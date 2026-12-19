/** WP-011: same-revision editable footing candidate reference. */
import {buildFootingStripTrial} from './footing-pressure-handoff.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {checkJSON,hashJSON,sha256,utf8,csv,escapeHTML,validateFileNames} from '../production-data.js';
export function renderFootingTrialViews(footing,trial,assignment,bars,label){
 const fail=m=>{throw new RangeError(m);};
 const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
 const {lengthM:L,widthM:B,centerM:c}=footing,h=trial.thicknessMm;
 if(!Array.isArray(c)||c.length!==3||!c.every(Number.isFinite)||![L,B,h].every(x=>Number.isFinite(x)&&x>0)||!near(trial.topElevationM,c[2])||!/^[a-f0-9]{64}$/.test(label))fail('Invalid reference dimensions or binding');
 const bounds=assignment.faceOffsetsM;
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||!(bounds[0]>-L/2&&bounds[0]<bounds[1]&&bounds[1]<L/2&&bounds[2]>-B/2&&bounds[2]<bounds[3]&&bounds[3]<B/2))fail('Invalid reviewed face bounds');
 const local=p=>{if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))fail('Invalid bar coordinate');return p.map((v,i)=>(v-c[i])*1000);};
 const seen=new Set(),by={X:[],Y:[]};
 for(const b of bars){
  if(b.footingId!==footing.id||b.objectId!==footing.objectId||!['X','Y'].includes(b.axis)||typeof b.id!=='string'||seen.has(b.id)||!Number.isFinite(b.diameterMm)||b.diameterMm<=0)fail('Bar identity or diameter');
  seen.add(b.id);const a=local(b.startM),z=local(b.endM),i=b.axis==='X'?0:1,j=1-i,d=b.diameterMm;
  if(!near(a[j],z[j])||!near(a[2],z[2])||!(z[i]>a[i])||!near((z[i]-a[i])/1000,b.lengthM)||
   a[0]<-L*500-1e-6||z[0]>L*500+1e-6||a[1]<-B*500-1e-6||z[1]>B*500+1e-6||a[2]-d/2<-h-1e-6||a[2]+d/2>1e-6)fail('Bar coordinate or length mismatch');
  by[b.axis].push({a,z,d,id:b.id});
 }
 for(const axis of ['X','Y']){
  const v=by[axis],a=trial.axes[axis],i=axis==='X'?0:1,j=1-i;
  if(v.length!==a.count||v.length<2||v.some(b=>!near(b.d,a.diameterMm)))fail('Incomplete explicit bar coverage');
  v.sort((a,b)=>a.a[j]-b.a[j]);
  if(v.some((b,k)=>k&&b.a[j]-v[k-1].a[j]<=b.d))fail('Overlapping bar stations');
 }
 const plan=[],sx=[],sy=[],line=(t,a,b,layer='FRAME')=>t.push({type:'line',a,b,layer});
 const box=(t,x,y,X,Y,layer='FRAME')=>{const p=[[x,y],[X,y],[X,Y],[x,Y]];p.forEach((a,i)=>line(t,a,p[(i+1)%4],layer));};
 const note=(t,value,at,size=8)=>t.push({type:'text',value,at,size,layer:'NOTE'});
 const barLayer=axis=>axis==='X'?'GEOMETRY':'SYSTEM';
 box(plan,-L*500,-B*500,L*500,B*500);
 box(plan,bounds[0]*1000,bounds[2]*1000,bounds[1]*1000,bounds[3]*1000,'TABLE');
 for(const axis of ['X','Y'])for(const b of by[axis])line(plan,b.a.slice(0,2),b.z.slice(0,2),barLayer(axis));
 note(plan,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[-L*500,B*500+70]);
 note(plan,'LOCAL PLAN mm; X / Y bottom bar centrelines; TABLE = reviewed column face',[-L*500,B*500+45]);
 note(plan,'BINDING SHA256 '+label,[-L*500,B*500+20],5);
 const cuts={};
 for(const [axis,t,long] of [['X',sx,L],['Y',sy,B]]){
  const i=axis==='X'?0:1,j=1-i,other=axis==='X'?'Y':'X';
  const b=by[axis].reduce((a,b)=>Math.abs(b.a[j])<Math.abs(a.a[j])?b:a);
  const station=b.a[j];cuts[axis]={stationMm:station,longitudinalBarId:b.id};
  box(t,-long*500,-h,long*500,0);
  line(t,[b.a[i],b.a[2]],[b.z[i],b.z[2]],barLayer(axis));
  for(const q of by[other]){
   if(station<q.a[j]-1e-6||station>q.z[j]+1e-6)fail('Section cut does not intersect transverse bar');
   t.push({type:'circle',center:[q.a[i],q.a[2]],radius:q.d/2,layer:barLayer(other)});
  }
  note(t,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[-long*500,70]);
  note(t,axis+' SECTION mm; transverse station '+station.toFixed(6)+'; top z=0',[-long*500,45]);
  note(t,'BINDING SHA256 '+label,[-long*500,20],5);
 }
 return {planDxf:exportProductionSheetDXF({primitives:plan}),sectionXDxf:exportProductionSheetDXF({primitives:sx}),sectionYDxf:exportProductionSheetDXF({primitives:sy}),cuts};
}

/** Recompute current strip trial; issue only pressure-component reference files. */
export async function buildFootingTrialReference(combination,expected,assignments,trials){
 for(const v of [combination,expected,assignments,trials])checkJSON(v);
 [combination,expected,assignments,trials]=[combination,expected,assignments,trials].map(v=>structuredClone(v));
 const strip=await buildFootingStripTrial(combination,expected,assignments,trials);
 const stripSHA256=await hashJSON(strip),feet=combination.results[0].request.model.footings??[],files=[],coverage=[];
 let bytesTotal=0;
 const add=async(name,content)=>{
  const bytes=utf8.encode(content).length;bytesTotal+=bytes;
  if(bytesTotal>64*1024*1024)throw new RangeError('Footing reference byte budget exceeded');
  files.push({name,content,bytes,sha256:await sha256(content)});
 };
 for(const [i,f] of feet.entries()){
  const src=strip.coverage.find(v=>v.footingId===f.id),row={...src,barCount:null,nominalMassKg:null,fileNames:[]};
  coverage.push(row);
  if(src.status!=='pressure-component-equilibrium-witness')continue;
  const trial=trials.find(t=>t.footingId===f.id),assignment=assignments.find(a=>a.footingId===f.id);
  const bars=strip.geometry.filter(b=>b.footingId===f.id),actions=strip.records.filter(a=>a.footingId===f.id);
  if(!trial||!assignment||actions.length!==4*combination.results.length||actions.some(a=>!a.witness.converged||!Number.isFinite(a.witness.maxScaledResidual)||a.witness.maxScaledResidual>1e-8))throw new RangeError('Incomplete footing reference source');
  const binding={sourceRevision:strip.sourceRevision,sourceModelSHA256:strip.sourceModelSHA256,combinationSHA256:strip.combinationSHA256,stripSHA256,footingId:f.id,objectId:f.objectId,geometrySHA256:await hashJSON(bars),actionSHA256:await hashJSON(actions)};
  const bindingSHA256=await hashJSON(binding),d=renderFootingTrialViews(f,trial,assignment,bars,bindingSHA256);
  const nominalMassKg=bars.reduce((s,b)=>s+b.massKg,0);
  const schedule=csv([['id','axis','diameterMm','lengthM','massKg','bindingSHA256'],...bars.map(b=>[b.id,b.axis,b.diameterMm,b.lengthM,b.massKg,bindingSHA256])]);
  const calc={binding,bindingSHA256,footing:f,assignment,trial,actions,nominalMassKg,cuts:d.cuts,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
  const summary=actions.map(a=>'<tr>'+[a.caseId,a.face,a.forceN,a.momentNm,a.witness.maxScaledResidual].map(v=>'<td>'+escapeHTML(v)+'</td>').join('')+'</tr>').join('');
  const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Footing reference</title><h1>Footing '+escapeHTML(f.objectId)+'</h1><p>REFERENCE ONLY - NOT FOR CONSTRUCTION. Upward pressure component equilibrium only, not capacity, net design load or code check.</p><p>Binding '+bindingSHA256+'</p><p>Revision '+escapeHTML(strip.sourceRevision)+'; '+bars.length+' straight bars; nominal mass '+nominalMassKg+' kg.</p><table border="1"><thead><tr><th>Case</th><th>Face</th><th>Force N</th><th>Moment Nm</th><th>Scaled residual</th></tr></thead><tbody>'+summary+'</tbody></table></html>\n';
  const prefix='footings/footing-'+String(i+1).padStart(4,'0')+'/';
  for(const [name,content] of [['plan.dxf',d.planDxf],['section-x.dxf',d.sectionXDxf],['section-y.dxf',d.sectionYDxf],['geometry.json',JSON.stringify(bars)+'\n'],['calculation.json',JSON.stringify(calc,null,2)+'\n'],['calculation.html',html],['schedule.csv',schedule]]){
   await add(prefix+name,content);row.fileNames.push(prefix+name);
  }
  Object.assign(row,{status:'editable-pressure-component-reference',barCount:bars.length,nominalMassKg,bindingSHA256});
 }
 const report={format:'tensorarchitect-footing-trial-reference',schemaVersion:1,sourceRevision:strip.sourceRevision,sourceModelSHA256:strip.sourceModelSHA256,combinationSHA256:strip.combinationSHA256,stripSHA256,coverage,nominalMassKg:coverage.reduce((s,v)=>s+(v.nominalMassKg??0),0),engineeringApproved:false,readyForConstruction:false,wholeBuildingVerified:false,quantityRelease:false,limitations:['Straight candidate bars only; no net load, punching, shear, flexural capacity, bearing, settlement, anchorage, code compliance, IFC or construction acceptance. Missing hosts are not zero quantity.']};
 await add('coverage.json',JSON.stringify(report,null,2)+'\n');
 await add('coverage.csv',csv([['footingId','objectId','status','barCount','nominalMassKg','bindingSHA256'],...coverage.map(v=>[v.footingId,v.objectId,v.status,v.barCount,v.nominalMassKg,v.bindingSHA256??''])]));
 validateFileNames(files);
 const manifest={combinationSHA256:strip.combinationSHA256,stripSHA256,reportSHA256:await hashJSON(report),files:files.map(({name,bytes,sha256})=>({name,bytes,sha256})),engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
 return {report,manifest,manifestSHA256:await hashJSON(manifest),files};
}
export async function verifyFootingTrialReference(pkg,expected){
 for(const v of [pkg,expected])checkJSON(v);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 if(!/^[a-f0-9]{64}$/.test(expected.manifestSHA256)||pkg.manifestSHA256!==expected.manifestSHA256||pkg.report.combinationSHA256!==expected.combinationSHA256||pkg.manifest.combinationSHA256!==expected.combinationSHA256||await hashJSON(pkg.manifest)!==expected.manifestSHA256||await hashJSON(pkg.report)!==pkg.manifest.reportSHA256)throw new RangeError('Stale or mismatched footing reference');
 validateFileNames(pkg.files);validateFileNames(pkg.manifest.files);
 if(pkg.files.length!==pkg.manifest.files.length)throw new RangeError('Footing reference file coverage mismatch');
 for(const f of pkg.files){
  const m=pkg.manifest.files.find(v=>v.name===f.name);
  if(!m||typeof f.content!=='string'||f.bytes!==utf8.encode(f.content).length||f.bytes!==m.bytes||f.sha256!==m.sha256||await sha256(f.content)!==f.sha256)throw new RangeError('Footing reference file bytes mismatch');
 }
 return {manifestSHA256:pkg.manifestSHA256,combinationSHA256:expected.combinationSHA256,fileCount:pkg.files.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
