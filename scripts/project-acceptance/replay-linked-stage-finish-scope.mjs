import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction} from '../../dist/core/design-production.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {linkStageFinishCosts,compareStageFinishCosts} from './linked-stage-finish-cost.mjs';
const source='Independent synthetic conditions; not approval',createdAt='2026-12-31T00:00:00Z';
const rate=value=>({value,source,region:'synthetic',date:'2026-12-31'});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const near=(a,b)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-7,`${a} != ${b}`);
function fixture({kind,floors,width,depth,height},shared){
  const p=createBuildingProject({name:'Synthetic '+kind,floorCount:floors});
  Object.assign(p,{id:'synthetic-scope-'+kind,spaces:[],walls:[],openings:[],program:[],schemaVersion:2,bim:emptyBimData()});
  p.brief.use=kind;p.buildings[0].width=2*width+8;p.buildings[0].depth=depth+5;
  const a=p.bim.authoring=emptyAuthoringData(),building=p.buildings[0];
  for(const [li,l] of p.levels.entries())for(let i=0;i<2;i++){
    const k=`R${li}-${i}`,x=1+i*(width+(shared?0.2:2)),y=1;
    const profile=[[x,y],[x+width,y],[x+width,y+depth],[x,y+depth]];
    for(let j=0;j<4;j++){
      if(shared&&i===1&&j===3)continue;
      const [sx,sy]=profile[j],[ex,ey]=profile[(j+1)%4],dx=ex-sx,dy=ey-sy,len=Math.hypot(dx,dy);
      const start={id:k+'S'+j,buildingId:building.id,x:sx+.1*dy/len,y:sy-.1*dx/len},stop={id:k+'E'+j,buildingId:building.id,x:ex+.1*dy/len,y:ey-.1*dx/len};
      a.nodes.push(start,stop);a.walls.push({id:k+'W'+j,levelId:l.id,startNodeId:start.id,endNodeId:stop.id,kind:shared&&i===0&&j===1?'internal':'external',heightMode:'fixed',height,thickness:.2});
    }
    a.rooms.push({id:k,kind,levelId:l.id,profile,holes:[]});
  }
  return normalizeBuildingProject(p);
}
async function makeWorkspace(p,f,{shared=false,mixed=false,partial=false}={}){
  const w=createDesignProduction({project:p});
  for(const [i,room] of p.bim.authoring.rooms.entries()){
    if(partial&&i===0)continue;
    const common={expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),currency:mixed&&i===0?'USD':'CNY'};
    const edges=Array.from({length:4},(_,j)=>({edgeIndex:j,wallId:shared&&room.id.endsWith('-1')&&j===3?room.id.replace(/-1$/,'-0')+'W1':room.id+'W'+j,side:shared&&room.id.endsWith('-1')&&j===3?'right':'left',skirtingHeightM:.1,measurementSource:source,rates:{wall:rate(50),skirting:rate(20),reveal:rate(30)},revealDetails:[]}));
    const t=createProductionTask('interiors.finishes',{taskId:'finish-'+room.id,project:p});t.spaceIds=[room.id];t.input={project:null,horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:room.id,floor:face(0,40),ceiling:face(f.height-.1,50),requiredClearHeightM:2.4,clearHeightSource:source}]},wallFinish:{...common,spaceId:room.id,bottomM:0,topM:f.height-.1,edges}};w.tasks.push(t);
  }
  return normalizeDesignProduction(w);
}
async function calculate(p,f,opts){const w=await makeWorkspace(p,f,opts),r=await runDesignProduction(w,{createdAt});const linked=await linkStageFinishCosts(w,r);assert.equal(linked.unavailable.length,0,JSON.stringify(r.tasks.map(t=>({id:t.id,status:t.status,error:t.error,message:t.message}))));return linked;}
for(const f of [{kind:'residential',floors:1,width:5,depth:4,height:2.7},{kind:'office',floors:2,width:9,depth:6,height:3.1}]){
  const p=fixture(f,false),original=await hashJSON(p),a=await calculate(p,f,{}),mixed=await calculate(p,f,{mixed:true}),partial=await calculate(p,f,{partial:true});
  const sharedProject=fixture(f,true);sharedProject.revision=p.revision+1;
  const shared=await calculate(normalizeBuildingProject(sharedProject),f,{shared:true});
  const expected=90*f.width*f.depth+50*2*(f.width+f.depth)*(f.height-.2)+20*2*(f.width+f.depth)*.1;
  assert.equal(a.rows.length,2*f.floors);assert.equal(a.coverageStatus,'complete-active-room-selection');assert.deepEqual(a.aggregationBlockers,[]);assert.deepEqual(a.selectedTotalBlockers,[]);for(const row of a.rows)near(row.knownSubtotal,expected);
  assert.deepEqual(mixed.aggregationBlockers,['mixed-currency']);assert.deepEqual(mixed.selectedTotalBlockers,['mixed-currency']);assert.equal(mixed.currency,null);assert.equal(mixed.knownSubtotal,null);assert.equal(mixed.selectedTotal,null);assert.equal(mixed.rows.length,a.rows.length);
  assert.deepEqual(shared.aggregationBlockers,['shared-host-needs-coordination']);assert.equal(compareStageFinishCosts(a,shared).sameScope,false);assert.equal(compareStageFinishCosts(a,shared).knownSubtotalDelta,null);assert.equal(shared.conflicts.length,f.floors);assert.ok(shared.conflicts.every(c=>c.reason==='shared-host-needs-coordination'&&c.sharedWallIds.length===1));assert.equal(shared.knownSubtotal,null);assert.equal(shared.selectedTotal,null);
  for(const row of shared.rows)near(row.knownSubtotal,expected);
  assert.equal(partial.coverageStatus,'partial-active-room-selection');assert.deepEqual(partial.aggregationBlockers,[]);assert.equal(partial.rows.length,a.rows.length-1);assert.deepEqual(partial.unrepresentedRoomIds,['R0-0']);near(partial.selectedTotal,expected*(a.rows.length-1));assert.equal(partial.wholeProjectBudget,null);
  assert.equal(await hashJSON(p),original);
  console.log(JSON.stringify({kind:f.kind,rooms:a.rows.length,expectedRoomSubtotal:expected,quantityRows:a.rows.reduce((s,r)=>s+r.quantityRows,0),sharedHostConflicts:shared.conflicts.length,mixedCurrencyRows:mixed.rows.length,unrepresentedRoomIds:partial.unrepresentedRoomIds,partialTotal:partial.selectedTotal}));
}
