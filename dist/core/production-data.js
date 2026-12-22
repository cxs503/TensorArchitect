/** Shared boundaries for production inputs, paths, hashes and portable packages. */
export const PRODUCTION_MAX_BYTES=16*1024*1024;
const forbidden=new Set(['__proto__','prototype','constructor']);
export const clone=value=>structuredClone(value);
export const json=value=>JSON.stringify(value,null,2)+'\n';
export const utf8=new TextEncoder();
export const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function checkJSON(value,{maxBytes=PRODUCTION_MAX_BYTES,maxItems=1200000,maxDepth=40}={}){
  const ancestors=new Set();let count=0;
  function visit(v,depth){
    if(++count>maxItems||depth>maxDepth)throw new RangeError('输入数量或嵌套层级超限');
    if(v===null||typeof v==='string'||typeof v==='boolean')return;
    if(typeof v==='number'){if(!Number.isFinite(v))throw new TypeError('输入包含非有限数值');return;}
    if(typeof v!=='object'||ancestors.has(v))throw new TypeError('仅接受无循环的 JSON 数据');
    if(!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError('不接受自定义对象');
    ancestors.add(v);
    for(const key of Reflect.ownKeys(v)){
      if(Array.isArray(v)&&key==='length')continue;
      if(typeof key!=='string'||forbidden.has(key))throw new TypeError('输入包含危险字段');
      if(Array.isArray(v)&&(!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=v.length))throw new TypeError('数组包含额外字段');
      const d=Object.getOwnPropertyDescriptor(v,key);if(!Object.hasOwn(d,'value'))throw new TypeError('不接受访问器');visit(d.value,depth+1);
    }
    if(Array.isArray(v))for(let i=0;i<v.length;i++)if(!Object.hasOwn(v,i))throw new TypeError('不接受稀疏数组');
    ancestors.delete(v);
  }
  visit(value,0);if(utf8.encode(JSON.stringify(value)).length>maxBytes)throw new RangeError('输入超过允许字节数');return value;
}
export function plain(value,allowed,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');
  for(const key of Object.keys(value))if(forbidden.has(key)||!allowed.includes(key))throw new TypeError(label+' 包含未知字段 '+key);return value;
}
export function text(value,label,max=2000,empty=false){if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw new TypeError(label+' 文本无效');return value.trim();}
export function id(value,label='ID'){const s=text(value,label,160);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||forbidden.has(s))throw new TypeError(label+' 无效');return s;}
export function choice(value,allowed,label){if(!allowed.includes(value))throw new TypeError(label+' 不受支持');return value;}
export function rows(value,label,max=1000){if(!Array.isArray(value)||value.length>max)throw new TypeError(label+' 数组无效或超限');return value;}
export function unique(values,label){if(new Set(values).size!==values.length)throw new TypeError(label+' 重复');return values;}
export function finite(value,label,min=-Infinity,max=Infinity){if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new TypeError(label+' 须为范围内的有限数值');return Object.is(value,-0)?0:value;}
export function pathParts(value,label='路径'){const parts=rows(value,label,30).map(x=>text(x,label,160));if(!parts.length||parts.some(x=>forbidden.has(x)))throw new TypeError(label+' 无效');return parts;}
export function readPath(value,path){let cursor=value;for(const part of path){if(cursor===null||typeof cursor!=='object'||!Object.hasOwn(cursor,part))return {found:false,value:null};cursor=cursor[part];}return {found:true,value:cursor};}
export function writePath(value,path,replacement){
  let cursor=value;
  for(let i=0;i<path.length;i++){
    const part=path[i];if(forbidden.has(part)||cursor===null||typeof cursor!=='object')throw new TypeError('绑定目标路径不可写 '+path.join('.'));
    if(Array.isArray(cursor)&&(!/^(0|[1-9]\d*)$/.test(part)||Number(part)>=cursor.length))throw new TypeError('绑定不能创建稀疏数组');
    if(i===path.length-1){cursor[part]=clone(replacement);return;}
    if(!Object.hasOwn(cursor,part))cursor[part]={};cursor=cursor[part];
  }
}
export async function sha256(value){const bytes=typeof value==='string'?utf8.encode(value):value;return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function canonicalJSON(value){if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(canonicalJSON).join(',')+']';return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalJSON(value[k])).join(',')+'}';}
export const hashJSON=value=>sha256(canonicalJSON(value));
/** Declared ordering dependencies that do not also transmit a bound value. */
export function unboundPrerequisiteIds(task) {
  const bound=new Set(task.bindings.filter(b=>b.source.kind==='task').map(b=>b.source.id));
  return [...new Set(task.dependsOn)].filter(id=>!bound.has(id)).sort();
}
export function declaredPrerequisiteEvidence(task, executions) {
  return unboundPrerequisiteIds(task).map(taskId=>{
    const upstream=executions.get(taskId);
    if(!upstream||!['calculated','prepared','imported'].includes(upstream.status)||!(/^[a-f0-9]{64}$/).test(upstream.resultSHA256??''))throw new Error('前置任务证据无效：'+taskId);
    return {taskId,resultSHA256:upstream.resultSHA256,dependencyKind:'prerequisite'};
  });
}
/** Shared by the producer and offline receiver, including the inputs that affect review validity. */
export function taskInputSHA256(task, execution, parameterRecords, projectKey, footprintSource, historySource) {
  return hashJSON({
    toolId:task.toolId, input:execution.input, basis:task.basis, parameterRecords,
    upstream:execution.upstream, projectKey, objectIds:task.objectIds, spaceIds:task.spaceIds,
    ...(footprintSource ? {footprintSource} : {}), ...(historySource ? {historySource} : {})
  });
}
export function portablePath(value){
  const s=text(value,'交付文件路径',500);if(s!==value||s.startsWith('/')||/[\\\u0000-\u001f\u007f:*?"<>|]/.test(s))throw new TypeError('交付路径无效');
  if(s.split('/').some(p=>!p||p==='.'||p==='..'||/[. ]$/.test(p)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw new TypeError('交付路径不能在 CAD 工作站安全使用');return s;
}
export function validateFileNames(files){
  const names=new Set(),directories=new Map();for(const f of files){portablePath(f.name);const key=f.name.toLowerCase();if(names.has(key))throw new TypeError('交付路径重复 '+f.name);names.add(key);}
  for(const f of files){const p=f.name.split('/');for(let i=1;i<p.length;i++){const d=p.slice(0,i).join('/'),key=d.toLowerCase();if(names.has(key)||directories.has(key)&&directories.get(key)!==d)throw new TypeError('交付文件与目录冲突 '+f.name);directories.set(key,d);}}return files;
}
export function csv(data){return '\ufeff'+data.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';}
export function validTime(value){if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))throw new TypeError('时间必须包含明确时区');const date=value.slice(0,10),parsed=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==date||Number(value.slice(11,13))>23||Number(value.slice(14,16))>59||Number(value.slice(17,19))>59)throw new TypeError('时间必须为有效公历日期与时刻');return new Date(value).toISOString();}
