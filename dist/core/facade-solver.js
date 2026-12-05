import {SCENE_ENGINE_VERSION,normalizeScene,sceneKey,sceneSurfaces} from './facade-scene.js';
import {sunPosition} from './physics.js';

export const FACADE_QUALITY=Object.freeze({
  draft:Object.freeze({windowDivisions:4,skyPointDivisions:2,skyAltitudeBands:6,skyAzimuthBands:12,timeDivisor:1}),
  standard:Object.freeze({windowDivisions:10,skyPointDivisions:3,skyAltitudeBands:12,skyAzimuthBands:24,timeDivisor:1}),
  fine:Object.freeze({windowDivisions:20,skyPointDivisions:6,skyAltitudeBands:24,skyAzimuthBands:48,timeDivisor:2})
});
const EPS=1e-9,PARALLEL=1e-12;
const clamp01=x=>Math.min(1,Math.max(0,x));

function localSun(scene,hour){
  const sun=sunPosition({...scene.location,...scene.scenario,hour}),a=scene.facade.azimuth*Math.PI/180;
  return {...sun,local:{u:-Math.cos(a)*sun.direction.x+Math.sin(a)*sun.direction.z,v:sun.direction.y,n:Math.sin(a)*sun.direction.x+Math.cos(a)*sun.direction.z}};
}
function rectangle(surface){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const p of surface.localPoints)for(const [i,k] of ['u','v','n'].entries()){lo[i]=Math.min(lo[i],p[k]);hi[i]=Math.max(hi[i],p[k]);}
  const axis=lo.findIndex((v,i)=>Math.abs(hi[i]-v)<EPS);
  if(axis<0)throw new Error('求解器只支持共享场景中的轴对齐矩形面');
  return {id:surface.id,ownerId:surface.ownerId,kind:surface.kind,axis,plane:lo[axis],lo,hi};
}
function distance(rect,u,v,n,d){
  let t,a,b,amin,amax,bmin,bmax;
  if(rect.axis===0){if(Math.abs(d.u)<PARALLEL)return Infinity;t=(rect.plane-u)/d.u;a=v+t*d.v;b=n+t*d.n;amin=rect.lo[1];amax=rect.hi[1];bmin=rect.lo[2];bmax=rect.hi[2];}
  else if(rect.axis===1){if(Math.abs(d.v)<PARALLEL)return Infinity;t=(rect.plane-v)/d.v;a=u+t*d.u;b=n+t*d.n;amin=rect.lo[0];amax=rect.hi[0];bmin=rect.lo[2];bmax=rect.hi[2];}
  else{if(Math.abs(d.n)<PARALLEL)return Infinity;t=(rect.plane-n)/d.n;a=u+t*d.u;b=v+t*d.v;amin=rect.lo[0];amax=rect.hi[0];bmin=rect.lo[1];bmax=rect.hi[1];}
  return t>EPS&&a>=amin-EPS&&a<=amax+EPS&&b>=bmin-EPS&&b<=bmax+EPS?t:Infinity;
}
function tree(rects){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const r of rects)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],r.lo[k]);hi[k]=Math.max(hi[k],r.hi[k]);}
  if(rects.length<=5)return {lo,hi,rects};
  const ext=hi.map((v,i)=>v-lo[i]),axis=ext.indexOf(Math.max(...ext)),sorted=[...rects].sort((a,b)=>(a.lo[axis]+a.hi[axis])-(b.lo[axis]+b.hi[axis])),mid=sorted.length>>1;
  return {lo,hi,left:tree(sorted.slice(0,mid)),right:tree(sorted.slice(mid))};
}
function boxHit(node,u,v,n,d){
  let tmin=EPS,tmax=Infinity;
  for(let k=0;k<3;k++){
    const p=k===0?u:k===1?v:n,dir=k===0?d.u:k===1?d.v:d.n;
    if(Math.abs(dir)<PARALLEL){if(p<node.lo[k]-EPS||p>node.hi[k]+EPS)return false;continue;}
    let a=(node.lo[k]-EPS-p)/dir,b=(node.hi[k]+EPS-p)/dir;
    if(a>b){const c=a;a=b;b=c;}
    tmin=Math.max(tmin,a);tmax=Math.min(tmax,b);if(tmax<tmin)return false;
  }
  return true;
}
function treeBlocked(node,u,v,n,d){
  if(!boxHit(node,u,v,n,d))return false;
  if(node.rects){for(const r of node.rects)if(distance(r,u,v,n,d)!==Infinity)return true;return false;}
  return treeBlocked(node.left,u,v,n,d)||treeBlocked(node.right,u,v,n,d);
}
function compile(scene){
  const surfaces=sceneSurfaces(scene),rects=surfaces.filter(s=>s.opaque).map(rectangle);
  // A ray starting on an aperture and going outwards can never hit the coplanar wall.
  // Keep those faces in the public mesh and in general ray queries; omit in this fast path only.
  const outward=rects.filter(r=>r.kind!=='wall'),bvh=outward.length>24?tree(outward):null;
  let rayCount=0;
  const blocked=(u,v,n,d)=>{rayCount++;if(bvh)return treeBlocked(bvh,u,v,n,d);for(const r of outward)if(distance(r,u,v,n,d)!==Infinity)return true;return false;};
  return {surfaces,rects,blocked,get rayCount(){return rayCount;}};
}

