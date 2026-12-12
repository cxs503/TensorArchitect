/** Source-replayed single rectangular Q4 slab, sampled ideal flexural steel only. */
import {buildCoupledPlateWallActionSchedules} from '../structural/coupled-plate-wall-action-schedules.js';
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const keys=['topX','topY','bottomX','bottomY'],guard=1e-7;
export async function buildRcSlabBendingBarSchedule(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','scheduleInput','expectedScheduleSHA256','objectId','design','candidates'],'slab bending schedule');
 if(p.format!=='tensorarchitect-rc-slab-bending-bar-schedule'||p.schemaVersion!==1)fail('format');
 const objectId=id(p.objectId),d=plain(p.design,['leverArmMm','effectiveSteelStressMPa','minimumAreaMm2PerM','coverMm','clearGapMm','maximumPitchMm','densityKgM3','geometrySource','steelSource','ruleSource'],'design');
 const z=finite(d.leverArmMm,'lever arm',1,1e5),f=finite(d.effectiveSteelStressMPa,'effective stress',1e-6,2000),minArea=finite(d.minimumAreaMm2PerM,'minimum steel area',0,1e6),cover=finite(d.coverMm,'cover',1,1e4),gap=finite(d.clearGapMm,'clear gap',0,1e4),maxPitch=finite(d.maximumPitchMm,'maximum pitch',1,1e5),density=finite(d.densityKgM3,'density',1,30000);
 for(const k of ['geometrySource','steelSource','ruleSource'])text(d[k],k,4000);
 const candidates=rows(p.candidates,'candidates',16).map(c=>{plain(c,['id','diameterMm','maximumPitchMm','source'],'candidate');return {id:id(c.id),diameterMm:finite(c.diameterMm,'diameter',1,100),maximumPitchMm:finite(c.maximumPitchMm,'candidate pitch',1,maxPitch),source:text(c.source,'candidate source',4000)};});if(!candidates.length)fail('candidates required');unique(candidates.map(c=>c.id),'candidate id');
 const actions=await buildCoupledPlateWallActionSchedules(p.scheduleInput),scheduleSHA256=await hashJSON(actions);if(scheduleSHA256!==p.expectedScheduleSHA256)fail('Stale action schedule');
 const selected=actions.plateRows.filter(r=>r.objectId===objectId),elementIds=[...new Set(selected.map(r=>r.elementId))];if(elementIds.length!==1||selected.length!==4*actions.caseReceipts.length)fail('Exactly one mapped Q4 slab required');
 const model=p.scheduleInput.cases[0].recoveryInput.feedbackInput.model,plate=model.plate,e=plate.elements.find(e=>e.id===elementIds[0]),pts=e.nodeIds.map(n=>plate.nodes.find(x=>x.id===n));
 const xs=pts.map(n=>n.xM*1000),ys=pts.map(n=>n.yM*1000),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),mid=model.elevationM*1000,t=plate.thicknessM*1000;
 const corners=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];if(!corners.every(([x,y])=>pts.filter(n=>Math.abs(n.xM*1000-x)<guard&&Math.abs(n.yM*1000-y)<guard).length===1)||x1-x0<=guard||y1-y0<=guard)fail('Axis-aligned rectangular Q4 required');
 const demandRows=selected.map(r=>({...r,requiredAreaMm2PerM:Object.fromEntries(keys.map(k=>{const m=k.endsWith('X')?r.Mx:r.My,sign=k.startsWith('top')?1:-1;return [k,Math.max(minArea,1000*Math.max(0,sign*m+Math.abs(r.Mxy))/(z*f))];}))}));
 const controls=Object.fromEntries(keys.map(k=>[k,demandRows.reduce((a,b)=>b.requiredAreaMm2PerM[k]>a.requiredAreaMm2PerM[k]?b:a)]));
 const common={format:'tensorarchitect-rc-slab-bending-bar-schedule-result',schemaVersion:1,objectId,elementId:e.id,sourceModelSHA256:actions.sourceModelSHA256,sourceRevision:actions.sourceRevision,scheduleSHA256,inputSHA256:await hashJSON(p),design:{...d},geometryMm:{x0,x1,y0,y1,mid,t},demandRows,controls,allRequiredCasesVerified:false,fullSpatialEnvelopeVerified:false,physicalBIMMappingVerified:false,transverseShearVerified:false,punchingVerified:false,anchorageVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Single axis-aligned solid Q4; source mapping explicitly supplied, not current BIM authentication. Gauss samples only, not a full spatial envelope.','Ideal diagonal steel moment couple with supplied effective lever arm/stress: M positive puts top in tension under existing Mindlin sign; abs(Mxy) added independently at the same sample for each direction and face. No concrete compression, punching, shear, crack, deflection, minimum code or anchorage check.','Uniform same diameter and pitch candidate for four layers; editable straight centerlines and nominal quantities only. No laps, bends, physical BIM or CAD approval.']};
 const trials=candidates.map(c=>{const dia=c.diameterMm,a=Math.PI*dia**2/4,edge=cover+dia/2,inner=edge+dia+gap,top=mid+t/2,bottom=mid-t/2;
  const blocked=reason=>({...c,status:'requires-correction',reason,bars:null,quantity:null});
  if(Math.min(x1-x0,y1-y0)<=2*edge+guard||t-2*inner-dia<gap+guard||z>t-2*inner-guard)return blocked('cover-layer-gap-or-lever-arm');
  const layout=width=>{const span=width-2*edge,n=Math.ceil(span/c.maximumPitchMm),pitch=span/n,effective=Math.max(pitch,2*edge);return {n,pitch,effective,area:a*1000/effective};};
  const X=layout(y1-y0),Y=layout(x1-x0);if(![X,Y].every(v=>v.pitch-dia>=gap+guard&&v.effective<=c.maximumPitchMm+guard&&v.effective<=maxPitch+guard))return blocked('spacing-or-clearance');
  const provided=Object.fromEntries(keys.map(k=>[k,(k.endsWith('X')?X:Y).area]));
  const maxUtilization=Math.max(...keys.map(k=>controls[k].requiredAreaMm2PerM[k]/provided[k]));if(maxUtilization>1-1e-12)return {...blocked('steel-demand'),providedAreaMm2PerM:provided,maxUtilization};
  if(2*(X.n+Y.n+2)>20000)fail('bar count budget');
  const bars=[];for(const k of keys){const alongX=k.endsWith('X'),l=alongX?X:Y,zz=k.startsWith('top')?top-(alongX?edge:inner):bottom+(alongX?edge:inner);for(let i=0;i<=l.n;i++){const station=(alongX?y0:x0)+edge+i*l.pitch,startMm=alongX?[x0+edge,station,zz]:[station,y0+edge,zz],endMm=alongX?[x1-edge,station,zz]:[station,y1-edge,zz],lengthMm=alongX?x1-x0-2*edge:y1-y0-2*edge;bars.push({id:objectId+'-'+k+'-'+(i+1),objectId,layer:k,diameterMm:dia,startMm,endMm,lengthMm,massKg:lengthMm*a*density/1e9});}}
  const lengthMm=bars.reduce((s,b)=>s+b.lengthMm,0),massKg=bars.reduce((s,b)=>s+b.massKg,0);
  return {...c,status:'sampled-steel-demonstrated',providedAreaMm2PerM:provided,maxUtilization,layout:{X,Y},bars,quantity:{count:bars.length,lengthMm,massKg,nominal:true}};
 });
 const chosen=trials.filter(x=>x.status==='sampled-steel-demonstrated').sort((a,b)=>a.quantity.massKg-b.quantity.massKg||a.id.localeCompare(b.id))[0];
 // Only selected editable bars are delivered; rejected and other trial summaries are retained.
 const out={...common,status:chosen?'sampled-steel-candidate-selected':'no-demonstrated-candidate',selectedCandidateId:chosen?.id??null,trials:trials.map(({bars,...rest})=>rest),bars:chosen?.bars??null,quantity:chosen?.quantity??null};checkJSON(out);return out;
}
