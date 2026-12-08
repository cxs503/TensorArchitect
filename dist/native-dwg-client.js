// SPDX-License-Identifier: GPL-3.0-or-later
/** Browser-facing byte transport for the independent native DWG worker. */
import {NATIVE_DWG_LIMITS,nativeDwgName,inspectNativeDwgDXF} from './core/native-dwg.js';
export function convertNativeDwgFile(file,{signal,timeoutMs=NATIVE_DWG_LIMITS.timeoutMs,WorkerClass=globalThis.Worker}={}){
 nativeDwgName(file?.name);inspectNativeDwgDXF(file?.bytes);
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>NATIVE_DWG_LIMITS.timeoutMs)throw new Error('转换超时设置无效');
 if(typeof WorkerClass!=='function')throw new Error('当前浏览器不支持隔离转换 Worker');
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new DOMException('转换已取消','AbortError'));return;}
  const worker=new WorkerClass(new URL('./native-dwg-worker.js',import.meta.url),{type:'module'}),id=crypto.randomUUID();
  let settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(value);};
  const abort=()=>finish(new DOMException('转换已取消','AbortError'));
  const timer=setTimeout(()=>finish(new Error('转换超过 '+(timeoutMs/1000)+' 秒，已终止此文件的 Worker')),timeoutMs);
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}
  worker.onerror=()=>finish(new Error('原生转换 Worker 无法运行，请检查引擎资源或更换浏览器'));
  worker.onmessage=({data})=>{
   if(data?.id!==id)return;
   if(!data.ok){finish(new Error(data.error||'原生转换失败'));return;}
   if(!(data.dwg instanceof Uint8Array)||!(data.readback instanceof Uint8Array)||!(data.prepared instanceof Uint8Array)||data.report?.normalization?.passed!==true||data.report?.comparison?.passed!==true||data.report?.conversionExecuted!==true||data.report?.readbackExecuted!==true){finish(new Error('转换器返回内容无效'));return;}
   finish(null,data);
  };
  const bytes=file.bytes.slice();worker.postMessage({id,method:'convert',name:file.name,bytes},[bytes.buffer]);
 });
}
