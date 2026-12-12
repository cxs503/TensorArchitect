/** One-way replay of explicit coupled support reactions into rigid footing contact. */
import {solvePlateFrameCoupling,solveWallPlateFrameCoupling} from './plate-frame-coupling.js';
import {solveRigidFootingContact} from './rigid-footing-contact.js';
import {checkJSON,plain,text,rows,finite,id,unique,choice,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const tol=1e-8;
const digest=(v,label)=>{if(typeof v!=='string'||! /^[0-9a-f]{64}$/.test(v))fail(label+' requires SHA-256');return v;};
const key=(kind,nodeId)=>kind+':'+nodeId;
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export async function replayCoupledFootings(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','model','expectedSourceModelSHA256','expectedSourceRevision','expectedCoupledInputSHA256','expectedCalculationSHA256','footings'],'coupled footing replay');
 if(p.format!=='tensorarchitect-coupled-footing-replay'||p.schemaVersion!==1)fail('Unsupported footing replay format');
 const sourceModelSHA256=digest(p.expectedSourceModelSHA256,'Source model'),sourceRevision=finite(p.expectedSourceRevision,'Source revision',0,Number.MAX_SAFE_INTEGER),model=p.model;
 if(!Number.isSafeInteger(sourceRevision)||model?.frame?.sourceRevision!==sourceRevision||model.frame.sourceModelHash!==sourceModelSHA256)fail('Missing or stale source model identity');
 const coupledInputSHA256=await hashJSON(model);if(coupledInputSHA256!==digest(p.expectedCoupledInputSHA256,'Coupled input'))fail('Coupled input digest mismatch');
 const kind=choice(model.format,['tensorarchitect-wall-plate-frame-coupling','tensorarchitect-plate-frame-coupling'],'Coupled model');
 const result=kind==='tensorarchitect-wall-plate-frame-coupling'?solveWallPlateFrameCoupling(model):solvePlateFrameCoupling(model);
 const calculationSHA256=await hashJSON(result);if(result.frameSourceModelHash!==sourceModelSHA256||calculationSHA256!==digest(p.expectedCalculationSHA256,'Coupled calculation'))fail('Coupled calculation digest mismatch');
 const linkedPlate=new Set(model.connections.map(v=>v.plateNodeId)),linkedWall=new Set((model.wallConnections??[]).map(v=>v.wallNodeId));
 // The existing static solver already allocates shared support reactions once to frame nodes.
 const catalog=[...result.frameNodes.map(n=>({kind:'frame',nodeId:n.id,positionM:n.position,reaction:n.reaction,verticalFixed:model.frame.nodes.find(x=>x.id===n.id).restraints[2]})),
  ...result.plateNodes.filter(n=>!linkedPlate.has(n.id)).map(n=>({kind:'plate',nodeId:n.id,positionM:n.position,reaction:[0,0,n.globalReactionInPlateDofs[0],n.globalReactionInPlateDofs[2],n.globalReactionInPlateDofs[1],0],verticalFixed:model.plate.nodes.find(x=>x.id===n.id).fixed[0]})),
  ...(result.wallNodes??[]).filter(n=>!linkedWall.has(n.id)).map(n=>({kind:'wall',nodeId:n.id,positionM:n.position,reaction:[...n.globalReactionN,0,0,0],verticalFixed:model.wall.nodes.find(x=>x.id===n.id).fixed[1]}))];
 const lookup=new Map(catalog.map(n=>[key(n.kind,n.nodeId),n])),used=new Set();
 const footings=rows(p.footings,'footings',catalog.length).map(f=>{
  plain(f,['id','objectId','centerM','lengthM','widthM','subgradeModulusNPerM3','sources','supports'],'footing');
  const fid=id(f.id),objectId=id(f.objectId),lengthM=finite(f.lengthM,'lengthM',.01,100),widthM=finite(f.widthM,'widthM',.01,100),k=finite(f.subgradeModulusNPerM3,'subgrade modulus',1e3,1e12);
  if(!Array.isArray(f.centerM)||f.centerM.length!==3)fail('Footing center requires XYZ');
  const centerM=f.centerM.map(v=>finite(v,'center coordinate'));
  const s=plain(f.sources,['geometry','soil','mapping','loadScope'],'footing sources'),sources=Object.fromEntries(['geometry','soil','mapping','loadScope'].map(x=>[x,text(s[x],x,1000)]));
  const supportActions=rows(f.supports,'support mapping',catalog.length).map(v=>{
   plain(v,['kind','nodeId'],'support');const k=key(choice(v.kind,['frame','plate','wall'],'support kind'),id(v.nodeId));
   const n=lookup.get(k);if(!n||!n.verticalFixed)fail('Unknown, shared alias, or nonvertical support: '+k);if(used.has(k))fail('Support mapped more than once: '+k);used.add(k);
   const offsetM=n.positionM.map((x,i)=>x-centerM[i]);if(Math.abs(offsetM[2])>tol||Math.abs(offsetM[0])>lengthM/2+tol||Math.abs(offsetM[1])>widthM/2+tol)fail('Support outside footing plane or footprint: '+k);
   const moment=cross(offsetM,n.reaction.slice(0,3)).map((x,i)=>x+n.reaction[3+i]);
   return {...n,offsetM,momentAtCenterNm:moment};
  });
  if(!supportActions.length)fail('Explicit support mapping required');
  const forceN=[0,0,0],momentNm=[0,0,0];for(const a of supportActions)for(let i=0;i<3;i++){forceN[i]+=a.reaction[i];momentNm[i]+=a.momentAtCenterNm[i];}
  const P=forceN[2];if(!(P>0))fail('Net support compression required');
  const horizontalRatio=Math.hypot(forceN[0],forceN[1])/Math.max(1,P),torsionRatio=Math.abs(momentNm[2])/Math.max(1,P*Math.max(lengthM,widthM));
  if(Math.max(horizontalRatio,torsionRatio)>tol)fail('Net horizontal or torsional reaction outside vertical contact scope');
  const eccentricityXM=-momentNm[1]/P,eccentricityYM=momentNm[0]/P,loadSource='Coupled calculation '+calculationSHA256+'; '+sources.mapping+'; '+sources.loadScope;
  const contact=solveRigidFootingContact({lengthM,widthM,subgradeModulusNPerM3:k,verticalLoadN:P,eccentricityXM,eccentricityYM,sources:{lengthM:sources.geometry,widthM:sources.geometry,subgradeModulusNPerM3:sources.soil,verticalLoadN:loadSource,eccentricityXM:loadSource,eccentricityYM:loadSource}});
  const residual=Math.max(Math.abs(contact.resultants.verticalForceN-P)/P,Math.abs(contact.resultants.firstMomentXNm+momentNm[1])/(P*lengthM),Math.abs(contact.resultants.firstMomentYNm-momentNm[0])/(P*widthM));
  if(!Number.isFinite(residual)||residual>1e-10)fail('Footing transferred resultant failed equilibrium');
  return {id:fid,objectId,centerM,sources,supportActions,forceN,momentNm,horizontalRatio,torsionRatio,eccentricityXM,eccentricityYM,transferredResultantResidual:residual,contact};
 });
 if(!footings.length)fail('At least one footing required');unique(footings.map(f=>f.id),'footing IDs');unique(footings.map(f=>f.objectId),'footing objects');
 const unselectedReactions=catalog.filter(n=>!used.has(key(n.kind,n.nodeId))&&n.reaction.some(v=>v!==0));
 return {format:'tensorarchitect-coupled-footing-replay-result',schemaVersion:1,status:'partial-one-way-contact',sourceModelSHA256,sourceRevision,coupledInputSHA256,calculationSHA256,inputSHA256:await hashJSON(p),footings,unselectedReactions,coupledExecution:result.execution,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit source identity and support-to-footing mapping only; current BIM digest is supplied by caller, not independently retrieved.','Fixed-base coupled reactions transferred one-way; no soil stiffness feedback or differential-settlement redistribution. Only net vertical load and biaxial overturning for an axis-aligned rigid rectangle. Nonzero net horizontal force and torsion beyond 1e-8 scaled roundoff rejected.','No inferred footing self-weight, overburden, geotechnical inputs, bearing capacity, sliding, uplift anchorage, foundation bending, connection or construction approval. Individual support actions and all unselected nonzero reactions are retained; coverage is not a full foundation design.']};
}
