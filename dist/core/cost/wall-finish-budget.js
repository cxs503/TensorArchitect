/** Selected base-wall finish budget, not a whole-project bill or code measurement.
 * Caller supplies the full normalized project and independently retained digest.
 */
import {checkJSON,hashJSON,plain,rows,choice} from '../production-data.js';
import {measureWallFinishDetail} from '../interiors/wall-finish-detail.js';
const fail=message=>{throw new RangeError(message);};
const SIDES=['left','right'], ROLES=['wall','skirting','reveal'];
export async function measureWallFinishBudget(project,options){
  checkJSON(project);checkJSON(options);
  plain(options,['expectedProjectSHA256','expectedRevision','currency','selections'],'budget options');
  // Clone before the async digest so the geometry measured is exactly the hashed input.
  project=structuredClone(project);options=structuredClone(options);
  if(typeof options.expectedProjectSHA256!=='string'||!/^[a-f0-9]{64}$/.test(options.expectedProjectSHA256))fail('expected full project SHA256 required');
  const digest=await hashJSON(project);
  if(digest!==options.expectedProjectSHA256||project.revision!==options.expectedRevision)fail('stale project digest or revision');
  const selections=rows(options.selections,'selected wall sides',100);
  if(!selections.length)fail('at least one explicit wall side required');
  const selected=new Map(), details=[];
  for(const selection of selections){
    plain(selection,['wallId','side','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','rates'],'wall side selection');
    const side=choice(selection.side,SIDES,'wall side');
    const prior=selected.get(selection.wallId)??new Map();
    if(prior.has(side))fail('duplicate wall side: '+selection.wallId);
    const result=measureWallFinishDetail(project,{...selection,expectedRevision:options.expectedRevision,sourceProjectKey:digest,currency:options.currency});
    const other=prior.get(side==='left'?'right':'left');
    if(other){
      const thickness=project.walls.find(w=>w.id===selection.wallId).thickness;
      // Conservative: refuse opposing depths exceeding the substrate, even for disjoint bands.
      const counterpart=new Map(other.revealDetails.map(r=>[r.openingId,r]));
      for(const r of selection.revealDetails){
        const old=counterpart.get(r.openingId);
        for(const edge of ['start','end','head','sill']){
          if(r.depthM[edge]+old.depthM[edge]>thickness+1e-9)fail('opposing reveal overlap: '+r.openingId+' '+edge);
        }
      }
    }
    prior.set(side,selection);selected.set(selection.wallId,prior);details.push(result);
  }
  const lines=details.flatMap(d=>d.quantities.map(q=>({...q,levelId:d.levelId,side:d.side,measurementSource:d.measurementSource})));
  const unpriced=lines.filter(q=>q.amount===null).map(q=>({wallId:q.wallId,side:q.side,role:q.role,unit:q.unit,areaM2:q.areaM2}));
  const knownSubtotal=lines.reduce((sum,q)=>sum+(q.amount??0),0);
  const unselectedWallSides=project.walls.flatMap(w=>SIDES.filter(side=>!selected.get(w.id)?.has(side)).map(side=>({wallId:w.id,levelId:w.levelId,side})));
  return {projectId:project.id,projectRevision:project.revision,projectSHA256:digest,units:'m',currency:options.currency,details,lines,
    quantities:ROLES.map(role=>({role,unit:'m2',areaM2:lines.filter(q=>q.role===role).reduce((sum,q)=>sum+q.areaM2,0)})),
    knownSubtotal,selectedScopeTotal:unpriced.length?null:knownSubtotal,unpriced,unselectedWallSides,wholeProjectBudget:null,
    scope:'Explicit selected base-wall sides only. No adjacent-wall junction deduction, installed thickness, tax, other trades or code measurement; opposing reveal depths screened conservatively.'};
}