/** Diagnostic bridge: first opaque hit of explicit facade-local rays, no sunlight assumptions. */
export function traceSceneRays(input,rays){
  const scene=normalizeScene(input),compiled=compile(scene);
  if(!Array.isArray(rays)||rays.length>2000000)throw new RangeError('射线必须为最多 2000000 项数组');
  return rays.map((r,i)=>{
    const n=r.n??0,d=r.direction;
    if(!d||[r.u,r.v,n,d.u,d.v,d.n].some(x=>typeof x!=='number'||!Number.isFinite(x)))throw new TypeError(`射线 ${i+1} 必须含有限坐标与方向`);
    const len=Math.hypot(d.u,d.v,d.n);if(len<PARALLEL)throw new RangeError('射线方向不能为零');
    const unit={u:d.u/len,v:d.v/len,n:d.n/len};let nearest=Infinity,hit=null;
    for(const rect of compiled.rects){const t=distance(rect,r.u,r.v,n,unit);if(t<nearest){nearest=t;hit=rect;}}
    return {blocked:hit!==null,hitId:hit?.id??null,ownerId:hit?.ownerId??null,distance:hit?nearest:null};
  });
}

function samples(w,count){
  const out=[];for(let row=0;row<count;row++)for(let col=0;col<count;col++)out.push({u:w.u+(col+.5)/count*w.width,v:w.v+(row+.5)/count*w.height,value:0});
  return out;
}
/** Equal-solid-angle midpoint cells over the upper, outward quarter sphere (solid angle pi). */
function skyDirections(settings){
  const out=[];
  for(let row=0;row<settings.skyAltitudeBands;row++){
    const v=(row+.5)/settings.skyAltitudeBands,r=Math.sqrt(1-v*v);
    for(let col=0;col<settings.skyAzimuthBands;col++){
      const phi=-Math.PI/2+Math.PI*(col+.5)/settings.skyAzimuthBands;
      out.push({u:r*Math.sin(phi),v,n:r*Math.cos(phi)});
    }
  }
  return out;
}
function run(scene,quality){
  const settings=FACADE_QUALITY[quality],compiled=compile(scene),sun=localSun(scene,(scene.scenario.startHour+scene.scenario.endHour)/2);
  const step=scene.scenario.stepMinutes/settings.timeDivisor/60,times=[];
  let unshaded=0,lowSunIncident=0;
  for(let start=scene.scenario.startHour;start<scene.scenario.endHour-1e-10;start+=step){
    const dt=Math.min(step,scene.scenario.endHour-start),hour=start+dt/2,s=localSun(scene,hour),facing=s.altitude>0&&s.local.n>PARALLEL;
    const irradiance=facing?scene.scenario.dni*s.local.n:0,energy=irradiance*dt/1000;
    unshaded+=energy;if(s.altitude>0&&s.altitude<5)lowSunIncident+=energy;
    times.push({hour,dt,d:s.local,facing,energy});
  }
  const directions=skyDirections(settings),windows=[];
  for(const w of scene.windows){
    const grid=samples(w,settings.windowDivisions);let sunlitHours=0,instantLit=0;
    for(const p of grid){
      for(const t of times)if(t.facing&&!compiled.blocked(p.u,p.v,0,t.d)){p.value+=t.energy;sunlitHours+=t.dt;}
      if(sun.altitude>0&&sun.local.n>PARALLEL&&!compiled.blocked(p.u,p.v,0,sun.local))instantLit++;
    }
    let skyVisible=0;const skyPoints=samples(w,settings.skyPointDivisions);
    for(const p of skyPoints)for(const d of directions)if(!compiled.blocked(p.u,p.v,0,d))skyVisible++;
    const incident=grid.reduce((total,p)=>total+p.value,0)/grid.length;
    windows.push({id:w.id,area:w.width*w.height,incidentKWhM2:incident,unshadedKWhM2:unshaded,heatGainKWhM2:incident*w.glassSHGC,
      blockedFraction:unshaded>0?clamp01(1-incident/unshaded):0,exposureHours:sunlitHours/grid.length,
      skyView:skyVisible/(skyPoints.length*directions.length),instantSunlitFraction:instantLit/grid.length,grid});
  }
  const windowArea=windows.reduce((s,w)=>s+w.area,0),incidentKWh=windows.reduce((s,w)=>s+w.area*w.incidentKWhM2,0),heatGainKWh=windows.reduce((s,w)=>s+w.area*w.heatGainKWhM2,0);
  const meanSkyView=windows.reduce((s,w)=>s+w.area*w.skyView,0)/windowArea,minSkyView=Math.min(...windows.map(w=>w.skyView));
  const maxProjection=Math.max(...scene.windows.flatMap(w=>[w.overhang,w.leftFin,w.rightFin]));
  const skyFail=windows.filter(w=>w.skyView+1e-12<scene.constraints.minSkyView).map(w=>w.id),projectionFail=scene.windows.filter(w=>Math.max(w.overhang,w.leftFin,w.rightFin)>scene.constraints.maxProjection+1e-9).map(w=>w.id);
  const items=[
    {id:'sky-view',label:'每扇窗最低窗外天空可见率',passed:skyFail.length===0,value:minSkyView,limit:scene.constraints.minSkyView,windowIds:skyFail,
      message:skyFail.length?`${skyFail.join('、')} 低于用户设定阈值`:'所有窗达到本次几何筛选阈值；不是室内采光合格结论'},
    {id:'projection',label:'所有窗最大遮阳外挑',passed:projectionFail.length===0,value:maxProjection,limit:scene.constraints.maxProjection,windowIds:projectionFail,
      message:projectionFail.length?`${projectionFail.join('、')} 超过最大外挑`:'包含锁定窗和未参与搜索窗的所有上遮阳、左侧翼、右侧翼'}
  ];
  return {engineVersion:SCENE_ENGINE_VERSION,sceneKey:sceneKey(scene),scene,quality,
    sun:{...sun,hour:(scene.scenario.startHour+scene.scenario.endHour)/2},windows,
    summary:{windowArea,incidentKWh,heatGainKWh,meanIncidentKWhM2:incidentKWh/windowArea,blockedFraction:unshaded>0?clamp01(1-incidentKWh/(windowArea*unshaded)):0,meanSkyView},
    constraints:{feasible:items.every(x=>x.passed),items},
    assumptions:[
      '同一个显式立面场景：所有窗的遮阳和外部箱体共同参与遮挡；玻璃视为接收面，墙、遮阳和外部箱体为不透明面。',
      '设计日采用用户给定的恒定 DNI；太阳位置为 NOAA 几何太阳中心近似，按指定 UTC 偏移的当地民用时间积分；无气象观测、散射辐射、地面反射或全年分析。',
      '窗外天空可见率是每扇窗面积平均的上方、朝外四分之一球面可见立体角比例（分母 π sr），不是余弦加权视因数、室内采光、DF 或照度。',
      'SHGC 折算直射得热指标=窗面直射入射量×常数 SHGC；不含角度依赖、热平衡、设备效率，不代表制冷负荷或节能量。',
      '矩形窗和零厚度遮阳；无窗框、壁厚、曲面、透明遮阳或反射。采样积分近似不构成规范、结构、施工节点或实测精度认证。'
    ],
    diagnostics:{surfaceCount:compiled.surfaces.length,opaqueSurfaceCount:compiled.rects.length,rayCount:compiled.rayCount,
      settings:{...settings,timeStepMinutes:step*60,timeSamples:times.length,solarPointsPerWindow:settings.windowDivisions**2,skyPointsPerWindow:settings.skyPointDivisions**2,skyDirectionsPerPoint:directions.length},
      gridMetric:'窗面采样点时段直射入射量',gridUnit:'kWh/m²',gridCoordinates:'立面绝对局部 u/v，单位 m',
      exposureHoursDefinition:'窗面积平均的几何直射暴露时长；逐点可见太阳时间积分，非任一点有日照的时间跨度',
      skyDefinition:'窗面积平均的无遮挡前上方立体角 / π；均匀立体角采样，无亮度或余弦权重',
      unshadedDefinition:'移除所有外部箱体和遮阳后的同朝向无限制窗面直射入射量，仅为遮挡分母',
      lowSunIncidentFraction:unshaded>0?lowSunIncident/unshaded:0,
      nearConstraintBoundary:Math.abs(minSkyView-scene.constraints.minSkyView)<.02,
      convergence:{status:'not-run',note:'单一分辨率结果；精细复算将比较标准网格。分辨率差值不是实际建筑预测误差上界。'}}};
}

