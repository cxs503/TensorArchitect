import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildNativeMepQuantityBudget} from '../../dist/core/plumbing/room-mep-quantity-budget.js';
import {collectCombinedNativeBudget} from './combined-native-budget-replay.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
const out=process.argv[2];if(out)await mkdir(out,{recursive:true});
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const [use,n,w,d] of [['residential',2,28,18],['office',4,36,24]]){
  const model=createBimProject({id:'combined-'+use,name:'Synthetic '+use,floorCount:n,width:w,depth:d});model.brief.use=use;
  const bindings=[];
  for(const [i,l] of model.levels.entries()){
    for(const [j,[category,discipline,length,rate]] of [['pipe','plumbing',3+i,20],['duct','hvac',4+i,30],['cabletray','electrical',5+i,10],['equipment','fire',1,100],['equipment','low-voltage',1,null]].entries()){
      const id=`native-${i}-${j}`,geometry=category==='equipment'?{kind:'box',x:2+j,y:2,z:1,width:.4,depth:.4,height:.4}:category==='pipe'?{kind:'segment',section:'circle',start:[2,2+j,2],end:[2+length,2+j,2],diameter:.1,wallThickness:.005}:{kind:'segment',section:'rectangle',start:[2,2+j,2],end:[2+length,2+j,2],width:.2,height:.1,wallThickness:.005};
      model.bim.elements.push({id,name:id,category,levelId:l.id,geometry});bindings.push({objectId:id,discipline,ownershipSource:'synthetic explicit ownership',measurementBasis:category==='equipment'?'per object':'centreline metres',unitRate:rate,priceSource:rate===null?'':'synthetic rate',priceDate:rate===null?null:'2027-01-01'});
    }
  }
  const e=model.bim.elements[0];model.bim.elements.push({...structuredClone(e),id:'unassigned',name:'unassigned'},{...structuredClone(e),id:'review-only',name:'review-only',properties:[{set:'Review',name:'QuantityEligible',type:'boolean',value:false,unit:''}]});
  const target=model.walls[0].id,other=model.walls[1].id;
  const raw=async p=>{const project=normalizeBuildingProject(p);return {project,expectedProjectSHA256:await hashJSON(project),conditions:[{conditionId:'normal',items:bindings},{conditionId:'alternative',items:structuredClone(bindings)}]};};
  const opts={currency:'CNY',requiredDisciplines:['architecture','structure','hvac','electrical','low-voltage','fire','plumbing','general']};
  const packets=(p,m)=>{const key=buildingProjectKey(p);const wall=(id,rate)=>({id,name:'wall',objectIds:[id],scopeCode:'wall-net-volume',quantitySource:'netVolume',unit:'m3',unitRate:rate,currency:'CNY',kind:'material',factor:1,discipline:'architecture',priceSource:rate===null?'':'synthetic rate',priceDate:rate===null?null:'2027-01-01',measurementBasis:'native geometry',sourceProjectKey:key});const packet=(sourceId,items)=>({sourceId,projectId:p.id,projectRevision:p.revision,projectKey:key,items});return [packet('architecture',[wall(target,100),wall(other,null)]),packet('coordination',[{...m.budgetInput.items[0],id:'duplicate-pipe'}])];};
  const a=await raw(model),digest=await hashJSON(a),am=await buildNativeMepQuantityBudget(a),ap=packets(a.project,am),ar=await collectCombinedNativeBudget(a,am,ap,opts);
  const next=structuredClone(a.project);next.revision++;next.walls.find(x=>x.id===target).thickness-=.05;next.bim.elements.find(x=>x.id==='native-0-0').geometry.end[0]+=2;
  const b=await raw(next),bm=await buildNativeMepQuantityBudget(b),bp=packets(b.project,bm),br=await collectCombinedNativeBudget(b,bm,bp,opts);
  const wall=a.project.walls.find(x=>x.id===target),netArea=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1)*wall.height-a.project.openings.filter(o=>o.wallId===target).reduce((s,o)=>s+o.width*o.height,0);
  approx(br.knownCost-ar.knownCost,-.05*netArea*100+40);
  assert.equal(br.rows.length,n*5+2);assert.equal(br.duplicateCount,1);assert.equal(br.totalCost,null);assert.equal(br.complete,false);assert.equal(br.rows.filter(r=>r.cost===null).length,n+1);assert.equal(br.mepInventory.length,n*5+2);
  const byId=new Map(ar.rows.map(r=>[r.scopeIdentity,r]));let unchanged=0;
  for(const row of br.rows){const old=byId.get(row.scopeIdentity);if(row.objectIds[0]===target){approx(row.baseQuantity-old.baseQuantity,-.05*netArea);}else if(row.objectIds[0]==='native-0-0'){approx(row.baseQuantity-old.baseQuantity,2);approx(row.cost-old.cost,40);}else{assert.equal(row.baseQuantity,old.baseQuantity);assert.equal(row.cost,old.cost);unchanged++;}}
  assert.deepEqual(await collectCombinedNativeBudget(b,bm,[...bp].reverse(),opts),br);
  await assert.rejects(collectCombinedNativeBudget(b,am,bp,opts));await assert.rejects(collectCombinedNativeBudget(b,bm,ap,opts));
  const tamper=structuredClone(bm);tamper.budget.knownCost=0;await assert.rejects(collectCombinedNativeBudget(b,tamper,bp,opts));
  const bad=async fn=>{const p=structuredClone(bp);fn(p);await assert.rejects(collectCombinedNativeBudget(b,bm,p,opts));};
  await bad(p=>p[1].items[0].scopeCode='alias');await bad(p=>p[1].items[0].objectIds=['review-only']);await bad(p=>p[1].items[0].objectIds=['unassigned']);await bad(p=>p[1].items[0].unitRate=99);await bad(p=>p[0].items[0].priceSource='');await bad(p=>p[0].items[0].priceDate=null);await bad(p=>p[1].items[0].discipline='fire');
  assert.equal(await hashJSON(a),digest);
  const summary={use,levels:n,rows:br.rows.length,inventory:br.mepInventory.length,duplicates:br.duplicateCount,unknown:br.rows.filter(r=>r.cost===null).length,knownBefore:ar.knownCost,knownAfter:br.knownCost,delta:br.knownCost-ar.knownCost,unchanged,negativeChecks:10};
  if(out)await writeFile(`${out}/${use}.json`,JSON.stringify({summary,before:ar,after:br},null,2));console.log(JSON.stringify(summary));
  // Reuse the same whole-building intake, but change only a physical structural
  // object. These are native geometric quantities, not structural design approval.
  const structural=structuredClone(a.project),ids=[];
  for(const [i,l] of structural.levels.entries()){
    const id=`physical-column-${i}`,width=.4+i*.05,depth=.5,height=2.8;
    structural.bim.elements.push({id,name:id,category:'column',levelId:l.id,geometry:{kind:'box',x:1,y:1,z:0,width,depth,height}});ids.push(id);
  }
  const candidateId='candidate-column';
  structural.bim.elements.push({...structuredClone(structural.bim.elements.find(e=>e.id===ids[0])),id:candidateId,name:candidateId,properties:[{set:'Review',name:'QuantityEligible',type:'boolean',value:false,unit:''}]});
  const strict={...opts,sourceBindingVersion:2};
  const allPackets=async (p,m)=>{
    const key=buildingProjectKey(p),full=await hashJSON(p);
    const row=(id,rate)=>({id,name:'column body',objectIds:[id],scopeCode:'column-net-volume',quantitySource:'netVolume',unit:'m3',unitRate:rate,currency:'CNY',kind:'material',factor:1,discipline:'structure',priceSource:rate===null?'':'explicit synthetic rate',priceDate:rate===null?null:'2027-01-01',measurementBasis:'native box geometry',sourceProjectKey:key});
    const rows=ids.map((id,i)=>row(id,i===n-1?null:120));rows.push(row(candidateId,120));
    const structuralPacket={sourceId:'structure',projectId:p.id,projectRevision:p.revision,projectKey:key,items:rows};
    const coordination=packets(p,m);coordination[1].items.push({...rows[0],id:'duplicate-column'});
    return [...coordination,structuralPacket].map(packet=>({...packet,projectSHA256:full,sourceEvidence:'Synthetic declared native geometry; not professional verification'}));
  };
  const sa=await raw(structural),original=await hashJSON(sa),sam=await buildNativeMepQuantityBudget(sa),sap=await allPackets(sa.project,sam),sar=await collectCombinedNativeBudget(sa,sam,sap,strict);
  const changed=structuredClone(sa.project);changed.revision++;changed.bim.elements.find(e=>e.id===ids[0]).geometry.width+=.2;
  const sb=await raw(changed),sbm=await buildNativeMepQuantityBudget(sb),sbp=await allPackets(sb.project,sbm),sbr=await collectCombinedNativeBudget(sb,sbm,sbp,strict);
  const costById=(report,id)=>report.rows.find(r=>r.objectIds[0]===id);
  for(const [request,report] of [[sa,sar],[sb,sbr]]){
    assert.equal(report.rows.length,n*6+3);assert.equal(report.duplicateCount,2);assert.equal(report.totalCost,null);assert.equal(report.complete,false);
    assert.equal(report.wholeBuildingQuantityVerified,false);assert.equal(report.engineeringApproved,false);assert.equal(report.readyForConstruction,false);
    assert.equal(report.projectSHA256,await hashJSON(request.project));
    assert.equal(report.rows.filter(r=>r.cost===null).length,n+3);
    for(const [i,id] of ids.entries()){
      const row=costById(report,id),g=request.project.bim.elements.find(e=>e.id===id).geometry;
      approx(row.baseQuantity,g.width*g.depth*g.height);
      if(i===n-1)assert.equal(row.cost,null);else approx(row.cost,g.width*g.depth*g.height*120);
    }
    const candidate=costById(report,candidateId);assert.equal(candidate.baseQuantity,null);assert.equal(candidate.cost,null);assert.ok(candidate.reasons.some(r=>r.code==='review-only-objects'));
  }
  approx(sbr.knownCost-sar.knownCost,.2*.5*2.8*120);
  const oldByKey=new Map(sar.rows.map(r=>[r.scopeIdentity,r]));let retained=0;
  for(const row of sbr.rows){const old=oldByKey.get(row.scopeIdentity);assert.ok(old);if(row.objectIds[0]===ids[0]){approx(row.baseQuantity-old.baseQuantity,.2*.5*2.8);assert.equal(row.provenance.length,2);}else{assert.equal(row.baseQuantity,old.baseQuantity);assert.equal(row.cost,old.cost);retained++;}}
  await assert.rejects(collectCombinedNativeBudget(sb,sam,sbp,strict));await assert.rejects(collectCombinedNativeBudget(sb,sbm,sap,strict));
  const stale=structuredClone(sbp);stale[2].projectSHA256=await hashJSON(sa.project);await assert.rejects(collectCombinedNativeBudget(sb,sbm,stale,strict),/full project SHA mismatch/);
  const conflicting=structuredClone(sbp);conflicting[1].items[1].unitRate=121;await assert.rejects(collectCombinedNativeBudget(sb,sbm,conflicting,strict),/conflicting duplicate scope/);
  assert.equal(await hashJSON(sa),original);
  console.log(JSON.stringify({use,structuralRows:n+1,rows:sbr.rows.length,duplicates:sbr.duplicateCount,candidateQuantity:null,unknown:sbr.rows.filter(r=>r.cost===null).length,structuralDelta:sbr.knownCost-sar.knownCost,retained,negativeChecks:4}));
}
