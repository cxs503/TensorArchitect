import {FACADES,clamp,facadeNormal,windowGeometry,localDirection,windowSunlitFraction,clipPolygon,polygonArea} from './geometry.js';

export const ENGINE_VERSION = '0.1.0';
export const DEFAULT_MODEL = Object.freeze({
  name:'杭州 · 研发办公楼',width:36,depth:18,floors:4,floorHeight:3.6,rotation:0,
  latitude:30.2741,longitude:120.1551,timezone:8,year:2026,month:7,day:21,hour:15,
  wwr:Object.freeze({N:.4,E:.4,S:.45,W:.45}),
  overhang:Object.freeze({N:.4,E:.5,S:.8,W:.8}),
  fin:Object.freeze({N:0,E:.3,S:0,W:.3}),glassVT:.65,glassSHGC:.45,roomDepth:6,
  targetFacade:'W',minDaylight:.8,maxProjection:2,
  locks:Object.freeze({area:true,rotation:true,wwr:false,overhang:false,fin:false}),version:1
});
export const MODEL_BOUNDS = Object.freeze({width:[8,120],depth:[8,80],floors:[1,20],floorHeight:[2.5,5.5],
  rotation:[0,360],latitude:[-89.9,89.9],longitude:[-180,180],timezone:[-12,14],year:[2000,2100],
  month:[1,12],day:[1,31],hour:[0,24],glassVT:[0,1],glassSHGC:[0,1],roomDepth:[2,12],
  minDaylight:[0,15],maxProjection:[0,3],version:[1,1]});
const INTEGER_FIELDS=new Set(['floors','year','month','day','version']);
function plain(x) { return x!==null && typeof x==='object' && !Array.isArray(x); }
function numeric(value,key,range,integer=false) {
  if(typeof value!=='number' || !Number.isFinite(value)) throw new TypeError(`${key} 必须是有限数字`);
  if(integer && !Number.isInteger(value)) throw new RangeError(`${key} 必须是整数`);
  if(value<range[0] || value>range[1]) throw new RangeError(`${key} 必须在 ${range[0]}–${range[1]} 范围内`);
  return value;
}
export function normalizeModel(input={}) {
  if(!plain(input)) throw new TypeError('模型必须是对象');
  const m={};
  for(const [key,range] of Object.entries(MODEL_BOUNDS)) {
    m[key]=numeric(input[key]===undefined?DEFAULT_MODEL[key]:input[key],key,range,INTEGER_FIELDS.has(key));
  }
  m.name=input.name===undefined?DEFAULT_MODEL.name:input.name;
  if(typeof m.name!=='string' || m.name.trim().length===0 || m.name.length>120) throw new TypeError('项目名称必须为 1–120 字符文本');
  m.name=m.name.trim();
  if(m.day>new Date(Date.UTC(m.year,m.month,0)).getUTCDate()) throw new RangeError('日期不存在');
  if(m.roomDepth>Math.min(m.width,m.depth)) throw new RangeError('标准房间进深不能超过建筑的最小平面尺寸');
  for(const [key,range] of [['wwr',[.1,.65]],['overhang',[0,3]],['fin',[0,3]]]) {
    if(input[key]!==undefined && !plain(input[key])) throw new TypeError(`${key} 必须是朝向参数对象`);
    m[key]={};
    for(const f of FACADES) m[key][f]=numeric(input[key]?.[f]===undefined?DEFAULT_MODEL[key][f]:input[key][f],`${key}.${f}`,range);
  }
  m.targetFacade=input.targetFacade===undefined?DEFAULT_MODEL.targetFacade:input.targetFacade;
  if(!FACADES.includes(m.targetFacade)) throw new RangeError('目标立面必须为 N/E/S/W');
  if(input.locks!==undefined && !plain(input.locks)) throw new TypeError('locks 必须是对象');
  m.locks={};
  for(const key of Object.keys(DEFAULT_MODEL.locks)) {
    const value=input.locks?.[key]===undefined?DEFAULT_MODEL.locks[key]:input.locks[key];
    if(typeof value!=='boolean') throw new TypeError(`locks.${key} 必须是布尔值`);
    m.locks[key]=value;
  }
  return m;
}
/** NOAA fractional-year approximation; geometric sun centre, no refraction or weather. */
export function sunPosition(input) {
  const {latitude,longitude,timezone,month,day,hour,year=2026}=input;
  for(const [key,value] of Object.entries({latitude,longitude,timezone,month,day,hour,year}))
    numeric(value,key,MODEL_BOUNDS[key],INTEGER_FIELDS.has(key));
  if(day>new Date(Date.UTC(year,month,0)).getUTCDate()) throw new RangeError('日期不存在');
  const leap=(year%4===0 && (year%100!==0 || year%400===0));
  const doy=Math.round((Date.UTC(year,month-1,day)-Date.UTC(year,0,1))/86400000)+1;
  const gamma=2*Math.PI/(leap?366:365)*(doy-1+(hour-12)/24);
  const eqtime=229.18*(.000075+.001868*Math.cos(gamma)-.032077*Math.sin(gamma)-.014615*Math.cos(2*gamma)-.040849*Math.sin(2*gamma));
  const decl=.006918-.399912*Math.cos(gamma)+.070257*Math.sin(gamma)-.006758*Math.cos(2*gamma)+.000907*Math.sin(2*gamma)-.002697*Math.cos(3*gamma)+.00148*Math.sin(3*gamma);
  const tst=hour*60+eqtime+4*longitude-60*timezone;
  const ha=(tst/4-180)*Math.PI/180,lat=latitude*Math.PI/180;
  const x=-Math.cos(decl)*Math.sin(ha);
  const y=Math.sin(lat)*Math.sin(decl)+Math.cos(lat)*Math.cos(decl)*Math.cos(ha);
  const z=Math.cos(lat)*Math.sin(decl)-Math.sin(lat)*Math.cos(decl)*Math.cos(ha);
  return {altitude:Math.asin(clamp(y,-1,1))*180/Math.PI,
    azimuth:(Math.atan2(x,z)*180/Math.PI+360)%360,direction:{x,y,z},
    declination:decl*180/Math.PI,equationOfTime:eqtime,solarTime:tst/60,
    model:'NOAA fractional-year, geometric sun centre'};
}

