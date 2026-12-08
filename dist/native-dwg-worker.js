// SPDX-License-Identifier: GPL-3.0-or-later
// Standalone GPL engine host. Input/output byte messages are the only interface.
// Corresponding C/library/build sources: ./vendor/native-dwg/corresponding-source.zip
import {NATIVE_DWG_LIMITS,inspectNativeDwgDXF,compareNativeDwgDXF,nativeDwgSHA256,nativeDwgName} from './core/native-dwg.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from './core/native-dwg-normalize.js';
let used=false;
self.onmessage=async event=>{
 const request=event.data;
 if(used)return;used=true;
 const id=request?.id;
 try{
  if(typeof id!=='string'||id.length>80||request?.method!=='convert'||!(request?.bytes instanceof Uint8Array))throw new Error('无效转换请求');
  const name=request.name;nativeDwgName(name);
  const source=inspectNativeDwgDXF(request.bytes);
  const normalization=normalizeNativeDwgDXF(request.bytes),prepared=normalization.bytes;
  const preparedViewChecks=checkNativeDwgPreparedView(prepared,normalization.preparation);
  if(!preparedViewChecks.every(c=>c.passed))throw new Error('规范化视图校验失败');
  const base=new URL('./vendor/native-dwg/',import.meta.url);
  const provenanceResponse=await fetch(new URL('PROVENANCE.json',base),{credentials:'same-origin'});
  if(!provenanceResponse.ok)throw new Error('原生 DWG 引擎尚未部署');
  const provenance=await provenanceResponse.json();
  const wasmRecord=provenance.files?.find(f=>f.name==='native-dwg-engine.wasm');
  if(provenance.engineVersion!=='0.15'||provenance.emscriptenVersion!=='4.0.20'||!wasmRecord||!Number.isSafeInteger(wasmRecord.bytes)||wasmRecord.bytes>20*1024*1024||!/^[a-f0-9]{64}$/.test(wasmRecord.sha256))throw new Error('原生引擎清单无效');
  const response=await fetch(new URL('native-dwg-engine.wasm',base),{credentials:'same-origin'});
  if(!response.ok)throw new Error('原生 DWG 引擎下载失败');
  const wasm=new Uint8Array(await response.arrayBuffer());
  if(wasm.length!==wasmRecord.bytes||await nativeDwgSHA256(wasm)!==wasmRecord.sha256)throw new Error('原生 DWG 引擎摘要不匹配');
  const createModule=(await import(new URL('native-dwg-engine.js',base).href)).default;
  const diagnostics=[];let omittedDiagnostics=0;
  const collect=value=>{if(diagnostics.length<20)diagnostics.push(String(value).slice(0,500));else omittedDiagnostics++;};
  const engine=await createModule({wasmBinary:wasm,print:collect,printErr:collect});
  if(engine._ta_critical_error()!==128)throw new Error('原生引擎错误码契约不匹配');
  if(engine._ta_engine_version()!==15)throw new Error('原生引擎版本不匹配');
  engine.FS.writeFile('/input.dxf',prepared);
  const conversionError=engine._ta_convert();
  if(conversionError>=128)throw new Error('原生转换器拒绝此 DXF，错误码 '+conversionError);
  const dwg=engine.FS.readFile('/output.dwg');
  if(dwg.length>16*1024*1024||new TextDecoder('ascii').decode(dwg.subarray(0,6))!=='AC1032')throw new Error('转换结果不是受支持的 R2018 DWG');
  const readbackError=engine._ta_readback();
  if(readbackError>=128)throw new Error('DWG 回读失败，错误码 '+readbackError);
  const readback=engine.FS.readFile('/readback.dxf');
  if(readback.length>NATIVE_DWG_LIMITS.readbackBytes)throw new Error('回读 DXF 超过大小限制');
  const target=inspectNativeDwgDXF(readback,{readback:true});
  const comparison=compareNativeDwgDXF(source,target);
  if(!comparison.passed)throw new Error('DWG 回读内容不一致：'+comparison.checks.filter(c=>!c.passed).map(c=>c.name).join('、'));
  const viewChecks=checkNativeDwgPreparedView(readback,normalization.preparation);
  if(!viewChecks.every(c=>c.passed))throw new Error('DWG 模型范围或初始视图回读不一致');
  const report={
   format:'tensorarchitect-browser-native-dwg',schemaVersion:1,executedAt:new Date().toISOString(),
   runtime:'browser-webassembly-worker',engine:'LibreDWG',engineVersion:'0.15',targetVersion:'R2018',
   wasmSHA256:wasmRecord.sha256,conversionExecuted:true,readbackExecuted:true,comparison,
   normalization:normalization.comparison,conversionPreparation:normalization.preparation,preparedViewChecks,viewChecks,
   prepared:{bytes:prepared.length,sha256:await nativeDwgSHA256(prepared)},
   source:{name,bytes:request.bytes.length,sha256:await nativeDwgSHA256(request.bytes)},
   output:{bytes:dwg.length,sha256:await nativeDwgSHA256(dwg),signature:'AC1032'},
   readback:{bytes:readback.length,sha256:await nativeDwgSHA256(readback)},
   entityCount:source.entityCount,entityCounts:source.entityCounts,units:'mm',
   conversionError,readbackError,diagnostics,omittedDiagnostics,
   uploadedProjectBytes:0,engineeringApproved:false,cadApplicationVisualReview:'not-run',
  };
  self.postMessage({id,ok:true,dwg,readback,prepared,report},[dwg.buffer,readback.buffer,prepared.buffer]);
 }catch(error){self.postMessage({id,ok:false,error:String(error.message??error).slice(0,1200)});}
 finally{self.close();}
};
