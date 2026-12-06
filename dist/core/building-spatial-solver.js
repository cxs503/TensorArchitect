/** Bounded orthogonal target-area planner. No input, target or envelope is changed.
 * Rooms occupy their stated target area. Spare floor area is represented by real,
 * separately named reserve rooms / shared foyers in the canonical geometry.
 * This strip-layout search is not a general proof of architectural feasibility.
 */
import {STAIR_DESIGN_BASIS} from './building-stairs.js';
const EPS=1e-7,T=.2,OUTER=.3,CORE=2.6,MIN_WIDTH=1.2;
export const SPATIAL_SOLVER_POLICY=Object.freeze({id:'orthogonal-target-fit-v1',wallThickness:T,externalWallThickness:OUTER,coreWidth:CORE,minimumRoomWidth:MIN_WIDTH,
  scope:'Fixed rectangular envelope; three corridor strategies; exact stated room areas; no regulatory or specialist approval.'});
export class LayoutFeasibilityError extends RangeError {
  constructor(message,diagnostics=[]){super('当前正交布局无法容纳原任务书：'+message+'。项目、目标面积和控制值未修改。');this.name='LayoutFeasibilityError';this.code='layout-infeasible';this.diagnostics=diagnostics;}
}
const sum=rooms=>rooms.reduce((n,r)=>n+r.targetArea,0);
const requiredDepth=(rooms,zoneWidth)=>rooms.length?sum(rooms)/(zoneWidth-T*(rooms.length-1)):0;
const fail=(code,message,extra={})=>{throw new LayoutFeasibilityError(message,[{code,scope:'bounded orthogonal strip-layout search; general architectural feasibility is not established',...extra}]);};

function planRoomBand(rooms,rowDepth,zoneWidth,parameters,levelId,side){
  if(zoneWidth<MIN_WIDTH-EPS)fail('row-width','楼层 '+levelId+' 的房间带净宽不足',{levelId,side,zoneWidth,required:MIN_WIDTH});
  if(!rooms.length)return {depth:rowDepth,foyerDepth:0,rooms:[],reserveWidth:zoneWidth};
  const target=sum(rooms),exact=requiredDepth(rooms,zoneWidth),maxDepth=Math.min(rowDepth,...rooms.map(r=>r.targetArea/MIN_WIDTH));
  if(!Number.isFinite(exact)||exact<=0||exact>maxDepth+EPS)fail('target-area-capacity','楼层 '+levelId+' 的 '+side+' 房间带不足以容纳目标面积及最小净宽',{levelId,side,targetArea:target,availableRowDepth:rowDepth,requiredRowDepth:exact,maximumDepthForRoomWidth:maxDepth,programIds:[...new Set(rooms.map(r=>r.programId))]});
  // Weights affect preferred room proportions; they never scale an area target.
  const preferred=rooms.reduce((n,r)=>n+Math.sqrt(r.targetArea)/(parameters.roomWeights[r.programId]??1),0)/rooms.length;
  const foyerMinimum=Math.max(1.2,parameters.corridorWidth),foyerMax=rowDepth-T-foyerMinimum;
  const options=[];
  const consider=(depth,withFoyer)=>{
    if(!Number.isFinite(depth)||depth<exact-EPS||depth>maxDepth+EPS||depth<MIN_WIDTH-EPS)return;
    const foyerDepth=withFoyer?rowDepth-depth-T:0;
    if(withFoyer&&foyerDepth<foyerMinimum-EPS)return;
    if(!withFoyer&&Math.abs(depth-rowDepth)>EPS)return;
    const withoutReserve=zoneWidth-T*(rooms.length-1)-target/depth;
    let reserveWidth=0;
    if(Math.abs(withoutReserve)>1e-6){reserveWidth=withoutReserve-T;if(reserveWidth<MIN_WIDTH-EPS)return;}
    const widths=rooms.map(r=>r.targetArea/depth);
    if(widths.some(w=>w<MIN_WIDTH-EPS))return;
    const shapeCost=rooms.reduce((n,r,i)=>n+Math.abs(Math.log(widths[i]/depth*(parameters.roomWeights[r.programId]??1))),0)/rooms.length;
    options.push({depth,foyerDepth,reserveWidth,rooms:rooms.map((r,i)=>({...r,width:widths[i]})),cost:shapeCost+(withFoyer?.03:0)});
  };
  // Exact-width fill and spare-room alternatives avoid inaccessible residual slivers.
  const reserveDenominator=zoneWidth-T*rooms.length-MIN_WIDTH;
  const reserveDepth=reserveDenominator>0?target/reserveDenominator:Infinity;
  consider(rowDepth,false);
  for(const d of [exact,preferred,Math.max(preferred,reserveDepth),foyerMax,Math.min(foyerMax,Math.max(exact,preferred)),reserveDepth])consider(d,true);
  if(!options.length)fail('strip-packing','楼层 '+levelId+' 的 '+side+' 目标面积可满足总量，但本布局无法同时布置可通行的前厅和余量空间',{levelId,side,targetArea:target,availableRowDepth:rowDepth,minimumRequiredDepth:exact,scope:'bounded strip-layout search, not proof of general infeasibility'});
  options.sort((a,b)=>a.cost-b.cost||a.foyerDepth-b.foyerDepth);
  const {cost,...best}=options[0];return best;
}