export function evaluateScene(input,{quality='standard'}={}){
  if(!Object.hasOwn(FACADE_QUALITY,quality))throw new RangeError('计算质量必须为 draft、standard 或 fine');
  const scene=normalizeScene(input),result=run(scene,quality);
  if(quality==='fine'){
    const coarse=run(scene,'standard');
    const windows=result.windows.map((w,i)=>({id:w.id,incidentDifferenceKWhM2:w.incidentKWhM2-coarse.windows[i].incidentKWhM2,skyViewDifference:w.skyView-coarse.windows[i].skyView}));
    result.diagnostics.convergence={status:'compared',referenceQuality:'standard',meanIncidentDifferenceKWhM2:result.summary.meanIncidentKWhM2-coarse.summary.meanIncidentKWhM2,
      maxWindowIncidentDifferenceKWhM2:Math.max(...windows.map(w=>Math.abs(w.incidentDifferenceKWhM2))),maxWindowSkyViewDifference:Math.max(...windows.map(w=>Math.abs(w.skyViewDifference))),
      coarseFeasible:coarse.constraints.feasible,fineFeasible:result.constraints.feasible,windows,
      note:'同时加密窗面、天空方向和时间步长得到的观测差值；不是严格误差界，也不验证现实建筑或规范合格。'};
  }
  return result;
}