export const OVERCAST_HORIZONTAL_ILLUMINANCE=7*Math.PI/9;
const QUADRATURE_CACHE=new Map();
function gaussLegendre(n) {
  if(QUADRATURE_CACHE.has(n)) return QUADRATURE_CACHE.get(n);
  const nodes=[];
  for(let i=0;i<n;i++) {
    let z=Math.cos(Math.PI*(i+.75)/(n+.5)),derivative;
    for(let iteration=0;iteration<40;iteration++) {
      let p0=1,p1=z;
      for(let k=2;k<=n;k++) { const p=((2*k-1)*z*p1-(k-1)*p0)/k; p0=p1;p1=p; }
      derivative=n*(z*p1-p0)/(z*z-1);
      const next=z-p1/derivative;
      if(Math.abs(next-z)<2e-15){z=next;break;} z=next;
    }
    // Transform [-1,1] nodes and weights to [0,1].
    nodes.push({x:(z+1)/2,w:1/((1-z*z)*derivative*derivative)});
  }
  QUADRATURE_CACHE.set(n,nodes);return nodes;
}
function integrateSkyPolygon(poly,point,order) {
  if(poly.length<3 || polygonArea(poly)<1e-12) return 0;
  const nodes=gaussLegendre(order),a=poly[0];let sum=0;
  for(let i=1;i<poly.length-1;i++) {
    const b=poly[i],c=poly[i+1];
    const twiceArea=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));
    if(twiceArea<1e-12) continue;
    for(const u of nodes) for(const v of nodes) {
      const x=a[0]+u.x*(b[0]-a[0])+(1-u.x)*v.x*(c[0]-a[0]);
      const y=a[1]+u.x*(b[1]-a[1])+(1-u.x)*v.x*(c[1]-a[1]);
      const dx=x-point.x,dy=y-point.y,d=point.depth,r2=dx*dx+dy*dy+d*d;
      const luminance=(1+2*dy/Math.sqrt(r2))/3;
      sum+=u.w*v.w*(1-u.x)*twiceArea*luminance*dy*d/(r2*r2);
    }
  }
  return sum;
}
/** Direct sky illuminance through the visible aperture / unobstructed exterior horizontal illuminance, %. */
export function daylightAtPoint(window,overhang,fin,glassVT,point,resolution=24) {
  const h0=Math.max(window.sill,point.y),top=window.sill+window.height,half=window.width/2;
  if(top<=h0 || glassVT===0) return 0;
  const order=clamp(Math.round(resolution/3),4,32);
  const rect=[[-half,h0],[half,h0],[half,top],[-half,top]];
  const project=([x,y,z])=>{const t=point.depth/(point.depth+z);return [point.x+t*(x-point.x),point.y+t*(y-point.y)];};
  const shadows=[];
  if(overhang>0) shadows.push([[-half,top,0],[half,top,0],[half,top,overhang],[-half,top,overhang]].map(project));
  if(fin>0) for(const side of [-half,half]) shadows.push([[side,window.sill,0],[side,top,0],[side,top,fin],[side,window.sill,fin]].map(project));
  let e=integrateSkyPolygon(rect,point,order);
  // Project each occluder onto the aperture from the sensor. Exact polygon boundaries
  // remove shadow-edge aliasing; integrate only smooth illuminance inside each polygon.
  for(let mask=1;mask<(1<<shadows.length);mask++) {
    let p=rect,count=0;
    for(let k=0;k<shadows.length;k++) if(mask&(1<<k)){p=clipPolygon(p,shadows[k]);count++;}
    e+=(count%2?-1:1)*integrateSkyPolygon(p,point,order);
  }
  return 100*glassVT*Math.max(0,e)/OVERCAST_HORIZONTAL_ILLUMINANCE;
}
function daylightGrid(model,facade,window,resolution) {
  const rows=6,cols=5,grid=[];
  for(let row=0;row<rows;row++) for(let col=0;col<cols;col++) {
    const x=(col+.5)/cols*window.bayWidth-window.bayWidth/2;
    const depth=.5+(row+.5)/rows*(model.roomDepth-.5);
    const value=daylightAtPoint(window,model.overhang[facade],model.fin[facade],model.glassVT,{x,y:.8,depth},resolution);
    grid.push({x,depth,value,row,col});
  }
  const values=grid.map(p=>p.value);
  return {mean:values.reduce((a,b)=>a+b,0)/values.length,min:Math.min(...values),max:Math.max(...values),
    grid,rows,cols,sampleCount:rows*cols,unit:'%',metric:'直达阴天空光比例',planeHeight:.8,roomDepth:model.roomDepth,
    sampleRegion:{nearWindow:.5,farWindow:model.roomDepth,averaging:'30个均匀样点算术平均；不包含距窗0–0.5m区域'},
    apertureResolution:resolution,quadratureOrder:clamp(Math.round(resolution/3),4,32),
    scope:'独立标准窗单元；不含室内外反射、邻窗及周边建筑遮挡'};
}
function solarProfile(model,facade,window,timeStepMinutes=15) {
  const normal=facadeNormal(facade,model.rotation),dt=timeStepMinutes/60;
  let incident=0,received=0;
  const profile=[];
  for(let hour=6+dt/2;hour<18-1e-8;hour+=dt) {
    const sun=sunPosition({...model,hour}),d=localDirection(sun.direction,normal);
    const incoming=sun.altitude>0?700*Math.max(0,d.z):0;
    const fraction=incoming>0?windowSunlitFraction(window,model.overhang[facade],model.fin[facade],d):0;
    incident+=incoming*dt/1000; received+=incoming*fraction*dt/1000;
    profile.push({hour,incidentWm2:incoming,receivedWm2:incoming*fraction,
      transmittedWm2:incoming*fraction*model.glassSHGC,sunlitFraction:fraction});
  }
  return {incidentKWhM2Glazing:incident,receivedKWhM2Glazing:received,
    transmittedKWhM2Glazing:received*model.glassSHGC,
    transmittedKWhM2Facade:received*model.glassSHGC*model.wwr[facade],
    unshadedTransmittedKWhM2Facade:incident*model.glassSHGC*model.wwr[facade],
    shadeFraction:incident>0?clamp(1-received/incident,0,1):0,
    profile,timeStepMinutes,fromHour:6,toHour:18,dni:700,
    metric:'设计日直射得热指标',unit:'kWh/m² 立面',timeBasis:'用户指定 UTC 偏移的当地民用时间'};
}
export function evaluate(input,options={}) {
  const model=normalizeModel(input),facades={},sun=sunPosition(model);
  const resolution=options.daylightResolution??24;
  if(!Number.isInteger(resolution) || resolution<8 || resolution>160) throw new RangeError('采光积分分辨率必须为 8–160 整数');
  const step=options.timeStepMinutes??15;
  if(typeof step!=='number' || !Number.isFinite(step) || step<1 || step>60 || Math.abs(720/step-Math.round(720/step))>1e-8) throw new RangeError('时间步长必须为 1–60 分钟且整除12小时');
  const only=options.onlyFacade;
  if(only!==undefined && !FACADES.includes(only)) throw new RangeError('分析立面无效');
  if(only!==undefined && only!==model.targetFacade) throw new RangeError('局部分析立面必须与目标立面一致');
  for(const facade of only?[only]:FACADES) {
    const normal=facadeNormal(facade,model.rotation),window=windowGeometry(model,facade);
    const local=localDirection(sun.direction,normal),sunFacing=sun.altitude>0 && local.z>1e-10;
    const instantSunlitFraction=sunFacing?windowSunlitFraction(window,model.overhang[facade],model.fin[facade],local):0;
    facades[facade]={normal,window,solar:solarProfile(model,facade,window,step),
      daylight:daylightGrid(model,facade,window,resolution),sunFacing,instantSunlitFraction,
      instantShadeFraction:sunFacing?1-instantSunlitFraction:0};
  }
  const selected=facades[model.targetFacade]??facades[only];
  const maxUsed=Math.max(...Object.values(model.overhang),...Object.values(model.fin));
  const items=[
    {id:'daylight',label:'目标立面直达阴天空光比例',passed:selected.daylight.mean>=model.minDaylight,
      value:selected.daylight.mean,limit:model.minDaylight,message:'平均值下限，仅用于本次方案筛选；非规范采光验收'},
    {id:'projection',label:'所有立面最大遮阳外挑',passed:maxUsed<=model.maxProjection+1e-9,
      value:maxUsed,limit:model.maxProjection,message:'上遮阳与侧翼均受此限值约束'}
  ];
  return {model,engineVersion:ENGINE_VERSION,sun,
    geometry:{area:model.width*model.depth*model.floors,height:model.floors*model.floorHeight,footprint:model.width*model.depth},
    facades,selected,constraints:{feasible:items.every(i=>i.passed),items},
    assumption:{solar:'设计日 06:00–18:00，当太阳高于地平线时固定 DNI=700 W/m²；不是实测气象或全年能耗',
      daylight:'标准阴天亮度分布；窗直达天空光；忽略室内外反射、窗框、壁厚和邻窗/周边遮挡',
      geometry:'独立标准窗单元；遮阳为窗宽零厚板，侧翼与窗同高；整栋仅作重复排布展示',
      decision:'方案比较研究工具，不提供结构、消防、节能或采光规范合规结论'}};
}

export {facadeNormal,windowGeometry,windowSunlitFraction};
