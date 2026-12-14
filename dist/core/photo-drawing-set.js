/** Repeatable architectural drawing drafts from the existing stair parameter model.
 * Sheet geometry uses millimetres on A3 paper and explicit, constant scales.
 * A draft is generated even while dimensions are provisional; provenance remains
 * visible. The drawing set does not grant engineering or construction approval.
 */
import {normalizePhotoStairProject, buildPhotoStairModel, photoStairDrawing,
  PHOTO_STAIR_PARAMETER_DEFS} from './photo-reconstruction.js';

import {stairStoneTakeoff} from './interiors/stair-stone-takeoff.js';

export const PHOTO_DRAWING_MAIN_SCALES = Object.freeze([20,25,50,75,100,150,200,250,500]);
export const PHOTO_DRAWING_DETAIL_SCALES = Object.freeze([2,5,10,20,25,50,100,200]);
export const PHOTO_DRAWING_FORMAT = 'tensorarchitect-photo-drawing-set';
const PAPER = Object.freeze({width:420,height:297});
// The lower strip is reserved for a paper-length scale bar and the sheet notes.
const BOX = Object.freeze({x:20,y:39,width:380,height:180});
const VIEWS = [
  {number:'001',view:'notes',title:'图纸目录与参数说明'},
  {number:'101',view:'plan',title:'楼梯投影平面及尺寸'},
  {number:'201',view:'elevation',title:'楼梯侧向投影立面'},
  {number:'301',view:'section',title:'第一跑及平台剖面'},
  {number:'501',view:'step',title:'踏步面层与梯板几何节点'},
  {number:'502',view:'railing',title:'中平台侧栏杆尺寸详图'},
];
const XML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const n = value => Number(value.toFixed(6));
const num = value => String(Number(value.toFixed(3)));
const statusLabel = value => ({assumed:'暂定', 'photo-estimated':'照片估读', measured:'实测记录'})[value];
const isObject = value => value && typeof value==='object' && !Array.isArray(value)
  && [Object.prototype,null].includes(Object.getPrototypeOf(value));
function textValue(value, label, max, fallback) {
  const v=value===undefined?fallback:value;
  if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v)||!v.trim())throw new TypeError(label+'需要有界非空文本');
  return v.trim();
}
function dateValue(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new TypeError('出图日期须为 YYYY-MM-DD');
  const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d));
  if(y<2000||y>2100||date.toISOString().slice(0,10)!==value)throw new RangeError('出图日期无效');
  return value;
}
function scaleValue(value, choices, label) {
  if(value===undefined||value==='auto')return 'auto';
  const parsed=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
  if(typeof parsed!=='number'||!choices.includes(parsed))throw new RangeError(label+'须为 auto 或支持的标准比例分母');
  return parsed;
}

/** Old callers may supply date/scale; persisted output always uses canonical keys. */
export function normalizePhotoDrawingSettings(input={}) {
  if(!isObject(input))throw new TypeError('出图设置必须为普通对象');
  const allowed=['projectNumber','drawingPrefix','revision','issueDate','date','revisionNote','mainScale','scale','detailScale'];
  for(const key of Object.keys(input))if(!allowed.includes(key))throw new TypeError('未知出图设置 '+key);
  if(input.date!==undefined&&input.issueDate!==undefined&&input.date!==input.issueDate)throw new TypeError('出图日期字段冲突');
  if(input.scale!==undefined&&input.mainScale!==undefined&&String(input.scale)!==String(input.mainScale))throw new TypeError('主图比例字段冲突');
  const drawingPrefix=textValue(input.drawingPrefix,'图号前缀',8,'A');
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,7}$/.test(drawingPrefix))throw new TypeError('图号前缀须以英文字母开头，只含字母、数字、横线或下划线');
  return {
    projectNumber:textValue(input.projectNumber,'项目编号',48,'TA-STAIR-01'),
    drawingPrefix,
    revision:textValue(input.revision,'版次',24,'R01'),
    issueDate:dateValue(input.issueDate??input.date??'2026-12-08'),
    revisionNote:textValue(input.revisionNote,'修订说明',160,'首次出图'),
    mainScale:scaleValue(input.mainScale??input.scale,PHOTO_DRAWING_MAIN_SCALES,'主图比例'),
    detailScale:scaleValue(input.detailScale,PHOTO_DRAWING_DETAIL_SCALES,'详图比例'),
  };
}

