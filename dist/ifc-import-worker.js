import {importIFCReference} from './core/bim-federation-import.js';
let busy=false;
self.onmessage=async event=>{const {requestId,bytes,options}=event.data??{};if(busy){self.postMessage({requestId,error:'已有 IFC 正在解析'});return;}busy=true;try{const model=await importIFCReference(bytes,{...options,onProgress:progress=>self.postMessage({requestId,progress})});self.postMessage({requestId,model});}catch(error){self.postMessage({requestId,error:error.message});}finally{busy=false;}};
