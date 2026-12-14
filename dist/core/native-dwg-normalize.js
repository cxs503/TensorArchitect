// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Deterministic completion of the supported minimal modelspace DXF.
 * Entity geometry, text, layer and style properties must compare unchanged.
 * The public empty R2007 skeleton supplies valid tables, owners and layouts.
 */
import {NATIVE_DWG_DXF_TEMPLATE,NATIVE_DWG_TEMPLATE_INFO} from './native-dwg-template.js';
import {NATIVE_DWG_LIMITS,nativeDwgDXFSections,nativeDwgGroupedRecords,inspectNativeDwgDXF,compareNativeDwgDXF} from './native-dwg.js';
const utf8=new TextEncoder(),unicode=s=>String(s).replace(/\\U\+([0-9a-f]{4})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)));
const first=(p,c,fallback=null)=>p.find(([code])=>code===c)?.[1]??fallback;
const flat=records=>records.flatMap(r=>[[0,r.type],...r.pairs]);
const copy=value=>JSON.parse(JSON.stringify(value));
const replace=(pairs,code,value)=>{const i=pairs.findIndex(p=>p[0]===code);if(i<0)pairs.push([code,String(value)]);else pairs[i]=[code,String(value)];};
function headers(pairs){const result=new Map();let key;for(const p of pairs){if(p[0]===9){key=p[1];result.set(key,[]);}else if(key)result.get(key).push(p);}return result;}
function tableRecords(pairs){
 const tables=new Map();let table=null;
 for(const record of nativeDwgGroupedRecords(pairs)){
  if(record.type==='TABLE'){if(table)throw new Error('DXF 表未结束');const name=first(record.pairs,2);if(tables.has(name))throw new Error('DXF 表重复');table={type:name,control:record,records:[]};tables.set(name,table);}
  else if(record.type==='ENDTAB'){if(!table)throw new Error('DXF 表边界无效');table=null;}
  else {if(!table||record.type!==table.type)throw new Error('DXF 表记录类型无效');table.records.push(record);}
 }
 if(table)throw new Error('DXF 表未结束');return tables;
}
function validateInputHeader(pairs){
 const allowed=new Set(['$ACADVER','$ACADMAINTVER','$DWGCODEPAGE','$HANDSEED','$INSUNITS','$MEASUREMENT','$LTSCALE','$PSTYLEMODE','$LWDISPLAY','$TILEMODE','$EXTMIN','$EXTMAX','$LUNITS','$LUPREC']);
 for(const [name,value]of headers(pairs)){
  if(!allowed.has(name))throw new Error('当前规范化不支持 HEADER 变量 '+name+'，请使用平台独立图纸');
  if(name==='$EXTMIN'||name==='$EXTMAX'){if(value.length!==3||[10,20,30].some(code=>value.filter(([c])=>c===code).length!==1)||value.some(([,v])=>!Number.isFinite(Number(v))))throw new Error('DXF 范围变量无效');continue;}
  if(value.length!==1)throw new Error('DXF 头变量必须具有唯一值：'+name);
  const [code,raw]=value[0],number=Number(raw),integer=Number.isSafeInteger(number);
  if(name==='$ACADVER'){if(code!==1||!['AC1015','AC1018','AC1021','AC1024','AC1027','AC1032'].includes(raw))throw new Error('DXF 版本不在本版输入范围');continue;}
  if(name==='$DWGCODEPAGE'){if(code!==3||!['ANSI_1252','UTF-8'].includes(raw))throw new Error('当前输入仅支持 ASCII / UTF-8 编码');continue;}
  if(name==='$HANDSEED'){if(code!==5||!/^[0-9A-Fa-f]{1,16}$/.test(raw))throw new Error('DXF HANDSEED 无效');continue;}
  if(name==='$ACADMAINTVER'){if(![70,90].includes(code)||!integer||number<0||number>65535)throw new Error('DXF 维护版本无效');continue;}
  if(name==='$LTSCALE'){if(code!==40||!Number.isFinite(number)||number<=0||number>1000000)throw new Error('DXF 全局线型比例无效');continue;}
  if(name==='$PSTYLEMODE'||name==='$LWDISPLAY'){if(code!==290||!integer||![0,1].includes(number))throw new Error('DXF 显示设置无效');continue;}
  if(code!==70||!integer||name==='$INSUNITS'&&number!==4||name==='$MEASUREMENT'&&![0,1].includes(number))throw new Error('DXF 单位或测量设置无效');
  if(name==='$LUNITS'&&number!==2||name==='$LUPREC'&&(number<0||number>8))throw new Error('只支持十进制坐标及 0 至 8 位小数');
  if(name==='$TILEMODE'&&number!==1)throw new Error('当前规范化要求 TILEMODE=1，打开模型空间');
 }
}
function validateFlat(source){
 for(const r of source.records){
  if(r.extrusion.some((v,i)=>v!==[0,0,1][i])||r.thickness!==0)throw new Error('当前规范化支持 XY 平面二维图纸，暂不支持非默认拉伸或厚度');
  const points=r.type==='LINE'?[r.start,r.end]:r.type==='CIRCLE'?[r.center]:r.type==='TEXT'?[r.insert,...r.alignPoint?[r.alignPoint]:[]]:[];
  if(points.some(p=>p[2]!==0)||r.type==='LWPOLYLINE'&&r.elevation!==0)throw new Error('当前规范化仅支持 Z=0 的二维图纸');
  if(r.type==='TEXT'&&r.halign===3)throw new Error('当前规范化暂不支持 ALIGNED 自适应缩放文字');
  if(r.type==='TEXT'&&(r.width<=0||Math.abs(r.oblique)>=85))throw new Error('文字宽度或倾斜超出受支持范围');
 }
}
function drawingBounds(source){
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 const point=(x,y,pad=0)=>{minX=Math.min(minX,x-pad);minY=Math.min(minY,y-pad);maxX=Math.max(maxX,x+pad);maxY=Math.max(maxY,y+pad);};
 const styles=new Map(source.styles.map(s=>[s.name,s]));
 for(const r of source.records){
  if(r.type==='LINE'){point(r.start[0],r.start[1]);point(r.end[0],r.end[1]);}
  if(r.type==='CIRCLE'){point(r.center[0],r.center[1],r.radius);}
  if(r.type==='LWPOLYLINE'){
   const count=r.points.length;
   for(let i=0;i<count;i++){
    const a=r.points[i],b=r.points[(i+1)%count],pad=Math.max(Math.abs(a[2]),Math.abs(a[3]),Math.abs(r.constantWidth))/2;
    point(a[0],a[1],pad);
    if(r.closed||i<count-1)point(b[0],b[1],pad);
    if((r.closed||i<count-1)&&a[4]!==0){
     const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy),bulge=a[4];
     if(length===0)throw new Error('含弧段的多段线不得有零长度弦');
     const radius=length*(1+bulge*bulge)/(4*Math.abs(bulge)),offset=length*(1-bulge*bulge)/(4*bulge);
     point((a[0]+b[0])/2-dy/length*offset,(a[1]+b[1])/2+dx/length*offset,radius+pad);
    }
   }
  }
  if(r.type==='TEXT'){
   const style=styles.get(r.style),h=r.height,theta=r.rotation*Math.PI/180;
   if(style.width<=0||Math.abs(style.oblique)>=85)throw new Error('文字样式宽度或倾斜超出受支持范围');
   const width=Math.max(1,[...r.text].length)*h*r.width*style.width*1.5+Math.abs(Math.tan((r.oblique+style.oblique)*Math.PI/180))*h*2;
   const anchor=r.alignPoint??r.insert,unshifted=r.halign===0&&r.valign===0&&r.generationFlag===0;
   const loX=unshifted?-h/2:-width-h/2,hiX=width+h/2,loY=-h,hiY=h*2;
   for(const p of [anchor,...r.halign===3||r.halign===5?[r.insert]:[]])for(const x of [loX,hiX])for(const y of [loY,hiY])point(p[0]+x*Math.cos(theta)-y*Math.sin(theta),p[1]+x*Math.sin(theta)+y*Math.cos(theta));
  }
 }
 const epsilon=0.0001,minimum=[minX-epsilon,minY-epsilon,0],maximum=[maxX+epsilon,maxY+epsilon,0];
 if([...minimum,...maximum].some(v=>!Number.isFinite(v)||Math.abs(v)>1e12))throw new Error('规范化视图范围无效或过大');
 return {min:minimum,max:maximum,textBounds:'conservative glyph-count envelope; independent ezdxf view coverage is verified for the acceptance fixtures'};
}
export function normalizeNativeDwgDXF(content){
 const source=inspectNativeDwgDXF(content);validateFlat(source);
 const input=nativeDwgDXFSections(content),prepared=nativeDwgDXFSections(NATIVE_DWG_DXF_TEMPLATE,{readback:true});
 validateInputHeader(input.get('HEADER'));
 const inputTables=tableRecords(input.get('TABLES')??[]),tables=tableRecords(prepared.get('TABLES'));
 let nextHandle=0x1000;const handle=()=>String((nextHandle++).toString(16).toUpperCase());
 const allowed={APPID:new Set([2,70]),LTYPE:new Set([2,70,3,72,73,40,49,74]),LAYER:new Set([2,70,62,6,370,290,420]),STYLE:new Set([2,70,40,41,50,71,42,3,4])};
 const subclasses={APPID:'AcDbRegAppTableRecord',LTYPE:'AcDbLinetypeTableRecord',LAYER:'AcDbLayerTableRecord',STYLE:'AcDbTextStyleTableRecord'};
 for(const [name,table]of inputTables){
  if(Number(first(table.control.pairs,70,table.records.length))!==table.records.length)throw new Error('DXF 表记录数量不符');
  if(name==='BLOCK_RECORD'&&input.get('BLOCKS')?.length)continue; // Empty layout definitions were checked by the inspector.
  if(!Object.hasOwn(allowed,name))throw new Error('当前图纸的符号表未受支持：'+name);
  if(name==='APPID'&&(table.records.length!==1||first(table.records[0].pairs,2)!=='TA_BIM'||Number(first(table.records[0].pairs,70,0))!==0))throw new Error('只支持 TA_BIM 扩展数据注册表');
  const target=tables.get(name),owner=first(target.control.pairs,5),byName=new Map(target.records.map(r=>[unicode(first(r.pairs,2)).toUpperCase(),r]));
  for(const record of table.records){
   const data=record.pairs.filter(([code])=>![5,330,100].includes(code));
   if(data.some(([code])=>!allowed[name].has(code)))throw new Error('当前规范化不支持 '+name+' 表的扩展属性');
   if(name==='LTYPE'){
    const elements=data.filter(([c])=>c===49),shapes=data.filter(([c])=>c===74);
    const length=elements.reduce((sum,[,v])=>sum+Math.abs(Number(v)),0);
    if(Number(first(data,72,65))!==65||shapes.length>elements.length||elements.length!==Number(first(data,73,0))||elements.length>255||shapes.some(([,v])=>Number(v)!==0)||Math.abs(length-Number(first(data,40,0)))>1e-7)throw new Error('只支持连续线型及简单线段和间隔');
   }
   const key=unicode(first(data,2)).toUpperCase(),existing=byName.get(key),recordHandle=existing?first(existing.pairs,5):handle();
   const normalized={type:name,pairs:[[5,recordHandle],[330,owner],[100,'AcDbSymbolTableRecord'],[100,subclasses[name]],...data.map(([code,value])=>[code,[2,3,4,6].includes(code)?unicode(value):value])]};
   // Explicit effective defaults prevent a minimal DXF's omitted lineweight
   // from becoming a zero-width DWG layer during native import.
   const effective=name==='LAYER'?source.layers.find(s=>s.name.toUpperCase()===key):name==='STYLE'?source.styles.find(s=>s.name===key):source.linetypes.find(s=>s.name===key);
   const defaults=name==='APPID'?[]:name==='LAYER'?[[70,effective.flags],[62,effective.color],[6,effective.linetype],[370,effective.lineweight],[290,effective.plot]]:name==='STYLE'?[[70,effective.flags],[40,effective.height],[41,effective.width],[50,effective.oblique],[71,effective.generationFlag],[3,effective.font],[4,effective.bigfont],[42,2.5]]:[[70,effective.flags],[3,effective.description],[72,65],[73,0],[40,0]];
   for(const [code,value]of defaults)if(first(normalized.pairs,code)===null)replace(normalized.pairs,code,value);
   if(existing)target.records[target.records.indexOf(existing)]=normalized;else target.records.push(normalized);
   byName.set(key,normalized);
  }
  replace(target.control.pairs,70,target.records.length);
 }
 const model=tables.get('BLOCK_RECORD').records.find(r=>first(r.pairs,2).toUpperCase()==='*MODEL_SPACE'),modelHandle=first(model.pairs,5),layoutHandle=first(model.pairs,340);
 const baseCodes=new Set([8,6,62,370,48,60,420,440,67,410]);
 const entitySubclasses={LINE:'AcDbLine',CIRCLE:'AcDbCircle',TEXT:'AcDbText',LWPOLYLINE:'AcDbPolyline'};
 const entities=nativeDwgGroupedRecords(input.get('ENTITIES')).map(r=>{
  const data=r.pairs.filter(([code])=>![5,330,100].includes(code)).map(([code,value])=>[code,[1,6,7,8].includes(code)?unicode(value):value]);
  const xdata=data.filter(([code])=>code>=1000);
  const base=data.filter(([code])=>baseCodes.has(code)),specific=data.filter(([code])=>code<1000&&!baseCodes.has(code)&&!(r.type==='TEXT'&&code===73));
  return {type:r.type,pairs:[[5,handle()],[330,modelHandle],[100,'AcDbEntity'],...base,[100,entitySubclasses[r.type]],...specific,...r.type==='TEXT'?[[100,'AcDbText'],[73,first(data,73,0)]]:[],...xdata]};
 });
 const bounds=drawingBounds(source),cx=(bounds.min[0]+bounds.max[0])/2,cy=(bounds.min[1]+bounds.max[1])/2,height=Math.max((bounds.max[0]-bounds.min[0])/1.6,bounds.max[1]-bounds.min[1],1)*1.10;
 const h=headers(prepared.get('HEADER')),originalHeader=headers(input.get('HEADER'));
 const regenerated=new Set(['$ACADVER','$ACADMAINTVER','$DWGCODEPAGE','$HANDSEED','$EXTMIN','$EXTMAX','$FINGERPRINTGUID','$VERSIONGUID']);
 for(const [key,value]of originalHeader)if(!regenerated.has(key))h.set(key,copy(value));
 h.set('$HANDSEED',[[5,handle()]]);h.set('$EXTMIN',[[10,bounds.min[0]],[20,bounds.min[1]],[30,0]]);h.set('$EXTMAX',[[10,bounds.max[0]],[20,bounds.max[1]],[30,0]]);
 prepared.set('HEADER',[...h].flatMap(([key,value])=>[[9,key],...value]));
 const active=tables.get('VPORT').records.find(r=>first(r.pairs,2)==='*Active');
 for(const [code,value]of [[12,cx],[22,cy],[40,height],[41,1.6],[16,0],[26,0],[36,1],[17,0],[27,0],[37,0],[51,0]])replace(active.pairs,code,value);
 prepared.set('TABLES',[...tables.values()].flatMap(t=>flat([t.control,...t.records,{type:'ENDTAB',pairs:[]}])));prepared.set('ENTITIES',flat(entities));
 const objects=nativeDwgGroupedRecords(prepared.get('OBJECTS')),layout=objects.find(r=>r.type==='LAYOUT'&&first(r.pairs,5)===layoutHandle);
 if(!layout)throw new Error('公开 DXF 模板缺少模型布局');
 for(const [code,value]of [[14,bounds.min[0]],[24,bounds.min[1]],[34,0],[15,bounds.max[0]],[25,bounds.max[1]],[35,0]])replace(layout.pairs,code,value);
 prepared.set('OBJECTS',flat(objects));
 const pairs=[...prepared].flatMap(([name,data])=>[[0,'SECTION'],[2,name],...data,[0,'ENDSEC']]);pairs.push([0,'EOF']);
 const bytes=utf8.encode(pairs.flatMap(([code,value])=>[String(code),String(value)]).join('\n')+'\n');
 if(bytes.length>NATIVE_DWG_LIMITS.readbackBytes)throw new Error('规范化 DXF 超过大小限制');
 const comparison=compareNativeDwgDXF(source,inspectNativeDwgDXF(bytes,{readback:true}));
 if(!comparison.passed)throw new Error('规范化改变了图纸语义：'+comparison.checks.filter(c=>!c.passed).map(c=>c.name).join('、'));
 return {bytes,comparison,preparation:{method:'complete-public-R2007-template-v1',template:NATIVE_DWG_TEMPLATE_INFO,targetDXFVersion:'AC1021',handlePolicy:'preserve skeleton references; allocate input table and entity handles from 0x1000',textEncoding:'decoded DXF Unicode to UTF-8',bounds,view:{center:[cx,cy],height,aspectRatio:1.6},engineeringApproved:false}};
}
export function checkNativeDwgPreparedView(content,preparation){
 const sections=nativeDwgDXFSections(content,{readback:true}),h=headers(sections.get('HEADER')),read=(pairs,c)=>Number(first(pairs,c,NaN));
 const bounds=preparation.bounds,cover=(minimum,maximum)=>minimum.length===3&&maximum.length===3&&minimum.every((lo,i)=>Number.isFinite(lo)&&Number.isFinite(maximum[i])&&Math.abs(lo)<1e19&&Math.abs(maximum[i])<1e19&&lo<=bounds.min[i]+1e-5&&maximum[i]>=bounds.max[i]-1e-5);
 const minimum=[10,20,30].map(c=>read(h.get('$EXTMIN')??[],c)),maximum=[10,20,30].map(c=>read(h.get('$EXTMAX')??[],c));
 const objects=nativeDwgGroupedRecords(sections.get('OBJECTS')??[]),layout=objects.find(r=>r.type==='LAYOUT'&&r.pairs.slice(r.pairs.findIndex(([c,v])=>c===100&&v==='AcDbLayout')+1).some(([c,v])=>c===1&&v==='Model'));
 const active=nativeDwgGroupedRecords(sections.get('TABLES')??[]).filter(r=>r.type==='VPORT'&&first(r.pairs,2).toUpperCase()==='*ACTIVE');
 const view=active[0]?.pairs??[],cx=read(view,12),cy=read(view,22),height=read(view,40),aspect=read(view,41);
 return [
  {name:'opensModelSpace',passed:read(h.get('$TILEMODE')??[],70)===1},
  {name:'headerExtentsCoverPreparedBounds',passed:cover(minimum,maximum)},
  {name:'modelLayoutExtentsCoverPreparedBounds',passed:!!layout&&cover([14,24,34].map(c=>read(layout.pairs,c)),[15,25,35].map(c=>read(layout.pairs,c)))},
  {name:'savedActiveViewportCoversPreparedBounds',passed:active.length===1&&Number.isFinite(height)&&Number.isFinite(aspect)&&height>0&&aspect>0&&height<1e19&&aspect<1e6&&cx-height*aspect/2<=bounds.min[0]+1e-5&&cx+height*aspect/2>=bounds.max[0]-1e-5&&cy-height/2<=bounds.min[1]+1e-5&&cy+height/2>=bounds.max[1]-1e-5&&[16,26,36,17,27,37,51].every((c,i)=>read(view,c)===[0,0,1,0,0,0,0][i])}
 ];
}
