/** Browser entry point for the existing text layer of a project brief.
 * Keep this module out of worker/server import graphs. PDF.js loads only on use.
 */
import {normalizeProjectPDFRegion} from './project-documents.js';
export const PROJECT_PDF_LIMITS=Object.freeze({bytes:20*1024*1024,pages:100,characters:120000,timeoutMs:30000});
const PDFJS_VERSION='6.5.438';
const CLEANUP_TIMEOUT_MS=500;
const limitations=[
  '仅提取 PDF 已有的文字层；未进行 OCR，扫描页、图片与转曲文字可能没有正文。',
  '文字按 PDF 内部顺序拼接；多栏、表格、公式、上下标和阅读顺序须对照原件复核。',
  '批注、交互表单填写值、附件和图片中的文字不作为任务书正文提取；解析成功不等于文件完整性或工程内容已验收。',
];
function failure(code,message,cause){const error=new Error(message,cause?{cause}:undefined);error.code=code;return error;}

export function validateProjectPDFBytes(bytes){return validateSizeAndHeader(bytes,PROJECT_PDF_LIMITS.bytes);}
function validateSizeAndHeader(bytes,limit){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<16||bytes.byteLength>limit)throw failure('pdf_size','请选择不超过 '+(limit/1024/1024)+' MiB 的 PDF 文件实际字节。');
  const header=new TextDecoder('latin1').decode(bytes.subarray(0,Math.min(1024,bytes.length)));
  if(!/%PDF-(?:1\.[0-7]|2\.0)[\r\n\s]/.test(header))throw failure('pdf_format','文件内容不是支持的 PDF，修改文件扩展名不会转换内容。');
  const tail=new TextDecoder('latin1').decode(bytes.subarray(Math.max(0,bytes.length-1024)));
  if(!/%%EOF[\x00-\x20]*$/.test(tail))throw failure('pdf_invalid','PDF 末尾不完整或带有不支持的附加数据，请重新导出完整 PDF。');
}

let renderer;
async function pdfLibrary(){
  renderer??=import('../vendor/pdfjs/pdf.js').catch(error=>{renderer=null;throw error;});
  let pdfjs;
  try{pdfjs=await renderer;}catch(error){throw failure('pdf_runtime','PDF 文字读取组件未能加载，请刷新后重试或提供 TXT / DOCX 任务书。',error);}
  if(pdfjs.version!==PDFJS_VERSION)throw failure('pdf_runtime','PDF 组件版本与当前应用不一致，请刷新后重试。');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/pdf.worker.js',import.meta.url).href;
  return pdfjs;
}

/** Extract bounded text locally. `timeoutMs` may shorten, never extend, the deadline.
 * The source Uint8Array is copied before PDF.js can transfer its buffer to a worker.
 * `signal` is optional AbortSignal; no passwords or OCR services are accepted.
 */
export function readProjectPDFText(bytes,options={}){
  return readPDF(bytes,options,null);
}

export async function verifyProjectPDFCitation(bytes,pageNumber,quote,{source='body',annotationId,region}={}){
  if(!Number.isSafeInteger(pageNumber)||pageNumber<1)throw failure('pdf_page','请输入从 1 开始的 PDF 页序。');
  if(typeof quote!=='string'||!quote.trim()||quote.length>1000)throw failure('pdf_quote','请填写 1000 字符以内的原文。');
  if(!['body','annotation'].includes(source)||(annotationId!==undefined&&
      (source!=='annotation'||typeof annotationId!=='string'||!/^[A-Za-z0-9_.:-]{1,160}$/.test(annotationId))))
    throw failure('pdf_quote','PDF 引文来源或批注编号无效。');
  if(region!==undefined){
    if(source!=='body')throw failure('pdf_quote','页内区域仅适用于正文引文。');
    region=normalizeProjectPDFRegion(region);
  }
  const result=await readPDF(bytes,{},pageNumber,source==='annotation',region);
  const normalize=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
  const needle=normalize(quote);
  if(source==='annotation'){
    const hits=result.annotations.filter(a=>(annotationId===undefined||a.id===annotationId)&&normalize(a.text).includes(needle));
    if(!hits.length)throw failure('pdf_quote','所选页的可见文本批注中未找到这段引文。');
    if(hits.length>1)throw failure('pdf_quote','多条批注包含此引文，请填写原件批注编号：'+hits.slice(0,8).map(a=>a.id).join('、'));
    const a=hits[0];
    return {page:pageNumber,pageCount:result.pageCount,quote:quote.trim(),matches:normalize(a.text).split(needle).length-1,annotationId:a.id};
  }
  const groups=region?result.regionGroups:[result.text];
  function countMatches(part){
    const text=normalize(part);
    if(!region)return text.split(needle).length-1;
    // Within a detail, an identifier such as type I must not match type II.
    const identifierChar=char=>!!char&&/[\p{Script=Latin}\p{Number}_]/u.test(char);
    let count=0,offset=0;
    while(offset<text.length){
      const index=text.indexOf(needle,offset);
      if(index<0)break;
      const end=index+needle.length;
      const leftBoundary=!(identifierChar(needle[0])&&identifierChar(text[index-1]));
      const rightBoundary=!(identifierChar(needle.at(-1))&&identifierChar(text[end]));
      if(leftBoundary&&rightBoundary)count++;
      offset=leftBoundary&&rightBoundary?end:index+1;
    }
    return count;
  }
  const matches=groups.reduce((total,part)=>total+countMatches(part),0);
  if(region&&!matches)throw failure('pdf_quote','在所选页内区域的文字层中未找到这段原文。');
  if(!matches)throw failure('pdf_quote','在所选页的文字层中未找到这段原文，请核对页序和文字。');
  return {page:pageNumber,pageCount:result.pageCount,quote:quote.trim(),matches,...(region?{region}:{})};
}

