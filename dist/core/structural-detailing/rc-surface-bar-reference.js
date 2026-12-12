/** Reference delivery adapter for the existing current-BIM wall/slab bar binders.
 * Pass the freshly replayed binding result, not an imported approval or a user claim.
 */
import {checkJSON,hashJSON,id,finite,text} from '../production-data.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
const fail=m=>{throw new RangeError(m);};
const digest=(v,n)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail(n);return v;};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b));
const vector=v=>{if(!Array.isArray(v)||v.length!==3)fail('bar axis');return v.map(x=>finite(x,'world mm',-1e8,1e8));};
export async function buildRcSurfaceBarReference(binding,expectedBindingSHA256,sides=64){
 checkJSON(binding);const b=structuredClone(binding),a=b.association,r=b.analysis;
 const bindingSHA256=await hashJSON(b);if(bindingSHA256!==digest(expectedBindingSHA256,'binding SHA-256'))fail('Stale bound result');
 const slab=b.format==='tensorarchitect-rc-bim-slab-bars-result',wall=b.format==='tensorarchitect-rc-bim-wall-bars-result';
 if((!slab&&!wall)||b.schemaVersion!==1||!a||!r||r.schemaVersion!==1||r.format!==(slab?'tensorarchitect-rc-slab-bending-bar-schedule-result':'tensorarchitect-rc-wall-membrane-bars-result'))fail('Unsupported binding');
 const objectId=id(a.objectId),projectKey=text(a.projectKey,'project key',4000),projectSHA256=digest(a.projectSHA256,'project SHA-256'),objectSHA256=digest(a.objectSHA256,'object SHA-256'),sourceRevision=finite(a.sourceRevision,'source revision',0,Number.MAX_SAFE_INTEGER);
 if(!Number.isSafeInteger(sourceRevision)||r.objectId!==objectId||r.sourceModelSHA256!==projectSHA256||r.sourceRevision!==sourceRevision||a[slab?'selectedSlabGeometryVerified':'selectedWallGeometryVerified']!==true)fail('Binding identity mismatch');
 const analysisSHA256=await hashJSON(r);if(analysisSHA256!==digest(b.analysisSHA256,'analysis SHA-256'))fail('Analysis digest mismatch');
 if(!Number.isInteger(sides)||sides<64||sides>128)fail('Mesh sides must be 64..128');
 const source=text(a.geometrySource,'geometry source',4000),rho=finite(r.design?.densityKgM3,'density',1,30000),densitySource=text(slab?r.design.steelSource:r.design.densitySource,'density/material source',4000);
 const common={format:'tensorarchitect-rc-surface-bar-reference',schemaVersion:1,kind:slab?'slab':'wall',units:'mm',objectId,projectKey,projectSHA256,objectSHA256,sourceRevision,bindingSHA256,analysisSHA256,scheduleSHA256:digest(r.scheduleSHA256,'schedule SHA-256'),geometrySource:source,densityKgM3:rho,densitySource,radialSides:sides,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,physicalBIMWriteback:false,crossBarCollisionChecked:false,limitations:['Consumes a fresh binding result from the existing specialist replay; digest consistency alone does not authenticate an imported receipt or the whole building.','Inscribed closed straight-cylinder reference meshes; quantities from analytic circular bars, not triangulated volume. No new cover, interference, anchorage, concrete resistance, fabrication, CAD or BIM approval.']};
 const q=slab?r.quantity:r.quantities,selected=slab?'sampled-steel-candidate-selected':'nominal-tie-layout-selected',passed=slab?'nominal-slab-reference-calculated':'nominal-wall-reference-calculated';
 if(b.status==='requires-correction'){
  if(r.status!=='no-demonstrated-candidate'||r.bars!==null||q!==null||r.selectedCandidateId!==null)fail('Blocked binding contains selected output');
  return {...common,status:'requires-correction',selectedCandidateId:null,geometry:null,schedule:null,quantity:null,projections:null,geometrySHA256:null,scheduleRowsSHA256:null,projectionsSHA256:null};
 }
 if(b.status!==passed||r.status!==selected||!Array.isArray(r.bars)||!r.bars.length||!q)fail('No demonstrated bar schedule');
 const candidate=id(r.selectedCandidateId),count=r.bars.length;
 if(count*2*sides>40000||count*(4*sides-4)>80000)fail('Reference mesh budget');
 const seen=new Set(),axes=new Set(),schedule=[],solids=[];
 for(const bar of r.bars){const barId=id(bar.id),d=finite(bar.diameterMm,'bar diameter',1,100),startMm=vector(bar.startMm),endMm=vector(bar.endMm),delta=endMm.map((v,i)=>v-startMm[i]),L=Math.hypot(...delta);
  if(bar.objectId!==objectId||seen.has(barId)||!near(L,bar.lengthMm)||L<1||L>1e6)fail('Invalid bar identity or length');seen.add(barId);
  const axisKey=JSON.stringify([startMm,endMm].sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y))));if(axes.has(axisKey))fail('Duplicate bar axis');axes.add(axisKey);
  const massKg=Math.PI*d*d/4*L*rho/1e9;if(!near(massKg,bar.massKg))fail('Bar mass mismatch');
  const layer=slab?bar.layer:((bar.face===1||bar.face===-1)&&['U','V'].includes(bar.direction)?`${bar.face===1?'plus':'minus'}-${bar.direction}`:null);
  if(!(slab?['topX','topY','bottomX','bottomY']:['plus-U','plus-V','minus-U','minus-V']).includes(layer))fail('Invalid bar layer');
  const z=delta.map(v=>v/L),i=z.reduce((j,v,k)=>Math.abs(v)<Math.abs(z[j])?k:j,0),e=[0,0,0];e[i]=1;
  const v=e.map((t,k)=>t-z[i]*z[k]),n=Math.hypot(...v),sectionX=v.map(t=>t/n);
  // Temporary single-bar sweep envelope only, not a concrete host or clearance check.
  const s=createRcLongitudinalBarSolids({hostId:objectId,geometrySource:source,densitySource,clearanceSource:'Temporary isolated cylinder sweep; no host clearance claim',originMm:startMm,endMm,sectionX,widthMm:d+2,heightMm:d+2,sideCoverMm:0,startCoverMm:0,endCoverMm:0,minimumGapMm:0,densityKgM3:rho,sides,bars:[{id:barId,xMm:0,yMm:0,diameterMm:d}]}).solids[0];
  if(!near(s.lengthMm,L)||!near(s.massKg,massKg))fail('Sweep quantity mismatch');
  const row={id:barId,objectId,layer,diameterMm:d,startMm,endMm,lengthMm:L,massKg};schedule.push(row);solids.push({...row,mesh:s.mesh,nominalVolumeM3:s.volumeM3,meshVolumeM3:s.meshVolumeM3,radialSagittaMm:s.radialSagittaMm});
 }
 const quantity={count,lengthMm:schedule.reduce((s,x)=>s+x.lengthMm,0),massKg:schedule.reduce((s,x)=>s+x.massKg,0),nominal:true};
 if(q.count!==count||!near(quantity.lengthMm,slab?q.lengthMm:q.totalLengthMm)||!near(quantity.massKg,slab?q.massKg:q.nominalMassKg))fail('Schedule total mismatch');
 const geometry={units:'mm',objectId,solids},projections=[['xy',0,1],['xz',0,2],['yz',1,2]].map(([plane,i,j])=>({plane,units:'mm',rows:schedule.map(b=>{const a=[b.startMm[i],b.startMm[j]],c=[b.endMm[i],b.endMm[j]];return {id:b.id,objectId,layer:b.layer,diameterMm:b.diameterMm,kind:a.every((x,k)=>x===c[k])?'point':'line',a,b:c};})}));
 const out={...common,status:'nominal-reference-calculated',selectedCandidateId:candidate,geometry,schedule,quantity,projections,geometrySHA256:await hashJSON(geometry),scheduleRowsSHA256:await hashJSON(schedule),projectionsSHA256:await hashJSON(projections)};checkJSON(out);return out;
}
