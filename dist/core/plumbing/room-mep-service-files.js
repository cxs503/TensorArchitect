/** WP-013/014: promote calculated professional outputs into the same MEP delivery. */
import {sha256,json} from '../production-data.js';
import {drainageContinuityReviewFiles} from './drainage-flow-continuity.js';

// Called only on freshly calculated nested receipts; the matrix verifier rebuilds all files.
export async function buildRoomMepServiceFiles(association,{opening=[],drainage,fire=[],network=[],power=[],nativeBudget=null,budgetConditionIds=[]}){
 const files=[],index=[],names=new Set();
 const add=async(scope,conditionIds,child,prefix,file)=>{
  if(child?.projectSHA256!==association.projectSHA256||!/^[a-f0-9]{64}$/.test(child.inputSHA256??''))throw new RangeError('mixed MEP service receipt');
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(file.name)||typeof file.content!=='string')throw new RangeError('invalid MEP service file');
  const name=prefix+'-'+file.name;
  if(names.has(name))throw new RangeError('duplicate MEP service file');names.add(name);
  files.push({name,mime:file.mime,content:file.content});
  index.push({name,mime:file.mime,scope,conditionIds,projectSHA256:child.projectSHA256,sourceInputSHA256:child.inputSHA256,sha256:await sha256(file.content)});
 };
 const output=(name,value)=>({name,mime:'application/json',content:json(value)});
 for(const [i,{conditionId,receipt}] of opening.entries()){
  const prefix='opening-'+(i+1),ids=[conditionId],a=receipt.association;
  await add('hvac-opening',ids,a,prefix,{name:'equipment.csv',mime:'text/csv',content:receipt.equipmentCSV});
  await add('hvac-opening',ids,a,prefix,{name:'calculation.json',mime:'application/json',content:receipt.calculationJSON});
  for(const [j,s] of receipt.sheets.entries()){
   await add('hvac-opening',ids,a,prefix,{name:'room-'+(j+1)+'-plan.svg',mime:'image/svg+xml',content:s.planSVG});
   await add('hvac-opening',ids,a,prefix,{name:'room-'+(j+1)+'-system.svg',mime:'image/svg+xml',content:s.systemSVG});
  }
 }
 if(drainage){
  const ids=drainage.allocations.map(a=>a.conditionId),a=drainage.association;
  await add('drainage',ids,a,'drainage',{name:'rooms.csv',mime:'text/csv',content:drainage.roomCSV});
  await add('drainage',ids,drainage.continuity.association,'drainage',{name:'nodes.csv',mime:'text/csv',content:drainage.nodeCSV});
  const review=drainageContinuityReviewFiles(drainage.continuity),byName=new Map(review.index.map(i=>[i.name,i.conditionId]));
  for(const f of review.files)await add('drainage-profile-review',byName.has(f.name)?[byName.get(f.name)]:ids,review.association,'drainage',f);
  await add('drainage-profile-review',ids,review.association,'drainage',output('profile-index.json',{association:review.association,index:review.index.map(i=>({...i,name:'drainage-'+i.name})),limitations:review.limitations,engineeringApproved:false}));
 }
 for(const [i,{conditionId,receipt}] of fire.entries())for(const f of receipt.files)await add('fire-water',[conditionId],receipt.association,'fire-'+(i+1),f);
 const system=async(scope,conditionId,prefix,receipt,result)=>{
  if(!result)return;
  await add(scope,[conditionId],receipt.association,prefix,output('system.json',{association:receipt.association,conditionId,status:receipt.status??result.status,calculationScope:receipt.calculationScope??receipt.distributionCalculationScope??receipt.networkCalculationScope??null,resultStatus:result.status,toolId:result.toolId,results:result.results,tables:result.tables,diagrams:result.diagrams,quantities:result.quantities,issues:result.issues,limitations:[...(receipt.limitations??[]),...(result.limitations??[])],engineeringApproved:false,readyForConstruction:false}));
 };
 for(const [i,{conditionId,receipt,ups}] of network.entries()){
  const prefix='network-'+(i+1);
  for(const f of receipt.files)await add('network',[conditionId],receipt.association,prefix,f);
  await system('network',conditionId,prefix,receipt,receipt.network);
  if(ups){for(const f of ups.files)await add('ups',[conditionId],ups.association,prefix+'-ups',f);await system('ups',conditionId,prefix+'-ups',ups,ups.distribution);}
 }
 for(const [i,{conditionId,receipt}] of power.entries())await system('power',conditionId,'power-'+(i+1),receipt,receipt.distribution);
 if(nativeBudget){
  await add('native-mep-budget-review',budgetConditionIds,nativeBudget.association,'native-mep-budget',output('review.json',nativeBudget));
  await add('native-mep-budget-review',budgetConditionIds,nativeBudget.association,'native-mep-budget',{name:'quantities.csv',mime:'text/csv',content:nativeBudget.quantityCSV});
 }
 if(files.length)files.push(output('room-mep-service-index.json',{schema:'tensorarchitect.room-mep-service-index/1',association,files:index,engineeringApproved:false,readyForConstruction:false,limitations:['Separate declared conditions, not simultaneous operation. Profiles show review centrelines only, not invert levels, installation or customer CAD/BIM reception. System JSON preserves solver tables, topology and quantities without claiming construction drawings.',...(nativeBudget?['Native quantity/budget files are a deduplicated candidate review only; do not add their subtotal to another budget. Unowned, unpriced and unsupported scope remain explicit.']:[])]}));
 return files;
}
