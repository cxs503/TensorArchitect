/** Canonical metre-based facade scene shared by solver, viewer and file exports. */
export const SCENE_ENGINE_VERSION='0.2.0';
const FORMAT='tensorarchitect-facade-scene';
const MAX_WINDOWS=48,MAX_OBSTACLES=20;
const SHADE_FIELDS=['overhang','leftFin','rightFin'];
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

export const DEFAULT_SCENE=freeze({
  format:FORMAT,schemaVersion:2,id:'scene-demo',name:'办公立面 · 验证样例',revision:1,units:'m',
  facade:{id:'F01',name:'西立面',width:12,height:8,azimuth:270,origin:{x:0,y:0,z:0}},
  location:{latitude:30.2741,longitude:120.1551,timezone:8},
  scenario:{year:2026,month:7,day:21,startHour:8,endHour:18,stepMinutes:30,dni:700},
  windows:Array.from({length:6},(_,i)=>({id:`W0${i+1}`,name:`窗 ${String(i+1).padStart(2,'0')}`,
    u:1.1+(i%3)*3.8,v:i<3?1:4.7,width:2.2,height:2.2,glassSHGC:.45,
    overhang:.6,leftFin:0,rightFin:0,locked:false})),
  obstacles:[{id:'CTX01',name:'外部遮挡体 · 验证用',u:9.4,v:0,n:4,width:3.8,height:8.5,depth:2.5}],
  constraints:{maxProjection:2,minSkyView:.35,catalogue:[0,.3,.6,.9,1.2,1.5,1.8,2]},
  provenance:{kind:'validation-example',reference:'显式尺寸验证样例',note:'不对应真实工程；外部箱体用于验证位置差异',geometryReviewed:false}
});

