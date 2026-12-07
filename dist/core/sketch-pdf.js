/** Render one user-selected PDF page locally. No PDF is sent to a server here.
 * Geometry recognition operates on the returned image only, after user action.
 */
import {sketchSHA256} from './sketch-intake.js';
export const SKETCH_MAX_PDF_BYTES=20*1024*1024;
export const SKETCH_PDF_MAX_PAGES=500;
export const SKETCH_PDF_MAX_EDGE=2048;

export function validateSketchPDFBytes(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<16||bytes.byteLength>SKETCH_MAX_PDF_BYTES)throw new RangeError('请选择不超过 20 MiB 的 PDF 文件。');
  const header=new TextDecoder('latin1').decode(bytes.subarray(0,1024));
  if(!/%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n|\s)/.test(header))throw new TypeError('文件内容不是支持的 PDF，不能仅通过修改扩展名导入。');
  return {bytes:bytes.byteLength};
}

export function sketchPDFRasterSize(width,height){
  if(![width,height].every(n=>Number.isFinite(n)&&n>0&&n<1e7))throw new RangeError('PDF 页面尺寸无效。');
  const scale=SKETCH_PDF_MAX_EDGE/Math.max(width,height);
  const result={width:Math.ceil(width*scale),height:Math.ceil(height*scale),scale};
  if(Math.min(result.width,result.height)<16)throw new RangeError('PDF 页面比例过于狭长，请先裁剪有效平面区域。');
  return result;
}

let renderer;
async function pdfRenderer(){
  renderer??=import('../vendor/pdfjs/pdf.js').catch(error=>{renderer=null;throw error;});
  const pdfjs=await renderer;
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/pdf.worker.js',import.meta.url).href;
  return pdfjs;
}

export async function convertPDFPageToSketch(file,{pageNumber=1}={}){
  if(!file||typeof file.arrayBuffer!=='function'||!Number.isSafeInteger(file.size)||file.size>SKETCH_MAX_PDF_BYTES)throw new RangeError('请选择不超过 20 MiB 的 PDF 文件。');
  if(!Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>SKETCH_PDF_MAX_PAGES)throw new RangeError('PDF 页码无效。');
  const bytes=new Uint8Array(await file.arrayBuffer());validateSketchPDFBytes(bytes);
  const originalSHA256=await sketchSHA256(bytes);
  const pdfjs=await pdfRenderer(),assets=new URL('../vendor/pdfjs/',import.meta.url).href;
  const loading=pdfjs.getDocument({data:bytes,cMapUrl:assets+'cmaps/',cMapPacked:true,standardFontDataUrl:assets+'standard_fonts/',wasmUrl:assets+'wasm/',iccUrl:assets+'iccs/',enableXfa:false,disableWorkerRendering:true,stopAtErrors:true,useSystemFonts:false,canvasMaxAreaInBytes:32*1024*1024,verbosity:0});
  let documentProxy,renderTask,canvas,timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{renderTask?.cancel();void loading.destroy();reject(new Error('PDF 页面转换超过 30 秒，请裁剪或简化该页后重试。'));},30000);});
  try{
    documentProxy=await Promise.race([loading.promise,deadline]);
    if(documentProxy.numPages>SKETCH_PDF_MAX_PAGES)throw new RangeError('PDF 超过 500 页，请仅导出需要的平面页。');
    if(pageNumber>documentProxy.numPages)throw new RangeError(`PDF 共 ${documentProxy.numPages} 页，所选页码不存在。`);
    const page=await Promise.race([documentProxy.getPage(pageNumber),deadline]);
    const base=page.getViewport({scale:1}),size=sketchPDFRasterSize(base.width,base.height),viewport=page.getViewport({scale:size.scale});
    canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
    const context=canvas.getContext('2d',{alpha:false});if(!context)throw new Error('浏览器无法创建 PDF 预览画布。');
    renderTask=page.render({canvasContext:context,viewport,background:'#ffffff',annotationMode:pdfjs.AnnotationMode.ENABLE});
    await Promise.race([renderTask.promise,deadline]);
    const blob=await Promise.race([new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('PDF 页面转图失败。')),'image/png')),deadline]);
    const sourceName=String(file.name||'sketch.pdf').replace(/[\u0000-\u001f]/g,'').slice(0,220);
    return {blob,width:size.width,height:size.height,pageCount:documentProxy.numPages,pageNumber,sourceName,originalSHA256};
  }catch(error){
    if(error?.name==='PasswordException')throw new Error('PDF 需要密码。请先在本地导出可打开的平面页，再导入。');
    if(error?.name==='InvalidPDFException')throw new Error('PDF 数据无效或不完整，请重新导出。');
    throw error;
  }finally{
    clearTimeout(timer);if(canvas){canvas.width=0;canvas.height=0;}
    await loading.destroy().catch(()=>{});
  }
}