function drawingData(project, model, view, settings) {
  const p=project,v=Object.fromEntries(Object.entries(p.parameters).map(([k,p])=>[k,p.value])),q=model.metrics;
  const base=['plan','elevation','section'].includes(view)?photoStairDrawing(p,view):null;
  const d={view,lines:base?.lines.map(l=>({...l,a:[...l.a],b:[...l.b]}))??[],polygons:[],texts:[],dimensions:[],references:[],levels:[],notes:[]};
  const line=(a,b,layer='GEOMETRY')=>d.lines.push({a:a.map(n),b:b.map(n),layer});
  const poly=(points,layer='CONCRETE',fill=false)=>{for(let i=0;i<points.length;i++)line(points[i],points[(i+1)%points.length],layer);if(fill)d.polygons.push({points,layer});};
  const rect=(x,y,w,h,layer,fill=false)=>poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],layer,fill);
  const mark=keys=>keys.every(k=>p.parameters[k].status==='measured')?'':'*';
  const label=(at,text,options={})=>d.texts.push({at,text,...options});
  const dim=(id,a,b,value,keys,offsetPaper=8,extra='')=>{
    const horizontal=Math.abs(a[1]-b[1])<1e-7,vertical=Math.abs(a[0]-b[0])<1e-7;
    if(!horizontal&&!vertical)throw new TypeError('本图册仅使用水平或竖向尺寸');
    d.dimensions.push({id,a,b,value:n(value),text:num(value)+mark(keys)+(extra?' '+extra:''),parameterKeys:keys,sourceStatus:mark(keys)?'provisional':'measured-record',offsetPaper,orientation:horizontal?'horizontal':'vertical'});
  };
  const ref=(at,number,sheet,offset=[15,-14])=>d.references.push({at,number,sheetId:settings.drawingPrefix+'-'+sheet,offsetPaper:offset});
  const level=(at,value,labelText,offset=[0,0])=>d.levels.push({at,value,text:(value===0?'±0.000':(value>0?'+':'')+(value/1000).toFixed(3))+' '+labelText,offsetPaper:offset});
  const floorMin=Math.min(-v.landingDepth,q.upperStartY-v.landingDepth);
  if(view==='plan') {
    // Geometry widths are never described as the clear passage width.
    const xs=[0,v.flightWidth,v.flightWidth+v.centralWallThickness,q.overallWidth];
    for(let i=0;i<3;i++)dim('width-chain-'+i,[xs[i],floorMin],[xs[i+1],floorMin],xs[i+1]-xs[i],[i===1?'centralWallThickness':'flightWidth'],-8);
    dim('overall-width',[0,floorMin],[q.overallWidth,floorMin],q.overallWidth,['flightWidth','centralWallThickness'],-18);
    dim('first-flight-run',[q.overallWidth,0],[q.overallWidth,q.run1],q.run1,['riserCount1','treadDepth'],10,(v.riserCount1-1)+'×'+num(v.treadDepth));
    dim('middle-landing-depth',[q.overallWidth,q.run1],[q.overallWidth,q.run1+v.landingDepth],v.landingDepth,['landingDepth'],10);
    dim('lower-reference-depth',[q.overallWidth,-v.landingDepth],[q.overallWidth,0],v.landingDepth,['landingDepth'],10);
    dim('second-flight-run',[0,q.upperStartY],[0,q.run1],q.run2,['riserCount2','treadDepth'],-10,(v.riserCount2-1)+'×'+num(v.treadDepth));
    label([v.flightWidth*.48,q.run1*.5],'第一跑 ↑ '+v.riserCount1+'R',{rotation:-90});
    label([q.overallWidth-v.flightWidth*.48,q.upperStartY+q.run2*.5],'第二跑 ↓ '+v.riserCount2+'R',{rotation:-90});
    level([q.overallWidth*.5,q.run1+v.landingDepth*.6],q.midElevation,'中平台');
    ref([v.flightWidth*.5,v.treadDepth*.5],'1','501',[-19,-14]);
    ref([q.overallWidth,q.run1+v.landingDepth*.5],'2','502',[25,-10]);
    // A-A is a trace through the first flight, the exact scope of sheet 301.
    line([v.flightWidth*.5,-v.landingDepth*.7],[v.flightWidth*.5,q.run1+v.landingDepth*.8],'SECTION_MARK');
    label([v.flightWidth*.5,-v.landingDepth*.7],'A',{offsetPaper:[-4,0]});
    label([v.flightWidth*.5,q.run1+v.landingDepth*.8],'A',{offsetPaper:[-4,0]});
    d.notes=['梯段标注为几何宽度；净宽需结合扶手及墙面完成面另核。','A-A 对应 '+settings.drawingPrefix+'-301；索引 1 / 2 对应 '+settings.drawingPrefix+'-501 / 502。上下层平台为当前模型参考范围。'];
  } else if(view==='elevation'||view==='section') {
    dim('run-chain',[0,0],[q.run1,0],q.run1,['riserCount1','treadDepth'],-9,(v.riserCount1-1)+'×'+num(v.treadDepth));
    dim('landing-chain',[q.run1,0],[q.run1+v.landingDepth,0],v.landingDepth,['landingDepth'],-9);
    dim('overall-run',[0,0],[q.run1+v.landingDepth,0],q.run1+v.landingDepth,['riserCount1','treadDepth','landingDepth'],-19);
    const x=q.run1+v.landingDepth;
    dim('lower-rise',[x,0],[x,q.midElevation],q.midElevation,['totalRise','riserCount1','riserCount2'],10);
    dim('upper-rise',[x,q.midElevation],[x,v.totalRise],v.totalRise-q.midElevation,['totalRise','riserCount1','riserCount2'],10);
    dim('total-rise',[x,0],[x,v.totalRise],v.totalRise,['totalRise'],22);
    level([-v.landingDepth*.65,0],0,'下层基准',[0,-4]);
    level([q.run1+v.landingDepth*.55,q.midElevation],q.midElevation,'中平台',[0,-5]);
    level([q.upperStartY-v.landingDepth*.65,v.totalRise],v.totalRise,'上层基准',[0,-5]);
    label([q.run1*.48,q.midElevation*.28],v.riserCount1+'R × '+num(q.riserHeight)+' / '+(v.riserCount1-1)+'T × '+num(v.treadDepth));
    if(view==='elevation')label([q.run1*.48,q.midElevation+q.riserHeight*v.riserCount2*.55],v.riserCount2+'R × '+num(q.riserHeight)+' / '+(v.riserCount2-1)+'T × '+num(v.treadDepth));
    ref([v.treadDepth*.75,q.riserHeight],'1','501',[-12,-15]);
    if(view==='section') {
      d.polygons.push({points:model.objects.find(o=>o.id==='flight-1').solid.profile.map(p=>[p[1],p[2]]),layer:'CONCRETE'});
      d.polygons.push({points:[[q.run1,q.midElevation-v.landingThickness],[q.run1+v.landingDepth,q.midElevation-v.landingThickness],[q.run1+v.landingDepth,q.midElevation],[q.run1,q.midElevation]],layer:'CONCRETE'});
      d.notes=['A-A 仅表示第一跑及中平台剖面，上层线表示标高基准。','梯板斜底参数为竖向偏置，非板法向厚度；材料、支承与连接做法待核定。'];
    } else d.notes=['实线为第一跑侧向投影，第二跑投影使用虚线；不据此推定遮挡关系。','标高单位 m，尺寸单位 mm；踢面高由总高差和两跑级数共同推导。'];
  } else if(view==='step') {
    const count=Math.min(2,q.treadCount1),t=v.treadDepth,h=q.riserHeight,top=[[0,h-v.stoneThickness]];
    for(let i=1;i<count;i++)top.push([i*t,i*h-v.stoneThickness],[i*t,(i+1)*h-v.stoneThickness]);
    top.push([count*t,count*h-v.stoneThickness],[count*t,count*h-v.waistThickness],[0,-v.waistThickness]);
    poly(top,'CONCRETE',true);
    for(let i=0;i<count;i++)rect(i*t,(i+1)*h-v.stoneThickness,t,v.stoneThickness,'STONE',true);
    dim('tread-depth',[0,h],[t,h],t,['treadDepth'],14);
    dim('riser-height',[count*t,0],[count*t,h],h,['totalRise','riserCount1','riserCount2'],12);
    dim('vertical-soffit-offset',[0,-v.waistThickness],[0,0],v.waistThickness,['waistThickness'],-12);
    label([t*.55,h-v.stoneThickness*.5],'面层 '+num(v.stoneThickness)+mark(['stoneThickness'])+' mm',{offsetPaper:[30,-12],leader:true});
    label([count*t*.55,-v.waistThickness*.55],'斜底竖向偏置 '+num(v.waistThickness)+mark(['waistThickness'])+' mm');
    d.notes=['节点 1：由现有第一跑参数局部放大；梯段截取范围用作几何表达。','踏面面层按参数表达；踢面饰面、粘结层、防滑收口及结构配筋做法待设计核定。'];
  } else if(view==='railing') {
    const length=v.landingDepth,intervals=Math.ceil(length/v.barSpacing),pitch=length/intervals;
    rect(0,v.guardHeight-v.railThickness/2,length,v.railThickness,'RAILING');
    rect(0,30-v.railThickness/2,length,v.railThickness,'RAILING');
    for(let i=0;i<=intervals;i++)rect(i*pitch-v.barThickness/2,30,v.barThickness,v.guardHeight-30,'RAILING');
    rect(0,v.handrailHeight-v.railThickness/2,length,v.railThickness,'HANDRAIL');
    line([-v.barThickness,0],[length+v.barThickness,0],'DATUM');
    dim('railing-length',[0,0],[length,0],length,['landingDepth'],-18);
    dim('actual-axis-pitch',[0,0],[pitch,0],pitch,['landingDepth','barSpacing'],-8,'轴距');
    dim('guard-height',[0,0],[0,v.guardHeight],v.guardHeight,['guardHeight'],-12,'中心高');
    dim('handrail-height',[length,0],[length,v.handrailHeight],v.handrailHeight,['handrailHeight'],12,'中心高');
    label([length*.5,v.guardHeight],'顶扁条 '+num(v.railTopWidth)+' × '+num(v.railThickness)+mark(['railTopWidth','railThickness']),{offsetPaper:[0,-8]});
    label([length*.5,v.guardHeight*.43],'竖杆 '+num(v.barThickness)+' × '+num(v.barDepth)+mark(['barThickness','barDepth']));
    label([length*.5,v.guardHeight*.27],intervals+' 等分；净距 '+num(pitch-v.barThickness)+mark(['landingDepth','barSpacing','barThickness']));
    d.notes=['节点 2：中平台侧栏杆参数段。轴距上限 '+num(v.barSpacing)+' mm；图中为该段均分后的实际轴距。','栏杆与扶手高度按扁条中心计；顶面高另加半厚度。独立扶手为侧向投影。底横杆固定参考偏置为 30 mm；锚固、焊缝和固定件做法待设计。'];
  }
  return d;
}

