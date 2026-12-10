/** Direct point-source photometry only: no reflection, obstruction or code approval. */
const fail=p=>{throw new RangeError(p);};
const number=(v,lo,hi,p)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi?v:fail(p);
const text=(v,p)=>typeof v==='string'&&v.trim()&&v.length<=2000?v.trim():fail(p);
function record(v,keys,p){
  if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(p);
  const own=Reflect.ownKeys(v);
  if(own.length!==keys.length||own.some(k=>typeof k!=='string'||!keys.includes(k)||!Object.getOwnPropertyDescriptor(v,k).enumerable||!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')))fail(p);
  return v;
}
function list(v,lo,hi,p){
  if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length<lo||v.length>hi||Reflect.ownKeys(v).length!==v.length+1)fail(p);
  for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))fail(p);}
  return v;
}
function vector(v,p){return list(v,3,3,p).map(x=>number(x,-1e5,1e5,p));}
function unit(v,p){const a=vector(v,p),n=Math.hypot(...a);if(Math.abs(n-1)>1e-10)fail(p+' must be unit length');return a.map(x=>x/n);}
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
function unique(rows,p){if(new Set(rows.map(x=>x.id)).size!==rows.length)fail(p+' duplicate IDs');return rows;}
function intensity(table,a){
  if(a<table[0].angleDeg||a>table.at(-1).angleDeg)return null;
  const i=table.findIndex(x=>x.angleDeg>=a),b=table[i];
  if(i===0||a===b.angleDeg)return b.candela;
  const c=table[i-1],t=(a-c.angleDeg)/(b.angleDeg-c.angleDeg);
  return (1-t)*c.candela+t*b.candela;
}
export function calculateDirectIlluminance(raw){
  record(raw,['plane','luminaires','limits'],'input');
  const p=record(raw.plane,['normal','points','source'],'plane'),normal=unit(p.normal,'normal');
  const points=unique(list(p.points,1,1000,'points').map(q=>{
    record(q,['id','positionM','areaWeightM2'],'point');
    return {id:text(q.id,'point ID'),positionM:vector(q.positionM,'point position'),areaWeightM2:number(q.areaWeightM2,1e-6,1e8,'area weight')};
  }),'points');
  const source=text(p.source,'plane source'),origin=points[0].positionM;
  for(const q of points)if(Math.abs(dot(q.positionM.map((v,i)=>v-origin[i]),normal))>1e-7)fail('points must be coplanar within 1e-7 m');
  const luminaires=unique(list(raw.luminaires,1,200,'luminaires').map(l=>{
    record(l,['id','positionM','axis','maintenanceFactor','minimumDistanceM','photometry','source'],'luminaire');
    const photometry=list(l.photometry,2,721,'photometry').map((r,i,a)=>{
      record(r,['angleDeg','candela'],'photometry row');
      const angleDeg=number(r.angleDeg,0,180,'angle');
      if(i&&angleDeg<=a[i-1].angleDeg)fail('angles must increase');
      return {angleDeg,candela:number(r.candela,0,1e9,'candela')};
    });
    return {id:text(l.id,'luminaire ID'),positionM:vector(l.positionM,'luminaire position'),axis:unit(l.axis,'optical axis'),maintenanceFactor:number(l.maintenanceFactor,0,1,'maintenance factor'),minimumDistanceM:number(l.minimumDistanceM,1e-4,1e5,'minimum distance'),photometry,source:text(l.source,'luminaire source')};
  }),'luminaires');
  const lim=record(raw.limits,['minimumMeanLux','minimumPointLux','minimumUniformity','source'],'limits');
  const limits={minimumMeanLux:number(lim.minimumMeanLux,0,1e12,'mean limit'),minimumPointLux:number(lim.minimumPointLux,0,1e12,'point limit'),minimumUniformity:number(lim.minimumUniformity,0,1,'uniformity limit'),source:text(lim.source,'limit source')};
  const input={plane:{normal,points,source},luminaires,limits},base={model:'axisymmetric-direct-point-source',input,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const rows=[],unsupported=[];
  for(const q of points){
    const contributions=[];
    for(const l of luminaires){
      const ray=q.positionM.map((v,i)=>v-l.positionM[i]),distanceM=Math.hypot(...ray);
      if(distanceM<l.minimumDistanceM){unsupported.push({pointId:q.id,luminaireId:l.id,reason:'below-minimum-distance'});continue;}
      const direction=ray.map(v=>v/distanceM),incidenceCos=Math.max(0,Math.min(1,-dot(direction,normal)));
      if(incidenceCos===0){contributions.push({luminaireId:l.id,distanceM,incidenceCos,angleDeg:null,candela:null,lux:0});continue;}
      const a=dot(direction,l.axis),cross=[direction[1]*l.axis[2]-direction[2]*l.axis[1],direction[2]*l.axis[0]-direction[0]*l.axis[2],direction[0]*l.axis[1]-direction[1]*l.axis[0]];
      const angleDeg=Math.atan2(Math.hypot(...cross),a)*180/Math.PI,candela=intensity(l.photometry,angleDeg);
      if(candela===null){unsupported.push({pointId:q.id,luminaireId:l.id,reason:'angle-outside-photometry',angleDeg});continue;}
      contributions.push({luminaireId:l.id,distanceM,incidenceCos,angleDeg,candela,lux:l.maintenanceFactor*candela*incidenceCos/distanceM**2});
    }
    rows.push({pointId:q.id,areaWeightM2:q.areaWeightM2,contributions,lux:contributions.length===luminaires.length?contributions.reduce((s,c)=>s+c.lux,0):null});
  }
  if(unsupported.length)return {...base,status:'not-covered',unsupported,rows,meanLux:null,minimumLux:null,uniformity:null,checks:null};
  const weight=rows.reduce((s,q)=>s+q.areaWeightM2,0),minimumLux=Math.min(...rows.map(q=>q.lux)),meanLux=minimumLux+rows.reduce((s,q)=>s+(q.lux-minimumLux)*(q.areaWeightM2/weight),0),uniformity=meanLux===0?null:minimumLux/meanLux;
  const check=(actual,limit)=>({actual,limit,status:actual===null?'undefined':actual>=limit?'pass':'fail',source:limits.source});
  const checks={mean:check(meanLux,limits.minimumMeanLux),minimum:check(minimumLux,limits.minimumPointLux),uniformity:check(uniformity,limits.minimumUniformity)};
  return {...base,status:Object.values(checks).every(c=>c.status==='pass')?'pass-given-inputs':'fail',unsupported,rows,meanLux,minimumLux,uniformity,checks};
}