export function solveOrthogonalLayout(project,parameters){
  const transpose=parameters.strategy==='vertical',single=parameters.strategy==='perimeter';
  const levels=[...project.levels].sort((a,b)=>a.buildingId.localeCompare(b.buildingId)||a.elevation-b.elevation||a.id.localeCompare(b.id));
  const buildings=new Map(project.buildings.map(b=>[b.id,b])),assignment=new Map(levels.map(l=>[l.id,[]]));
  const levelState=levels.map(level=>{const b=buildings.get(level.buildingId),length=transpose?b.depth:b.width,depth=transpose?b.width:b.depth,totalRowDepth=depth-2*OUTER-(single?1:2)*T-parameters.corridorWidth,zoneWidth=length-2*OUTER-(single?2:1)*(CORE+T);return {level,length,depth,totalRowDepth,zoneWidth,capacity:Math.max(0,totalRowDepth*zoneWidth),load:0};});
  const instances=[];for(const q of project.program)for(let n=1;n<=q.count;n++)instances.push({instance:n,name:q.name+' '+n,kind:q.kind,programId:q.id,targetArea:q.targetArea});
  if(instances.length>350)fail('room-limit','空间需求数量超过当前 350 个房间执行器范围',{roomCount:instances.length,limit:350});
  // Area-balanced distribution is independent of requested within-floor ordering.
  // Unequal building wings receive loads proportional to their actual usable envelope.
  const ranked=[...instances].sort((a,b)=>b.targetArea-a.targetArea||project.program.findIndex(q=>q.id===a.programId)-project.program.findIndex(q=>q.id===b.programId)||a.instance-b.instance);
  for(const room of ranked){
    const choices=levelState.filter(s=>s.capacity>0&&room.targetArea<=s.capacity+EPS).sort((a,b)=>(a.load+room.targetArea)/a.capacity-(b.load+room.targetArea)/b.capacity||a.level.id.localeCompare(b.level.id));
    if(!choices.length)fail('individual-room-capacity',room.name+' 的目标面积超过所有可用楼层的正交房间带',{programId:room.programId,targetArea:room.targetArea,largestAvailableArea:Math.max(...levelState.map(s=>s.capacity))});
    const selected=choices[0];selected.load+=room.targetArea;assignment.get(selected.level.id).push({...room,id:selected.level.id+'-'+room.programId+'-'+room.instance});
  }
  const rows=new Map();
  for(const state of levelState){
    const rooms=assignment.get(state.level.id).sort((a,b)=>parameters.programOrder.indexOf(a.programId)-parameters.programOrder.indexOf(b.programId)||a.instance-b.instance);
    if(single)rows.set(state.level.id,[rooms]);
    else {const a=[],b=[];let areaA=0,areaB=0;for(const room of rooms){if(areaA<=areaB){a.push(room);areaA+=room.targetArea;}else{b.push(room);areaB+=room.targetArea;}}rows.set(state.level.id,[a,b]);}
  }
  const splitByBuilding=new Map();
  for(const building of project.buildings){
    const states=levelState.filter(s=>s.level.buildingId===building.id);if(!states.length)continue;
    const total=states[0].totalRowDepth;
    if(single){if(total<2.5)fail('corridor-depth',building.name+' 进深不足以容纳走道和净空间',{buildingId:building.id,available:total});splitByBuilding.set(building.id,[total]);continue;}
    let minA=2.5,minB=2.5,totalA=0,totalB=0;
    for(const state of states){const [a,b]=rows.get(state.level.id);minA=Math.max(minA,requiredDepth(a,state.zoneWidth));minB=Math.max(minB,requiredDepth(b,state.zoneWidth));totalA+=sum(a);totalB+=sum(b);}
    if(minA+minB>total+EPS)fail('floor-capacity','按当前楼层分配与条带布局，'+building.name+' 的两侧房间带目标面积超过此分配的可用容量',{buildingId:building.id,requiredDepth:minA+minB,availableDepth:total,minimumSideDepths:[minA,minB]});
    // Same depths on every floor preserve aligned stairs. Their required run is
    // derived from this building's actual largest rise, not a fixed 3.6 m example.
    const rise=states.slice(1).reduce((max,state,i)=>Math.max(max,state.level.elevation-states[i].level.elevation),0),basis=STAIR_DESIGN_BASIS;
    const preferredMin=states.length>1?2*basis.landingDepth+(Math.ceil(rise/(2*basis.maxRiser)-1e-10)-1)*basis.treadDepth:2.5;
    const low=Math.max(minA,preferredMin),high=total-Math.max(minB,preferredMin);
    if(low>high+EPS)fail('stair-reservation-capacity',building.name+' 的固定进深不足以同时容纳目标房间与按实际层间升高推导的两处楼梯',{buildingId:building.id,maximumRise:rise,requiredStairDepth:preferredMin,availableRowsDepth:total,designBasis:{...basis}});
    const preferred=total*(totalA+30)/(totalA+totalB+60),a=Math.min(high,Math.max(low,preferred));
    splitByBuilding.set(building.id,[a,total-a]);
  }
  // A narrow residual beside a core is absorbed by a consistently enlarged
  // circulation reservation, never by changing a required room's target area.
  // The shared width is solved across every storey so core alignment is retained.
  const coreWidths=new Map();
  for(const building of project.buildings){
    const states=levelState.filter(s=>s.level.buildingId===building.id),depths=splitByBuilding.get(building.id);
    if(!states.length)continue;
    const candidates=[CORE];
    if(single)for(const state of states){const rr=rows.get(state.level.id)[0];if(rr.length){const spare=state.zoneWidth-T*(rr.length-1)-sum(rr)/depths[0];if(spare>EPS&&spare<MIN_WIDTH+T-EPS)candidates.push(CORE+spare/2);}}
    let selected=null,lastError;
    for(const coreWidth of [...new Set(candidates)]){
      try{for(const state of states)for(const [index,rr] of rows.get(state.level.id).entries())planRoomBand(rr,depths[index],state.zoneWidth-(single?2:1)*(coreWidth-CORE),parameters,state.level.id,index===0?'A':'B');selected=coreWidth;break;}
      catch(error){if(!(error instanceof LayoutFeasibilityError))throw error;lastError=error;}
    }
    if(selected===null)throw lastError;
    coreWidths.set(building.id,selected);
  }
  return {policy:{...SPATIAL_SOLVER_POLICY},levels:levelState.map(state=>{const depths=splitByBuilding.get(state.level.buildingId),roomRows=rows.get(state.level.id),coreWidth=coreWidths.get(state.level.buildingId),zoneWidth=state.zoneWidth-(single?2:1)*(coreWidth-CORE);return {...state,coreWidth,zoneWidth,load:undefined,capacity:undefined,rows:roomRows.map((rooms,index)=>({side:index===0?'A':'B',rowDepth:depths[index],coreCount:single?2:1,...planRoomBand(rooms,depths[index],zoneWidth,parameters,state.level.id,index===0?'A':'B')}))};})};
}