async function readPDF(bytes,{sourceName,timeoutMs=PROJECT_PDF_LIMITS.timeoutMs,signal},requestedPage,readAnnotations=false,region){
  validateSizeAndHeader(bytes,requestedPage===null?PROJECT_PDF_LIMITS.bytes:32*1024*1024);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>PROJECT_PDF_LIMITS.timeoutMs)throw failure('pdf_options','PDF 读取时限须在 1 至 30000 毫秒之间。');
  if(sourceName!==undefined&&(typeof sourceName!=='string'||!sourceName.trim()||sourceName.length>240||/[\u0000-\u001f\u007f]/.test(sourceName)))throw failure('pdf_options','PDF 来源文件名无效。');
  if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))throw failure('pdf_options','PDF 取消信号无效。');
  if(signal?.aborted)throw failure('pdf_aborted','已取消 PDF 文字读取。');

  let loading,worker,reader,page,timer,stopped,destruction;
  const end=performance.now()+timeoutMs;
  let rejectStopped;
  const interrupted=new Promise((_,reject)=>{rejectStopped=reject;});
  // The timer can fire between awaited operations. Keep its rejection observed.
  void interrupted.catch(()=>{});
  const destroyLoading=()=>{
    if(loading&&!destruction)try{destruction=Promise.resolve(loading.destroy()).catch(()=>{});}catch{destruction=Promise.resolve();}
    return destruction;
  };
  const stop=error=>{
    if(stopped)return;
    stopped=error;rejectStopped(error);
    if(reader)void reader.cancel(error).catch(()=>{});
    destroyLoading();
    // This worker belongs only to this read. Terminate it even if PDF.js cleanup hangs.
    try{worker?.destroy();}catch{}
  };
  const expired=()=>failure('pdf_timeout','PDF 文字读取超过时限，请拆分为较小的文件后重试。');
  const assertLive=()=>{if(!stopped&&performance.now()>=end)stop(expired());if(stopped)throw stopped;};
  const bounded=async promise=>{
    const pending=Promise.resolve(promise);void pending.catch(()=>{});
    assertLive();const result=await Promise.race([pending,interrupted]);assertLive();return result;
  };
  const onAbort=()=>stop(failure('pdf_aborted','已取消 PDF 文字读取。'));
  timer=setTimeout(()=>stop(expired()),timeoutMs);
  signal?.addEventListener('abort',onAbort,{once:true});

  try{
    const pdfjs=await bounded(pdfLibrary());
    worker=new pdfjs.PDFWorker();
    await bounded(worker.promise);
    // Browser fallback parsing on the UI thread would defeat a hard worker timeout.
    // Node regression tests use PDF.js's actual parser, without a browser window.
    if(typeof window!=='undefined'&&(typeof Worker!=='function'||!(worker.port instanceof Worker)))throw failure('pdf_runtime','当前浏览器无法启动独立 PDF 读取线程，请使用支持 Worker 的浏览器或提供 TXT / DOCX。');
    const assets=new URL('../vendor/pdfjs/',import.meta.url).href;
    loading=pdfjs.getDocument({
      data:new Uint8Array(bytes),worker,
      cMapUrl:assets+'cmaps/',cMapPacked:true,standardFontDataUrl:assets+'standard_fonts/',
      wasmUrl:assets+'wasm/',iccUrl:assets+'iccs/',
      enableXfa:false,disableWorkerRendering:true,stopAtErrors:true,useSystemFonts:false,
      disableFontFace:true,disableAutoFetch:true,disableRange:true,disableStream:true,verbosity:0,
    });
    const document=await bounded(loading.promise);
    if(!Number.isSafeInteger(document.numPages)||document.numPages<1)throw failure('pdf_invalid','PDF 没有可读取的有效页面。');
    if(requestedPage!==null && requestedPage>document.numPages)throw failure('pdf_page','所选页序超过原件的 '+document.numPages+' 页。');
    if(requestedPage===null && document.numPages>PROJECT_PDF_LIMITS.pages)throw failure('pdf_pages','PDF 超过 100 页，请按专业或章节拆分后读取。');
    if(document.isPureXfa)throw failure('pdf_unsupported','此 PDF 使用不支持的 XFA 表单，请导出为普通 PDF 或 TXT / DOCX。');
    if(readAnnotations){
      page=await bounded(document.getPage(requestedPage));
      const annotations=[],items=await bounded(page.getAnnotations({intent:'display'}));
      let characters=0;
      for(const item of items){
        const text=item.contentsObj?.str;
        if(!['Text','FreeText'].includes(item.subtype)||(item.annotationFlags & (1|2|32))||typeof text!=='string'||!text.trim())continue;
        characters+=text.length;
        if(characters>PROJECT_PDF_LIMITS.characters)throw failure('pdf_text_limit','本页可引用的批注文字超过 12 万字符。');
        annotations.push({id:item.id,text});
      }
      return {annotations,pageCount:document.numPages};
    }
    const pages=[],emptyPages=[],regionGroups=[];let characters=0,hasText=false;
    const append=(parts,text)=>{
      if(characters+text.length>PROJECT_PDF_LIMITS.characters)throw failure('pdf_text_limit','PDF 文字超过 12 万字符（包含页码标记），请按专业或章节拆分。');
      characters+=text.length;parts.push(text);
    };
    for(let number=requestedPage??1;number<=(requestedPage??document.numPages);number++){
      page=await bounded(document.getPage(number));
      const parts=[];if(requestedPage===null)append(parts,(number===1?'':'\n\n')+'【第 '+number+' 页】\n');
      const viewport=region?page.getViewport({scale:1}):null;
      let regionParts=[];
      function finishRegionGroup(){
        if(regionParts.length){regionGroups.push(regionParts.join(''));regionParts=[];}
      }
      let pageHasText=false,streamDone=false;
      reader=page.streamTextContent({includeMarkedContent:false,disableNormalization:false}).getReader();
      try{
        for(;;){
          const {done,value}=await bounded(reader.read());
          if(done){streamDone=true;break;}
          for(const item of value.items){
            if(typeof item.str!=='string')continue;
            if(region&&item.str){
              const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
              const left=100*x/viewport.width,top=100*y/viewport.height;
              if(left>=region[0]&&left<=region[2]&&top>=region[1]&&top<=region[3]){
                regionParts.push(item.str);
                if(item.hasEOL)regionParts.push('\n');
              }else if(item.str.trim())finishRegionGroup();
            }else if(region&&item.hasEOL&&regionParts.length)regionParts.push('\n');
            append(parts,item.str);if(item.str.trim())pageHasText=true;
            if(item.hasEOL)append(parts,'\n');
          }
        }
      }finally{
        if(reader){if(!streamDone)void reader.cancel(stopped??failure('pdf_cancelled','已停止 PDF 页面文字读取。')).catch(()=>{});reader.releaseLock();reader=null;}
        try{page.cleanup();}catch{}page=null;
      }
      if(pageHasText)hasText=true;else emptyPages.push(number);
      if(region)finishRegionGroup();
      pages.push(parts.join('').trimEnd());
    }
    const notes=[...limitations];
    if(emptyPages.length)notes.push('第 '+emptyPages.join('、')+' 页没有提取到可复制的正文；这些页可能为空白、扫描件或转曲内容，需要核对原件。');
    return {text:hasText?pages.join(''):'',method:'pdfjs-text-content',pageCount:document.numPages,
      ...(sourceName===undefined?{}:{sourceName}),...(region?{regionGroups}:{}),limitations:notes};
  }catch(error){
    if(stopped)throw stopped;
    if(typeof error?.code==='string'&&error.code.startsWith('pdf_'))throw error;
    if(error?.name==='PasswordException')throw failure('pdf_locked','PDF 需要密码或未获解锁。请在有权访问的本地软件中导出可打开的副本后再读取。',error);
    if(['InvalidPDFException','FormatError','UnknownErrorException'].includes(error?.name))throw failure('pdf_invalid','PDF 数据无效、损坏或正文无法读取，请重新导出完整 PDF。',error);
    throw failure('pdf_read_failed','PDF 正文读取失败，请重新导出或提供 TXT / DOCX 任务书。',error);
  }finally{
    clearTimeout(timer);signal?.removeEventListener('abort',onAbort);
    if(reader)void reader.cancel(stopped??failure('pdf_cancelled','已停止 PDF 文字读取。')).catch(()=>{});
    try{page?.cleanup();}catch{}
    // Bound cleanup too: an unresponsive worker must not retain a pending UI action.
    const pending=destroyLoading();
    if(pending){let cleanupTimer;try{await Promise.race([pending,new Promise(resolve=>{cleanupTimer=setTimeout(resolve,CLEANUP_TIMEOUT_MS);})]);}finally{clearTimeout(cleanupTimer);}}
    try{worker?.destroy();}catch{}
  }
}