function object(value,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${label} 必须是普通对象`);
  return value;
}
function number(value,label,min,max,integer=false){
  if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError(`${label} 必须是有限数字，不能缺省或使用数字字符串`);
  if(value<min||value>max||(integer&&!Number.isInteger(value)))throw new RangeError(`${label} 必须为 ${min}–${max} 范围内${integer?'的整数':'的数字'}`);
  return Object.is(value,-0)?0:value;
}
function string(value,label,max=160,empty=false){
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim()))throw new TypeError(`${label} 必须为${empty?'不超过':'1–'}${max} 字符文本`);
  return value.trim();
}
function id(value,label){
  const s=string(value,label,64);
  if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s))throw new TypeError(`${label} 仅允许字母、数字和 _ . : -，首字符须为字母或数字`);
  return s;
}
function bool(value,label){if(typeof value!=='boolean')throw new TypeError(`${label} 必须是布尔值`);return value;}
function named(value,label){object(value,label);return {id:id(value.id,`${label}.id`),name:string(value.name,`${label}.name`)};}

/** No dimensions/material/scenario defaults on import. All canonical physical fields are required. */
export function normalizeScene(input){
  const a=object(input,'场景');
  if(a.format!==FORMAT||a.schemaVersion!==2||a.units!=='m')throw new RangeError('场景格式必须为 tensorarchitect-facade-scene、schemaVersion=2、units=m');
  const scene={format:FORMAT,schemaVersion:2,...named(a,'场景'),revision:number(a.revision,'revision',1,1e9,true),units:'m'};
  const f=object(a.facade,'立面'),origin=object(f.origin,'立面原点');
  scene.facade={...named(f,'立面'),width:number(f.width,'立面宽度',.5,500),height:number(f.height,'立面高度',.5,300),
    azimuth:number(f.azimuth,'立面方位角',0,360),origin:{x:number(origin.x,'原点 x',-1e6,1e6),y:number(origin.y,'原点 y',-1e6,1e6),z:number(origin.z,'原点 z',-1e6,1e6)}};
  const l=object(a.location,'位置');
  scene.location={latitude:number(l.latitude,'纬度',-89.9,89.9),longitude:number(l.longitude,'经度',-180,180),timezone:number(l.timezone,'UTC 偏移',-12,14)};
  const s=object(a.scenario,'设计工况');
  scene.scenario={year:number(s.year,'年份',2000,2100,true),month:number(s.month,'月份',1,12,true),day:number(s.day,'日期',1,31,true),
    startHour:number(s.startHour,'开始时间',0,24),endHour:number(s.endHour,'结束时间',0,24),stepMinutes:number(s.stepMinutes,'时间步长',1,60),dni:number(s.dni,'DNI',0,1400)};
  if(s.day>new Date(Date.UTC(s.year,s.month,0)).getUTCDate())throw new RangeError('设计日期不存在');
  if(s.endHour<=s.startHour)throw new RangeError('结束时间必须晚于开始时间；跨午夜工况须拆分');
  if((s.endHour-s.startHour)*60<s.stepMinutes-1e-9)throw new RangeError('时间步长不能超过设计时段长度');
  if(!Array.isArray(a.windows)||a.windows.length<1||a.windows.length>MAX_WINDOWS)throw new RangeError(`场景必须包含 1–${MAX_WINDOWS} 个窗对象`);
  const ids=new Set([scene.facade.id]);
  const unique=(value,label)=>{if(ids.has(value))throw new RangeError(`${label} ID ${value} 重复`);ids.add(value);};
  scene.windows=a.windows.map((w,i)=>{
    const label=`窗 ${i+1}`,out={...named(w,label)};unique(out.id,label);
    for(const [k,min,max] of [['u',0,500],['v',0,300],['width',.05,100],['height',.05,100],['glassSHGC',0,1],...SHADE_FIELDS.map(k=>[k,0,5])])out[k]=number(w[k],`${out.id}.${k}`,min,max);
    out.locked=bool(w.locked,`${out.id}.locked`);
    if(out.u+out.width>f.width+1e-9||out.v+out.height>f.height+1e-9)throw new RangeError(`${out.id} 超出立面边界`);
    return out;
  });
  for(let i=0;i<scene.windows.length;i++)for(let j=i+1;j<scene.windows.length;j++){
    const x=scene.windows[i],y=scene.windows[j];
    if(Math.min(x.u+x.width,y.u+y.width)-Math.max(x.u,y.u)>1e-9&&Math.min(x.v+x.height,y.v+y.height)-Math.max(x.v,y.v)>1e-9)throw new RangeError(`窗 ${x.id} 与 ${y.id} 的洞口重叠`);
  }
  if(!Array.isArray(a.obstacles)||a.obstacles.length>MAX_OBSTACLES)throw new RangeError(`外部遮挡体须为数组，最多 ${MAX_OBSTACLES} 个`);
  scene.obstacles=a.obstacles.map((b,i)=>{
    const label=`遮挡体 ${i+1}`,out={...named(b,label)};unique(out.id,label);
    for(const [k,min,max] of [['u',-500,1000],['v',-300,600],['n',.001,1000],['width',.05,500],['height',.05,500],['depth',.05,500]])out[k]=number(b[k],`${out.id}.${k}`,min,max);
    return out;
  });
  const c=object(a.constraints,'筛选约束');
  scene.constraints={maxProjection:number(c.maxProjection,'最大外挑',0,5),minSkyView:number(c.minSkyView,'最低窗外天空可见比例',0,1),catalogue:[]};
  if(!Array.isArray(c.catalogue)||c.catalogue.length<1||c.catalogue.length>32)throw new RangeError('遮阳尺寸目录必须有 1–32 个数值');
  scene.constraints.catalogue=[...new Set(c.catalogue.map((v,i)=>number(v,`遮阳尺寸目录 ${i+1}`,0,5)))].sort((a,b)=>a-b);
  if(!scene.constraints.catalogue.some(v=>v<=c.maxProjection+1e-9))throw new RangeError('遮阳尺寸目录没有满足最大外挑的尺寸');
  const p=object(a.provenance,'来源记录');
  scene.provenance={kind:string(p.kind,'来源类型',80),reference:string(p.reference,'来源说明',500,true),note:string(p.note,'来源备注',2000,true),geometryReviewed:bool(p.geometryReviewed,'尺寸已复核')};
  if(p.inputSha256!==undefined){if(typeof p.inputSha256!=='string'||!/^[a-fA-F0-9]{64}$/.test(p.inputSha256))throw new TypeError('输入文件 SHA-256 必须为 64 位十六进制字符串');scene.provenance.inputSha256=p.inputSha256.toLowerCase();}
  if(p.inputFileName!==undefined)scene.provenance.inputFileName=string(p.inputFileName,'输入文件名',240);
  return scene;
}

/** Identity of the physical calculation and its constraints, independent of UI names/order. */
export function sceneKey(input){
  const s=normalizeScene(input),{name,revision,provenance,...rest}=s;
  rest.facade={...s.facade};delete rest.facade.name;
  const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
  rest.windows=s.windows.map(({name,...w})=>w).sort(byId);
  rest.obstacles=s.obstacles.map(({name,...b})=>b).sort(byId);
  return JSON.stringify(rest);
}

/** World x=east, y=up, z=north; u rightwards viewed from outside, n outwards. */
export function toWorld(scene,u,v,n=0){
  const a=scene.facade.azimuth*Math.PI/180,c=Math.cos(a),s=Math.sin(a),o=scene.facade.origin;
  return {x:o.x-u*c+n*s,y:o.y+v,z:o.z+u*s+n*c};
}

/** Single shared mesh. Opaque faces expose localPoints for the same-scene ray solver. */
export function sceneSurfaces(input){
  const scene=normalizeScene(input),out=[];
  const add=(id,ownerId,kind,points)=>out.push({id,ownerId,kind,points:points.map(([u,v,n])=>toWorld(scene,u,v,n)),localPoints:points.map(([u,v,n])=>({u,v,n})),opaque:kind!=='glazing'});
  const rect=(u0,v0,u1,v1,n=0)=>[[u0,v0,n],[u0,v1,n],[u1,v1,n],[u1,v0,n]];
  // Vertical strips split only where an aperture starts/ends. The wall has actual holes.
  const cuts=[...new Set([0,scene.facade.width,...scene.windows.flatMap(w=>[w.u,w.u+w.width])])].sort((a,b)=>a-b);
  for(let i=0;i<cuts.length-1;i++){
    const lo=cuts[i],hi=cuts[i+1],mid=(lo+hi)/2;
    const openings=scene.windows.filter(w=>mid>w.u&&mid<w.u+w.width).sort((a,b)=>a.v-b.v);
    let bottom=0;
    for(const w of [...openings,{v:scene.facade.height,height:0}]){
      if(w.v-bottom>1e-10)add(`${scene.facade.id}:wall:${lo}:${hi}:${bottom}:${w.v}`,scene.facade.id,'wall',rect(lo,bottom,hi,w.v));
      bottom=Math.max(bottom,w.v+w.height);
    }
  }
  for(const w of scene.windows){
    const u=w.u,v=w.v,r=u+w.width,t=v+w.height;
    add(`${w.id}:glazing`,w.id,'glazing',rect(u,v,r,t));
    if(w.overhang>0)add(`${w.id}:overhang`,w.id,'overhang',[[u,t,0],[r,t,0],[r,t,w.overhang],[u,t,w.overhang]]);
    if(w.leftFin>0)add(`${w.id}:leftFin`,w.id,'leftFin',[[u,v,0],[u,v,w.leftFin],[u,t,w.leftFin],[u,t,0]]);
    if(w.rightFin>0)add(`${w.id}:rightFin`,w.id,'rightFin',[[r,v,0],[r,t,0],[r,t,w.rightFin],[r,v,w.rightFin]]);
  }
  for(const b of scene.obstacles){
    const u=b.u,r=u+b.width,v=b.v,t=v+b.height,n=b.n,f=n+b.depth;
    for(const [side,points] of Object.entries({
      near:rect(u,v,r,t,n).reverse(),far:rect(u,v,r,t,f),
      left:[[u,v,n],[u,t,n],[u,t,f],[u,v,f]],right:[[r,v,n],[r,v,f],[r,t,f],[r,t,n]],
      top:[[u,t,n],[r,t,n],[r,t,f],[u,t,f]],bottom:[[u,v,n],[u,v,f],[r,v,f],[r,v,n]]
    }))add(`${b.id}:${side}`,b.id,'obstacle',points);
  }
  return out;
}

/** Compare shade revisions on current apertures/materials/context/scenario only. */
export function alignBaseline(baseline,current){
  const b=normalizeScene(baseline),scene=normalizeScene(current),map=new Map(b.windows.map(w=>[w.id,w])),missingIds=[];
  for(const w of scene.windows){const before=map.get(w.id);if(before)for(const field of SHADE_FIELDS)w[field]=before[field];else missingIds.push(w.id);}
  return {scene,missingIds};
}
