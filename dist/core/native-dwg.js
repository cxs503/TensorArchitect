// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Bounded, independent ASCII DXF inspection for native DWG conversion.
 * This module does not contain or call the GPL engine. File bytes cross the
 * independent Web Worker boundary; the engine and bridge have their own source.
 */
export const NATIVE_DWG_LIMITS=Object.freeze({fileBytes:2*1024*1024,batchBytes:16*1024*1024,batchFiles:100,entities:20000,readbackBytes:8*1024*1024,timeoutMs:60000});
const encoder=new TextEncoder();
const TYPES=new Set(['LINE','CIRCLE','TEXT','LWPOLYLINE']);
const numberCode=c=>(c>=10&&c<=59)||(c>=110&&c<=149)||(c>=210&&c<=239)||(c>=460&&c<=469)||(c>=1010&&c<=1059);
const integerCode=c=>(c>=60&&c<=99)||(c>=160&&c<=179)||(c>=270&&c<=299)||(c>=370&&c<=389)||(c>=400&&c<=409)||(c>=420&&c<=429)||(c>=440&&c<=459)||(c>=1060&&c<=1071);
const unicode=value=>value.replace(/\\U\+([0-9a-f]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
const rounded=value=>{const n=Number(value);if(!Number.isFinite(n)||Math.abs(n)>1e12)throw new Error('DXF 数值无效或超出转换范围');return Math.round(n*1e7)/1e7;};
const stable=value=>JSON.stringify(value);
const fail=message=>{throw new Error(message);};
export async function nativeDwgSHA256(bytes){const b=typeof bytes==='string'?encoder.encode(bytes):bytes;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function nativeDwgName(name){
 if(typeof name!=='string'||name.length<5||name.length>180||!name.toLowerCase().endsWith('.dxf')||/[\\/\u0000-\u001f\u007f:*?"<>|]/.test(name)||name.trim()!==name)fail('请选择有效的 .dxf 文件名');
 const base=name.slice(0,-4);if(!base||/[. ]$/.test(base)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base))fail('DXF 文件名无法安全用于成果包');return base;
}
function pairs(content,readback){
 const bytes=typeof content==='string'?encoder.encode(content):content;
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>(readback?NATIVE_DWG_LIMITS.readbackBytes:NATIVE_DWG_LIMITS.fileBytes))fail('DXF 文件为空或超过大小限制');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(text.includes('\0')||text.startsWith('AutoCAD Binary DXF'))fail('目前只支持 UTF-8 / ASCII 文本 DXF');
 const lines=text.replace(/\r\n?/g,'\n').split('\n');while(lines.at(-1)==='')lines.pop();
 if(lines.length%2)fail('DXF 组码与值不成对');
 const result=[];
 for(let i=0;i<lines.length;i+=2){
  if(!/^\s*\d{1,4}\s*$/.test(lines[i]))fail('DXF 组码无效');
  const code=Number(lines[i]),value=lines[i+1];if(code>1071)fail('DXF 组码超限');
  if(numberCode(code)||integerCode(code)){if(!value.trim()||!Number.isFinite(Number(value))||integerCode(code)&&!Number.isSafeInteger(Number(value)))fail('DXF 含非有限值或无效整数');}
  if(code!==999)result.push([code,value]);
 }return result;
}
function sections(p){
 const result=new Map();let i=0;
 while(i<p.length){
  if(p[i][0]!==0)fail('DXF 顶层段无效');
  if(p[i][1].trim()==='EOF'){if(i!==p.length-1)fail('DXF EOF 后存在额外内容');return result;}
  if(p[i][1].trim()!=='SECTION'||p[i+1]?.[0]!==2)fail('DXF 缺少 SECTION 名称');
  const name=p[i+1][1].trim();if(result.has(name))fail('DXF 段重复：'+name);
  const start=i+=2;while(i<p.length&&!(p[i][0]===0&&p[i][1].trim()==='ENDSEC'))i++;
  if(i===p.length)fail('DXF 段未结束');result.set(name,p.slice(start,i));i++;
 }fail('DXF 缺少 EOF');
}
export function nativeDwgGroupedRecords(p){
 const records=[];let item=null;
 for(const pair of p){if(pair[0]===0){item={type:pair[1].trim(),pairs:[]};records.push(item);}else if(item)item.pairs.push(pair);else fail('DXF 记录缺少类型');}
 return records;
}
function one(p,code,fallback){const values=p.filter(x=>x[0]===code);if(values.length>1)fail('DXF 单值属性重复：'+code);return values.length?values[0][1]:fallback;}
const val=(p,c,d=0)=>rounded(one(p,c,d));
const vector=(p,c,defaults=[0,0,0])=>[val(p,c,defaults[0]),val(p,c+10,defaults[1]),val(p,c+20,defaults[2])];
// BIM exports declare the two empty layout blocks and keep all geometry in ENTITIES.
function modelSpaceOwner(sections) {
 const table=nativeDwgGroupedRecords(sections.get('TABLES')??[]);
 const spaces=table.filter(r=>r.type==='BLOCK_RECORD');
 const controls=table.filter(r=>r.type==='TABLE'&&one(r.pairs,2,'')==='BLOCK_RECORD');
 if(controls.length!==1||controls[0].pairs.some(([c])=>![2,5,70,100,330].includes(c))||val(controls[0].pairs,70)!==2)fail('布局块记录目录无效');
 const tableOwner=one(controls[0].pairs,5,'');
 const blocks=nativeDwgGroupedRecords(sections.get('BLOCKS'));
 if(spaces.length!==2||blocks.length!==4)fail('只支持模型空间与图纸空间的空块定义');
 const names=new Set(['*MODEL_SPACE','*PAPER_SPACE']),handles=new Set();
 let modelOwner;
 for(let i=0;i<blocks.length;i+=2){
  const begin=blocks[i],end=blocks[i+1];
  const name=one(begin.pairs,2,'').toUpperCase();
  const record=spaces.find(r=>one(r.pairs,2,'').toUpperCase()===name);
  const owner=one(record?.pairs??[],5,'');
  if(!names.delete(name)||!record||!owner||begin.type!=='BLOCK'||end.type!=='ENDBLK')fail('布局块的名称或边界无效');
  if(!tableOwner||one(record.pairs,330,'')!==tableOwner||record.pairs.some(([c])=>![2,5,70,100,330].includes(c))||val(record.pairs,70)!==0)fail('布局块记录含未支持的属性');
  if(begin.pairs.some(([c])=>![1,2,3,5,8,10,20,30,70,100,330].includes(c))||end.pairs.some(([c])=>![5,8,100,330].includes(c)))fail('布局块含未支持的属性');
  if(one(begin.pairs,3,'').toUpperCase()!==name||one(begin.pairs,1,'')!==''||val(begin.pairs,70)!==0||vector(begin.pairs,10).some(n=>n!==0))fail('布局块含外部引用或非默认原点');
  if(![begin,end].every(r=>one(r.pairs,330,'')===owner&&one(r.pairs,8,'0')==='0'))fail('布局块所属空间不一致');
  for(const handle of [owner,one(begin.pairs,5,''),one(end.pairs,5,'')]){
   if(!/^[0-9A-F]+$/i.test(handle)||handles.has(handle.toUpperCase()))fail('布局块句柄无效或重复');
   handles.add(handle.toUpperCase());
  }
  if(name==='*MODEL_SPACE')modelOwner=owner;
 }
 return modelOwner;
}
function bimProperties(p,readback) {
 const i=p.findIndex(([code])=>code>=1000);
 if(i<0)return null;
 if(readback&&p[i][1]!=='TA_BIM'&&!p.some(([c,v])=>c===1001&&v==='TA_BIM'))return null;
 const tail=p.slice(i);
 if(tail[0][0]!==1001||tail[0][1]!=='TA_BIM'||tail.length<2||tail.slice(1).some(([c,v])=>c!==1000||!v.length||v.length>255))fail('只支持 TA_BIM 的字符串扩展数据');
 return tail.slice(1).map(([,v])=>unicode(v));
}
function entity(item,{readback=false,modelOwner}={}){
 const p=item.pairs,t=item.type;if(!TYPES.has(t))fail('尚不支持图元 '+t);
 const properties=bimProperties(p,readback);
 if(modelOwner&&one(p,330,'')!==modelOwner)fail('图元未归属已声明的模型空间');
 const common=[...(properties?[1000,1001]:[]),5,8,6,62,370,48,60,420,440,210,220,230,39,67,410,100,330];
 const specific={LINE:[10,20,30,11,21,31],CIRCLE:[10,20,30,40],TEXT:[10,20,30,11,21,31,1,40,50,41,51,7,72,73,71],LWPOLYLINE:[90,70,43,38,10,20,40,41,42]};
 if(!readback){const allowed=new Set([...common,...specific[t]]);for(const [code]of p)if(!allowed.has(code))fail('本版不支持图元属性组码 '+code);}
 if(val(p,67,0)!==0||one(p,410,'Model')!=='Model')fail('目前只支持模型空间图元');
 const rec={type:t,layer:unicode(one(p,8,'0')),linetype:String(one(p,6,'BYLAYER')).toUpperCase(),color:val(p,62,256),lineweight:val(p,370,-1),linetypeScale:val(p,48,1),invisible:val(p,60,0),trueColor:one(p,420,null)===null?null:val(p,420),transparency:one(p,440,null)===null?null:val(p,440),extrusion:vector(p,210,[0,0,1]),thickness:val(p,39,0)};
 if(properties)rec.bimProperties=properties;
 if(t==='LINE'){rec.start=vector(p,10);rec.end=vector(p,11);}
 if(t==='CIRCLE'){rec.center=vector(p,10);rec.radius=val(p,40);if(rec.radius<=0)fail('圆半径必须大于零');}
 if(t==='TEXT'){
  rec.insert=vector(p,10);rec.text=unicode(one(p,1,''));rec.height=val(p,40);if(rec.height<=0)fail('文字高度必须大于零');
  rec.rotation=val(p,50,0);rec.width=val(p,41,1);rec.oblique=val(p,51,0);rec.style=String(one(p,7,'STANDARD')).toUpperCase();rec.halign=val(p,72,0);rec.valign=val(p,73,0);rec.generationFlag=val(p,71,0);
  if(rec.halign||rec.valign)rec.alignPoint=vector(p,11);
 }
 if(t==='LWPOLYLINE'){
  rec.flags=val(p,70,0);rec.closed=Boolean(rec.flags&1);rec.constantWidth=val(p,43,0);rec.elevation=val(p,38,0);rec.points=[];
  let point=null;
  for(const [code,value]of p){if(code===10){point=[rounded(value),null,0,0,0];rec.points.push(point);}else if([20,40,41,42].includes(code)){if(!point)fail('多段线顶点属性顺序无效');const k={20:1,40:2,41:3,42:4}[code];if(k===1&&point[k]!==null)fail('多段线 Y 坐标重复');point[k]=rounded(value);}}
  if(rec.points.length!==val(p,90)||rec.points.length<2||rec.points.some(a=>a[1]===null))fail('多段线顶点数量或坐标无效');
 }
 return rec;
}
/** Inspection preserves semantic coordinates at 1e-7 mm resolution. */
export function inspectNativeDwgDXF(content,{readback=false}={}){
 const s=sections(pairs(content,readback));
 if(!s.has('HEADER')||!s.has('ENTITIES'))fail('DXF 缺少 HEADER 或 ENTITIES');
 const modelOwner=!readback&&s.get('BLOCKS')?.length?modelSpaceOwner(s):undefined;
 if(!readback)for(const [name,data]of s){if(!['HEADER','TABLES','ENTITIES','BLOCKS'].includes(name)&&data.length)fail('本版暂不支持含 '+name+' 扩展段的 DXF；请使用平台导出的独立图纸');}
 const header=new Map();let key=null;
 for(const p of s.get('HEADER')){if(p[0]===9){key=p[1];if(header.has(key))fail('DXF 头变量重复');header.set(key,[]);}else if(key)header.get(key).push(p);}
 if(val(header.get('$INSUNITS')??[],70,0)!==4)fail('DXF 必须明确声明毫米单位（$INSUNITS=4）');
 const records=nativeDwgGroupedRecords(s.get('ENTITIES')).map(item=>entity(item,{readback,modelOwner}));
 if(!records.length||records.length>NATIVE_DWG_LIMITS.entities)fail('图元为空或数量超过限制');
 const layers=new Map(),styles=new Map(),linetypes=new Map(),appIds=new Set();
 for(const item of nativeDwgGroupedRecords(s.get('TABLES')??[])){
  const p=item.pairs;if(item.type==='LAYER'){const name=unicode(one(p,2,''));if(layers.has(name))fail('图层名称重复');layers.set(name,{name,color:val(p,62,7),linetype:String(one(p,6,'CONTINUOUS')).toUpperCase(),flags:val(p,70,0),lineweight:val(p,370,-3),plot:val(p,290,1),trueColor:one(p,420,null)===null?null:val(p,420)});}
  if(item.type==='APPID')appIds.add(one(p,2,''));
  if(item.type==='LTYPE'){const name=String(one(p,2,'')).toUpperCase();if(linetypes.has(name))fail('线型名称重复');linetypes.set(name,{name,description:one(p,3,''),flags:val(p,70,0),pattern:p.filter(([code])=>[72,73,40,49,74].includes(code)).map(([code,value])=>[code,rounded(value)])});}
  if(item.type==='STYLE'){const name=String(one(p,2,'')).toUpperCase();if(styles.has(name))fail('文字样式重复');styles.set(name,{name,font:one(p,3,'txt'),bigfont:one(p,4,''),height:val(p,40,0),width:val(p,41,1),oblique:val(p,50,0),flags:val(p,70,0),generationFlag:val(p,71,0)});}
 }
 if(!layers.has('0'))layers.set('0',{name:'0',color:7,linetype:'CONTINUOUS',flags:0,lineweight:-3,plot:1,trueColor:null});
 if(!layers.has('Defpoints'))layers.set('Defpoints',{name:'Defpoints',color:7,linetype:'CONTINUOUS',flags:0,lineweight:-3,plot:0,trueColor:null});
 if(!styles.has('STANDARD'))styles.set('STANDARD',{name:'STANDARD',font:'txt',bigfont:'',height:0,width:1,oblique:0,flags:0,generationFlag:0});
 for(const name of ['BYBLOCK','BYLAYER','CONTINUOUS'])if(!linetypes.has(name))linetypes.set(name,{name,description:name==='CONTINUOUS'?'Solid line':'',flags:0,pattern:[[72,65],[73,0],[40,0]]});
 for(const record of records){if(record.bimProperties&&!appIds.has('TA_BIM'))fail('缺少 TA_BIM 扩展数据注册表');if(!layers.has(record.layer))fail('图层定义缺失：'+record.layer);if(record.type==='TEXT'&&!styles.has(record.style))fail('文字样式定义缺失：'+record.style);}
 const layerRecords=[...layers.values()].sort((a,b)=>a.name.localeCompare(b.name)),styleRecords=[...styles.values()].sort((a,b)=>a.name.localeCompare(b.name)),linetypeRecords=[...linetypes.values()].sort((a,b)=>a.name.localeCompare(b.name));
 records.sort((a,b)=>stable(a).localeCompare(stable(b)));
 return {lengthFormat:header.has('$LUNITS')?val(header.get('$LUNITS'),70):null,lengthPrecision:header.has('$LUPREC')?val(header.get('$LUPREC'),70):null,units:'mm',insunits:4,measurement:val(header.get('$MEASUREMENT')??[],70,1),globalLinetypeScale:val(header.get('$LTSCALE')??[],40,1),entityCount:records.length,entityCounts:records.reduce((o,r)=>(o[r.type]=(o[r.type]??0)+1,o),{}),records,layers:layerRecords,styles:styleRecords,linetypes:linetypeRecords,plotStyleMode:val(header.get('$PSTYLEMODE')??[],290,1),lineweightDisplay:val(header.get('$LWDISPLAY')??[],290,0),texts:records.filter(r=>r.type==='TEXT').map(r=>r.text).sort()};
}
export function compareNativeDwgDXF(source,readback){
 const checks=['units','insunits','measurement','globalLinetypeScale','entityCount','entityCounts','records','layers','styles','linetypes','plotStyleMode','lineweightDisplay','texts'].map(name=>({name,passed:stable(source[name])===stable(readback[name])}));
 for(const name of ['lengthFormat','lengthPrecision'])if(source[name]!=null)checks.push({name,passed:source[name]===readback[name]});
 return {passed:checks.every(x=>x.passed),checks,comparisonResolutionMm:1e-7,scope:'supported modelspace entities, effective layers/styles/linetypes, units and display settings'};
}
export function createNativeDwgExample(){
 const p=[],add=(c,v)=>p.push(String(c),String(v));
 add(0,'SECTION');add(2,'HEADER');add(9,'$ACADVER');add(1,'AC1015');add(9,'$INSUNITS');add(70,4);add(9,'$MEASUREMENT');add(70,1);add(0,'ENDSEC');
 add(0,'SECTION');add(2,'TABLES');
 add(0,'TABLE');add(2,'LTYPE');add(5,'A0');add(70,1);add(0,'LTYPE');add(2,'CONTINUOUS');add(70,0);add(3,'Continuous');add(72,65);add(73,0);add(40,0);add(0,'ENDTAB');
 add(0,'TABLE');add(2,'STYLE');add(5,'A1');add(70,1);add(0,'STYLE');add(2,'STANDARD');add(70,0);add(40,0);add(41,1);add(50,0);add(71,0);add(42,2.7);add(3,'Arial.ttf');add(4,'');add(0,'ENDTAB');
 add(0,'TABLE');add(2,'LAYER');add(5,'A2');add(70,1);add(0,'LAYER');add(2,'TA_EXAMPLE');add(70,0);add(62,7);add(6,'CONTINUOUS');add(0,'ENDTAB');add(0,'ENDSEC');
 add(0,'SECTION');add(2,'ENTITIES');
 add(0,'LINE');add(8,'TA_EXAMPLE');add(10,10);add(20,10);add(30,0);add(11,100);add(21,60);add(31,0);
 add(0,'CIRCLE');add(8,'TA_EXAMPLE');add(10,100);add(20,90);add(30,0);add(40,12.5);
 add(0,'TEXT');add(8,'TA_EXAMPLE');add(10,10);add(20,130);add(30,0);add(40,5);add(1,'DWG \\U+5408\\U+6210\\U+9A8C\\U+8BC1 0123');add(7,'STANDARD');
 add(0,'LWPOLYLINE');add(100,'AcDbEntity');add(8,'TA_EXAMPLE');add(100,'AcDbPolyline');add(90,4);add(70,1);
 for(const [x,y]of [[10,80],[60,80],[60,110],[10,110]]){add(10,x);add(20,y);}
 add(0,'ENDSEC');add(0,'EOF');
 return {name:'TensorArchitect-native-dwg-example.dxf',bytes:encoder.encode(p.join('\n')+'\n')};
}

export function nativeDwgDXFSections(content,{readback=false}={}){return sections(pairs(content,readback));}
