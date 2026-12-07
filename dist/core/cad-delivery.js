const versions=Object.freeze({R2000:'AC1015',R2004:'AC1018',R2007:'AC1021',R2010:'AC1024',R2013:'AC1027',R2018:'AC1032'});
export const CAD_DWG_VERSIONS=versions;
export function normalizeCadContract(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('CAD 交付要求必须为对象。');
  for(const key of Object.keys(input))if(!['receiver','dwgVersion','drawingUnits','layerStandard','fontStandard','titleBlock','plotStandard','source','confirmedBy'].includes(key))throw new RangeError('未知 CAD 交付字段 '+key);
  const out={};for(const key of ['receiver','layerStandard','fontStandard','titleBlock','plotStandard','source','confirmedBy']){const value=input[key]??'';if(typeof value!=='string'||value.length>1500||/[\u0000-\u0008]/.test(value))throw new RangeError('CAD 字段无效：'+key);out[key]=value.trim();}
  out.dwgVersion=input.dwgVersion??null;out.drawingUnits=input.drawingUnits??null;
  if(out.dwgVersion!==null&&!Object.hasOwn(versions,out.dwgVersion))throw new RangeError('DWG 版本不受支持。');
  if(out.drawingUnits!==null&&!['mm','m'].includes(out.drawingUnits))throw new RangeError('请明确图纸单位为 mm 或 m。');return out;
}
export function analyzeCadContract(input){
  const contract=normalizeCadContract(input),labels={receiver:'接收软件与版本',dwgVersion:'DWG 文件版本',drawingUnits:'模型空间长度单位',layerStandard:'图层标准',fontStandard:'字体及替代字体',titleBlock:'图框及图号',plotStandard:'布局、比例及打印标准',source:'要求来源',confirmedBy:'确认人'};
  const missing=Object.keys(labels).filter(key=>!contract[key]).map(key=>({key,message:'待确认：'+labels[key]}));
  return {contract,status:missing.length?'requires-inputs':'contract-recorded',missing,nativeConversion:'requires-configured-executor',cadApplicationReview:'not-run',engineeringApproved:false};
}
export function inspectCadBytes({name,bytes}){
  if(typeof name!=='string'||!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>64*1024*1024)throw new RangeError('CAD 文件名、字节或大小无效。');
  const header=new TextDecoder().decode(bytes.subarray(0,22));
  if(/^AC10\d\d/.test(header))return {format:'dwg',signature:header.slice(0,6),sizeBytes:bytes.length,status:'requires-native-reader',integrityVerified:false,engineeringApproved:false,diagnostics:['识别到 DWG 文件头；仍需真实 CAD 引擎打开、审计与回读，不以文件头证明文件完整。']};
  if(/\.dwg$/i.test(name))throw new TypeError('文件后缀是 DWG，但内容没有可识别的 DWG 文件头；不接受改名的 DXF。');
  if(header.startsWith('AutoCAD Binary DXF'))return {format:'binary-dxf',status:'requires-native-reader',sizeBytes:bytes.length,engineeringApproved:false,diagnostics:['二进制 DXF 需要 CAD 执行器检查。']};
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return {format:'unknown-or-legacy-dxf',status:'requires-native-reader',sizeBytes:bytes.length,engineeringApproved:false,diagnostics:['可能为旧代码页 DXF；需要指定编码并由 CAD 执行器解析。']};}
  const lines=text.replace(/^\uFEFF/,'').replace(/\r/g,'').trimEnd().split('\n');if(lines.length%2||lines.length>1500000)throw new TypeError('DXF 组码记录不完整或超限。');
  const pairs=[];for(let i=0;i<lines.length;i+=2){if(!/^\s*\d+\s*$/.test(lines[i]))throw new TypeError('DXF 组码无效。');const code=Number(lines[i]);if(code>1071)throw new TypeError('DXF 组码超限。');pairs.push([code,lines[i+1].trim()]);}
  if(pairs.at(-1)?.[0]!==0||pairs.at(-1)?.[1]!=='EOF')throw new TypeError('DXF 缺少完整 EOF 记录。');
  let section=null,version=null,units=null;const sections=[],entities={},layers=new Set();
  for(let i=0;i<pairs.length;i++){
    const [code,value]=pairs[i];if(code===0&&value==='SECTION'){if(section||pairs[i+1]?.[0]!==2)throw new TypeError('DXF SECTION 结构无效。');section=pairs[++i][1];sections.push(section);}
    else if(code===0&&value==='ENDSEC'){if(!section)throw new TypeError('DXF ENDSEC 不匹配。');section=null;}
    else if(code===0&&value==='EOF'&&section)throw new TypeError('DXF 分节未闭合。');
    else if(section==='HEADER'&&code===9&&value==='$ACADVER')version=pairs[i+1]?.[1]??null;
    else if(section==='HEADER'&&code===9&&value==='$INSUNITS'){const raw=pairs[i+1]?.[1];units=/^\d+$/.test(raw??'')?Number(raw):null;}
    else if(section==='ENTITIES'){if(code===0)entities[value]=(entities[value]??0)+1;if(code===8)layers.add(value);if(code>=10&&code<=59&&(!value.trim()||!Number.isFinite(Number(value))))throw new TypeError('DXF 含无效几何数值。');}
  }
  if(!sections.includes('ENTITIES')||!Object.keys(entities).length)throw new TypeError('DXF 没有实体，不能作为图纸交付。');
  return {format:'ascii-dxf',version,units:units===4?'mm':units===6?'m':null,insunits:units,entityCounts:entities,layers:[...layers].sort(),sizeBytes:bytes.length,status:'syntax-inspected',integrityVerified:false,engineeringApproved:false,diagnostics:[...(units!==4&&units!==6?['图纸长度单位尚未明确为毫米或米。']:[]),'此检查仅验证文件结构、实体目录和数值；字体、外部参照、布局与工程内容仍需接收软件验收。']};
}