// These conservative glyph widths also enter the fit calculation. They avoid
// clipping dimensional labels when a user chooses an explicit scale.
function textWidth(value,size) {
  return [...String(value)].reduce((sum,c)=>sum+(/[\u0000-\u00ff]/.test(c)?(/[ilI1 .,:'|]/.test(c)?.38:.65):1.03),0)*size;
}
function primitiveBounds(p) {
  if(p.kind==='line')return {min:[Math.min(p.a[0],p.b[0])-.3,Math.min(p.a[1],p.b[1])-.3],max:[Math.max(p.a[0],p.b[0])+.3,Math.max(p.a[1],p.b[1])+.3]};
  if(p.kind==='polygon')return {min:[0,1].map(i=>Math.min(...p.points.map(a=>a[i]))-.3),max:[0,1].map(i=>Math.max(...p.points.map(a=>a[i]))+.3)};
  if(p.kind==='circle')return {min:[p.at[0]-p.radius-.3,p.at[1]-p.radius-.3],max:[p.at[0]+p.radius+.3,p.at[1]+p.radius+.3]};
  const width=textWidth(p.text,p.size)+1.2,height=p.size*1.45,offset=p.anchor==='start'?0:p.anchor==='end'?-width:-width/2;
  const corners=[[offset,-height],[offset+width,-height],[offset+width,.7],[offset,.7]],angle=(p.rotation??0)*Math.PI/180;
  const points=corners.map(([x,y])=>[p.at[0]+x*Math.cos(angle)-y*Math.sin(angle),p.at[1]+x*Math.sin(angle)+y*Math.cos(angle)]);
  return {min:[0,1].map(i=>Math.min(...points.map(a=>a[i]))),max:[0,1].map(i=>Math.max(...points.map(a=>a[i])))};
}
function combinedBounds(primitives) {
  const b=primitives.map(primitiveBounds);
  return {min:[0,1].map(i=>Math.min(...b.map(x=>x.min[i]))),max:[0,1].map(i=>Math.max(...b.map(x=>x.max[i])))};
}
function paperPrimitives(d,scale) {
  const out=[],point=p=>[p[0]/scale,-p[1]/scale];
  const line=(a,b,layer='ANNOTATION',extra={})=>out.push({kind:'line',a,b,layer,...extra});
  const text=(at,value,size=2.8,extra={})=>out.push({kind:'text',at,text:value,size,anchor:'middle',layer:'ANNOTATION',...extra});
  for(const polygon of d.polygons)out.push({kind:'polygon',points:polygon.points.map(point),layer:polygon.layer});
  for(const [index,l] of d.lines.entries())line(point(l.a),point(l.b),l.layer,{modelLine:index,modelA:l.a,modelB:l.b});
  for(const t of d.texts) {
    const a=point(t.at),b=a.map((x,i)=>x+(t.offsetPaper?.[i]??0));
    if(t.leader)line(a,b,'LEADER');
    text(b,t.text,t.size??2.8,{rotation:t.rotation??0});
  }
  for(const dim of d.dimensions) {
    const a=point(dim.a),b=point(dim.b),hor=dim.orientation==='horizontal',offset=dim.offsetPaper;
    const A=hor?[a[0],a[1]-offset]:[a[0]+offset,a[1]],B=hor?[b[0],b[1]-offset]:[b[0]+offset,b[1]];
    line(a,A,'DIMENSION_EXTENSION');line(b,B,'DIMENSION_EXTENSION');line(A,B,'DIMENSIONS',{dimensionId:dim.id,dimensionValue:dim.value});
    for(const end of [A,B])line([end[0]-.9,end[1]+.9],[end[0]+.9,end[1]-.9],'DIMENSION_TICK');
    const middle=[(A[0]+B[0])/2,(A[1]+B[1])/2];
    text(hor?[middle[0],middle[1]-1.5]:[middle[0]-1.5,middle[1]],dim.text,2.7,{rotation:hor?0:-90,dimensionId:dim.id});
  }
  for(const r of d.references) {
    const a=point(r.at),b=a.map((x,i)=>x+r.offsetPaper[i]),radius=5.4;
    line(a,b,'INDEX');out.push({kind:'circle',at:b,radius,layer:'INDEX'});
    line([b[0]-radius,b[1]],[b[0]+radius,b[1]],'INDEX');
    text([b[0],b[1]-1.2],r.number,2.7,{layer:'INDEX'});text([b[0],b[1]+3.3],r.sheetId,1.8,{layer:'INDEX'});
  }
  for(const l of d.levels) {
    const a=point(l.at).map((x,i)=>x+(l.offsetPaper?.[i]??0));
    line(a,[a[0]-2,a[1]-2],'LEVEL');line(a,[a[0]+2,a[1]-2],'LEVEL');line([a[0]-2,a[1]-2],[a[0]+2,a[1]-2],'LEVEL');
    line([a[0]-3,a[1]-2],[a[0]+textWidth(l.text,2.6)+1,a[1]-2],'LEVEL');
    text([a[0],a[1]-3.3],l.text,2.6,{anchor:'start',layer:'LEVEL'});
  }
  return out;
}
function fitDrawing(d,selected,choices,title) {
  for(const scale of selected==='auto'?choices:[selected]) {
    const primitives=paperPrimitives(d,scale),b=combinedBounds(primitives),width=b.max[0]-b.min[0],height=b.max[1]-b.min[1];
    if(width<=BOX.width&&height<=BOX.height) {
      const translate=[BOX.x+(BOX.width-width)/2-b.min[0],BOX.y+(BOX.height-height)/2-b.min[1]];
      return {scale,primitives,layout:{translate:translate.map(n),geometryScale:1/scale,diagramBounds:{min:b.min.map((x,i)=>n(x+translate[i])),max:b.max.map((x,i)=>n(x+translate[i]))},availableBox:{...BOX}}};
    }
  }
  throw new RangeError(title+'在指定比例下超出 A3 可绘图范围；请选择更小比例（更大分母）或自动比例。');
}
const stroke = layer => ({CONCRETE:.45,STONE:.25,RAILING:.25,HANDRAIL:.35,SECOND_FLIGHT:.18,DIMENSIONS:.18,DIMENSION_TICK:.3,DIMENSION_EXTENSION:.13,SECTION_MARK:.25,INDEX:.25,LEVEL:.18})[layer]??.2;
function renderPrimitive(p) {
  const style=`stroke="#172c2b" stroke-width="${stroke(p.layer)}"`;
  if(p.kind==='line')return `<line x1="${n(p.a[0])}" y1="${n(p.a[1])}" x2="${n(p.b[0])}" y2="${n(p.b[1])}" ${style}${['SECOND_FLIGHT','SECTION_MARK'].includes(p.layer)?' stroke-dasharray="2 1"':''}${p.modelLine!==undefined?` data-model-line="${p.modelLine}"`:''}${p.dimensionId?` data-dimension="${XML(p.dimensionId)}" data-value-mm="${p.dimensionValue??''}"`:''}${p.scaleBar?` data-scale-bar="${p.scaleBar}"`:''}/>`;
  if(p.kind==='polygon')return `<polygon points="${p.points.map(a=>a.map(n).join(',')).join(' ')}" fill="${p.layer==='CONCRETE'?'url(#concrete-hatch)':'#e6e9e5'}" stroke="none"/>`;
  if(p.kind==='circle')return `<circle cx="${n(p.at[0])}" cy="${n(p.at[1])}" r="${p.radius}" fill="white" ${style}/>`;
  return `<text x="${n(p.at[0])}" y="${n(p.at[1])}" font-size="${p.size}" text-anchor="${p.anchor}" fill="#172c2b"${p.rotation?` transform="rotate(${p.rotation} ${n(p.at[0])} ${n(p.at[1])})"`:''}${p.dimensionId?` data-dimension-label="${XML(p.dimensionId)}"`:''}>${XML(p.text)}</text>`;
}
function wrapText(value,width,size,maxLines=20) {
  const result=[];let line='';
  for(const ch of String(value)) {
    if(textWidth(line+ch,size)>width&&line){result.push(line);line='';if(result.length>=maxLines){result[result.length-1]=result.at(-1).slice(0,-1)+'…';return result;}}
    line+=ch;
  }
  if(line)result.push(line);
  return result;
}
function pageText(x,y,value,size=3,extra='') {return `<text x="${x}" y="${y}" font-size="${size}" fill="#172c2b" ${extra}>${XML(value)}</text>`;}
function pageLines(x,y,value,width,size=3,leading=4.4,maxLines=4) {return wrapText(value,width,size,maxLines).map((t,i)=>pageText(x,n(y+i*leading),t,size)).join('');}
function scaleBar(scale) {
  const x=344,y=227,length=50,primitives=[
    {kind:'text',at:[x,223.8],text:'图示比例尺 / mm',size:2.2,anchor:'start',layer:'SCALE'},
    {kind:'line',a:[x,y],b:[x+length,y],layer:'SCALE',scaleBar:'50mm'},
  ];
  for(const distance of [0,12.5,25,37.5,50])primitives.push({kind:'line',a:[x+distance,y-1.2],b:[x+distance,y+1.2],layer:'SCALE'});
  for(const distance of [0,25,50])primitives.push({kind:'text',at:[x+distance,232.2],text:num(distance*scale),size:2.4,anchor:'middle',layer:'SCALE'});
  return {paperLengthMm:length,modelLengthMm:length*scale,primitives};
}
function frame(p,s,sheet,index,total) {
  const count=p.review.counts;
  return `<rect x="10" y="10" width="400" height="277" fill="white" stroke="#172c2b" stroke-width=".5"/>
${pageText(16,20,sheet.title,4.5)}${pageText(404,20,'建筑施工图初稿 · 尺寸可调',3.3,'text-anchor="end"')}
${pageText(16,28,s.projectNumber+' / '+sheet.id+' / '+s.revision,2.8)}${pageText(404,28,'同源模型 '+p.review.geometryFingerprint,2.3,'text-anchor="end"')}
<line x1="10" y1="32" x2="410" y2="32" stroke="#172c2b" stroke-width=".25"/>
${pageText(16,243,'尺寸单位 mm；标高单位 m。带 * 为暂定或照片估读；实测记录 '+count.measured+' / '+count.total+' 项。',2.6)}
${pageText(16,248,'尺寸与做法待核定 · 初稿未签发；固定比例按 A3 原尺寸 100% 打印，关闭适应页面及页眉页脚。',2.6)}
${pageText(16,253,sheet.notes?.[0]??'全部图纸使用同一参数快照，可修改尺寸后重新生成。',2.4)}
${pageText(404,253,(index+1)+' / '+total,2.6,'text-anchor="end"')}
<path d="M10 258H410 M190 258V287 M270 258V287 M340 258V287 M10 273H410" fill="none" stroke="#172c2b" stroke-width=".25"/>
${pageLines(15,263,'项目：'+p.name,168,3.1,4.5,2)}${pageText(15,282,'图名：'+sheet.title,3)}
${pageLines(195,263,'项目编号：'+s.projectNumber,68,2.8,4.2,2)}${pageText(195,282,'图号：'+sheet.id,3)}
${pageText(275,264,'出图日期：',2.6)}${pageText(275,269,s.issueDate,3)}${pageText(275,282,'版次：'+s.revision,3)}
${pageText(345,264,'比例：'+sheet.scaleLabel,3)}${pageText(345,282,'状态：初稿 · 待核定',3)}`;
}
function quantityLines(takeoff) {
  const summaries = takeoff.groups.map(group => group.label+' '+num(group.areaM2)+' m²');
  const statuses = new Set(takeoff.groups.flatMap(group => Object.values(group.basis).map(p => p.status)));
  const basis = statuses.has('assumed') ? '计量尺寸含暂定值。' : statuses.has('photo-estimated') ? '计量尺寸含照片估读。' : '计量尺寸均有实测记录。';
  return [
    '石材水平面层 · 模型计量    '+summaries.join('    ')+'    合计 '+num(takeoff.totalAreaM2)+' m²',
    basis+'计量范围为两跑踏面及中间平台。上下层平台、踢面、收边、切割损耗及价格另计。',
  ];
}
function cover(p,settings,sheets,takeoff) {
  const out=[],cols=[20,121,155,189,263],y=87,row=7;
  out.push(pageText(20,47,'参数一改，模型、标注与整套图纸同步更新',4.2));
  out.push(pageLines(20,56,'本版修订：'+settings.revisionNote,241,3.1,4.6,3));
  out.push(pageText(20,77,'参数与尺寸来源',3.6));
  out.push('<rect x="20" y="81" width="243" height="7" fill="#e5eeea"/>');
  for(const [i,label] of ['参数','当前值','状态','来源索引'].entries())out.push(pageText(cols[i]+2,86,label,2.8));
  let i=0;
  for(const [key,def] of Object.entries(PHOTO_STAIR_PARAMETER_DEFS)) {
    const param=p.parameters[key],yy=y+(i+1)*row;
    if(i%2===0)out.push(`<rect x="20" y="${yy-5}" width="243" height="7" fill="#f6f8f5"/>`);
    out.push(pageText(22,yy,def.label,2.9),pageText(123,yy,num(param.value)+' '+(def.unit==='count'?'级':'mm'),2.9),pageText(157,yy,statusLabel(param.status),2.8));
    const source=param.evidenceIds.length?param.evidenceIds.join('、'):'建模暂定';
    out.push(pageLines(191,yy,source,68,2.6,3.1,1));
    i++;
  }
  out.push(`<rect x="20" y="81" width="243" height="${7+18*row+1}" fill="none" stroke="#9caeaa" stroke-width=".18"/>`);
  for(const x of cols.slice(1,-1))out.push(`<line x1="${x}" y1="81" x2="${x}" y2="${81+7+18*row+1}" stroke="#c4d0ca" stroke-width=".15"/>`);
  out.push(pageText(280,47,'图纸目录',3.7));
  for(const [j,sheet] of sheets.entries()) {
    const yy=58+j*12;
    out.push(pageText(280,yy,sheet.id,3),pageText(401,yy,sheet.scaleLabel,2.8,'text-anchor="end"'),pageText(280,yy+4.6,sheet.title,2.7));
    out.push(`<line x1="280" y1="${yy+7}" x2="401" y2="${yy+7}" stroke="#c4d0ca" stroke-width=".15"/>`);
  }
  let ny=141;
  for(const note of [
    '1. 本套图采用双跑折返楼梯参数模型。总高差与两跑踢面数共同决定踏高。',
    '2. 梯段几何宽不等于净宽。栏杆轴距上限会按实际段长均分，详图标注实际轴距。',
    '3. 暂定值可以直接出图；录入实测值后应生成新版本，并核对全部图纸。',
    '4. 踏步节点仅表达已建模几何和面层。结构配筋、锚固、焊缝、收口做法等待项目设计核定。',
  ]) {
    const lines=wrapText(note,121,2.85,5);out.push(...lines.map((line,i)=>pageText(280,n(ny+i*4.8),line,2.85)));ny+=lines.length*4.8+4;
  }
  const [quantity, scope] = quantityLines(takeoff);
  out.push(pageText(20,219,quantity,2.8), pageText(20,225,scope,2.6));
  out.push(pageText(20,232,'参数快照：'+p.review.geometryFingerprint+'；共 '+p.review.counts.total+' 项。完整来源与可编辑参数随项目 JSON 保存。',2.7));
  return out.join('');
}
function svgPage(p,s,sheet,index,sheets,takeoff) {
  const defs='<defs><pattern id="concrete-hatch" patternUnits="userSpaceOnUse" width="2.2" height="2.2"><rect width="2.2" height="2.2" fill="#f2f3ef"/><path d="M-1 1L1 -1M0 2.2L2.2 0M1.2 3.2L3.2 1.2" stroke="#a2aaa5" stroke-width=".12"/></pattern></defs>';
  const content=sheet.view==='notes'?cover(p,s,sheets,takeoff):`<g transform="translate(${sheet.layout.translate.map(n).join(' ')})" data-scale-denominator="${sheet.scale}" data-model-fingerprint="${XML(p.review.geometryFingerprint)}">${sheet.primitives.map(renderPrimitive).join('')}</g>`;
  const secondNote=sheet.notes?.[1]?pageLines(20,237,sheet.notes[1],379,2.3,3.2,1):'';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297" role="img" aria-label="${XML(sheet.id+' '+sheet.title)}" data-drawing-revision="${XML(s.revision)}" data-scale-denominator="${sheet.scale??''}"><title>${XML(p.name+' / '+sheet.id+' / '+sheet.title+' / '+s.revision)}</title>${defs}<g font-family="Noto Sans CJK SC,Microsoft YaHei,Arial,sans-serif">${frame(p,s,sheet,index,sheets.length)}${content}${sheet.scaleBar?.primitives.map(renderPrimitive).join('')??''}${secondNote}</g></svg>`;
}
function fingerprint(value) {let hash=2166136261;for(const ch of JSON.stringify(value)){hash^=ch.codePointAt(0);hash=Math.imul(hash,16777619);}return 'drawing-set-v1-'+(hash>>>0).toString(16).padStart(8,'0');}

/** Six deterministic A3 sheets. No timestamps, service requests, or history writes. */
export function buildPhotoDrawingSet(input,rawSettings={}) {
  const project=normalizePhotoStairProject(input),settings=normalizePhotoDrawingSettings(rawSettings),model=buildPhotoStairModel(project);
  const sheets=VIEWS.map(def=>{
    const sheet={id:settings.drawingPrefix+'-'+def.number,title:def.title,view:def.view,scale:null,scaleLabel:'无比例',paperSizeMm:[420,297],notes:[]};
    if(def.view!=='notes') {
      const drawing=drawingData(project,model,def.view,settings),detail=['step','railing'].includes(def.view);
      const fitted=fitDrawing(drawing,detail?settings.detailScale:settings.mainScale,detail?PHOTO_DRAWING_DETAIL_SCALES:PHOTO_DRAWING_MAIN_SCALES,def.title);
      Object.assign(sheet,fitted,{scaleLabel:'1:'+fitted.scale,drawing,notes:drawing.notes,scaleBar:scaleBar(fitted.scale)});
    }
    return sheet;
  });
  const drawingFingerprint = fingerprint({project,settings});
  const stoneTakeoff = stairStoneTakeoff(project,model,settings,drawingFingerprint);
  for(let i=0;i<sheets.length;i++)sheets[i].svg=svgPage(project,settings,sheets[i],i,sheets,stoneTakeoff);
  return {format:PHOTO_DRAWING_FORMAT,version:1,status:'construction-draft',units:'mm',paperSizeMm:[PAPER.width,PAPER.height],settings,
    projectId:project.id,projectName:project.name,modelFingerprint:project.review.geometryFingerprint,
    drawingFingerprint,stoneTakeoff,parameterSnapshot:JSON.stringify(project.parameters),
    parameters:structuredClone(project.parameters),metrics:structuredClone(model.metrics),review:structuredClone(project.review),sheets,
    constructionReady:false,engineeringApproved:false};
}

const dxfText=value=>String(value).replace(/[^\x20-\x7e]/g,c=>'\\U+'+c.charCodeAt(0).toString(16).padStart(4,'0')).replace(/[\r\n]/g,' ');
/** All frames and drawings are in model space. Each paper frame is expanded by
 * its declared scale, so every model LINE remains its original length in mm.
 * Dimensions are exploded editable CAD entities, regenerated by this platform.
 */
export function exportPhotoDrawingDXF(input,rawSettings={}) {
  const set=buildPhotoDrawingSet(input,rawSettings),project=normalizePhotoStairProject(input),settings=set.settings;
  const layers=['0','SHEET','NOTES','DIMENSIONS','DIMENSION_EXTENSION','DIMENSION_TICK','INDEX','LEVEL','LEADER','ANNOTATION','GEOMETRY','CONCRETE','STONE','RAILING','HANDRAIL','SECOND_FLIGHT','DATUM','SECTION_MARK','TREAD','WALL','ENVIRONMENT','SCALE'];
  const out=['0','SECTION','2','HEADER','9','$ACADVER','1','AC1015','9','$INSUNITS','70','4','9','$MEASUREMENT','70','1','0','ENDSEC','0','SECTION','2','TABLES','0','TABLE','2','LTYPE','5','10','70','2',
    '0','LTYPE','2','CONTINUOUS','70','0','3','Solid line','72','65','73','0','40','0',
    '0','LTYPE','2','DASHED','70','0','3','Dashed','72','65','73','2','40','12','49','8','74','0','49','-4','74','0',
    '0','ENDTAB','0','TABLE','2','LAYER','5','11','70',String(layers.length)];
  for(const layer of layers)out.push('0','LAYER','2',layer,'70','0','62','7','6',['SECOND_FLIGHT','SECTION_MARK'].includes(layer)?'DASHED':'CONTINUOUS');
  out.push('0','ENDTAB','0','ENDSEC','0','SECTION','2','ENTITIES');
  const pair=(k,v)=>out.push(String(k),String(v));
  const line=(a,b,layer)=>{pair(0,'LINE');pair(8,layer);pair(10,n(a[0]));pair(20,n(a[1]));pair(30,0);pair(11,n(b[0]));pair(21,n(b[1]));pair(31,0);};
  const text=(at,value,height=100,rotation=0,layer='NOTES',anchor='start')=>{
    pair(0,'TEXT');pair(8,layer);pair(10,n(at[0]));pair(20,n(at[1]));pair(30,0);pair(40,n(height));pair(1,dxfText(value));pair(50,rotation);
    if(anchor!=='start'){pair(72,anchor==='middle'?1:2);pair(11,n(at[0]));pair(21,n(at[1]));pair(31,0);}
  };
  let cursor=0;
  for(const sheet of set.sheets) {
    const scale=sheet.scale??50,origin=[cursor,0],atPaper=([x,y])=>[origin[0]+x*scale,origin[1]-y*scale];
    const box=[[10,10],[410,10],[410,287],[10,287]];for(let i=0;i<4;i++)line(atPaper(box[i]),atPaper(box[(i+1)%4]),'SHEET');
    for(const y of [32,258,273])line(atPaper([10,y]),atPaper([410,y]),'SHEET');
    for(const x of [190,270,340])line(atPaper([x,258]),atPaper([x,287]),'SHEET');
    text(atPaper([16,20]),sheet.title,4.5*scale);
    text(atPaper([16,28]),settings.projectNumber+' / '+sheet.id+' / '+settings.revision,2.8*scale);
    text(atPaper([404,20]),'ARCHITECTURAL CONSTRUCTION DRAFT - DIMENSIONS ADJUSTABLE',2.1*scale,0,'NOTES','end');
    text(atPaper([16,243]),'Dimensions mm; levels m; * = provisional / photo estimate. '+set.modelFingerprint,2.6*scale);
    text(atPaper([16,248]),'DRAFT - DIMENSIONS AND DETAILS TO BE VERIFIED. No engineering approval.',2.6*scale);
    text(atPaper([15,267]),project.name,3.1*scale);
    text(atPaper([15,282]),sheet.title,3*scale);
    text(atPaper([195,267]),settings.projectNumber,2.8*scale);
    text(atPaper([195,282]),sheet.id,3*scale);
    text(atPaper([275,267]),settings.issueDate,3*scale);
    text(atPaper([275,282]),settings.revision,3*scale);
    text(atPaper([345,267]),'Scale '+sheet.scaleLabel,3*scale);
    text(atPaper([345,282]),'DRAFT / NOT ISSUED',2.5*scale);
    if(sheet.view==='notes') {
      text(atPaper([20,48]),'Parameter schedule / '+settings.revisionNote,3.5*scale);
      let yy=63;
      for(const [key,param] of Object.entries(set.parameters)) {
        text(atPaper([20,yy]),PHOTO_STAIR_PARAMETER_DEFS[key].label,3*scale);
        text(atPaper([135,yy]),num(param.value)+' '+PHOTO_STAIR_PARAMETER_DEFS[key].unit,3*scale);
        text(atPaper([205,yy]),statusLabel(param.status),3*scale);
        text(atPaper([275,yy]),param.evidenceIds.join(', ')||'PROVISIONAL',2.5*scale);
        yy+=8;
      }
      const [quantity, scope] = quantityLines(set.stoneTakeoff);
      text(atPaper([20,218]),quantity,2.8*scale,0,'NOTES');
      text(atPaper([20,226]),scope,2.6*scale,0,'NOTES');
    } else {
      const translate=sheet.layout.translate,at=p=>atPaper(p.map((x,i)=>x+translate[i]));
      for(const primitive of sheet.primitives) {
        if(primitive.kind==='line')line(at(primitive.a),at(primitive.b),primitive.layer);
        else if(primitive.kind==='circle'){const p=at(primitive.at);pair(0,'CIRCLE');pair(8,primitive.layer);pair(10,n(p[0]));pair(20,n(p[1]));pair(30,0);pair(40,n(primitive.radius*scale));}
        else if(primitive.kind==='text')text(at(primitive.at),primitive.text,primitive.size*scale,-(primitive.rotation??0),primitive.layer,primitive.anchor);
        // Cut polygons already have their perimeter LINEs. Hatching is left to
        // CAD presentation rather than substituting a faceted solid fill.
      }
      for(const [i,note] of sheet.notes.entries())text(atPaper([20,235+i*4]),note,2.3*scale);
      for(const primitive of sheet.scaleBar.primitives) {
        if(primitive.kind==='line')line(atPaper(primitive.a),atPaper(primitive.b),'SCALE');
        else text(atPaper(primitive.at),primitive.text,primitive.size*scale,0,'SCALE',primitive.anchor);
      }
    }
    cursor+=420*scale+1500;
  }
  pair(0,'ENDSEC');pair(0,'EOF');return out.join('\n')+'\n';
}
