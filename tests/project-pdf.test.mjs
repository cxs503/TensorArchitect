import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {DOMMatrix} from '@napi-rs/canvas';
import {verifyProjectPDFCitation,readProjectPDFText,validateProjectPDFBytes,PROJECT_PDF_LIMITS} from '../dist/core/project-pdf.js';

// Resolve only the two browser vendor modules to the pinned Node-compatible build.
// The real PDF.js engine parses every fixture; no text/parsing result is mocked.
globalThis.DOMMatrix??=DOMMatrix;
const vendor=new URL('../dist/vendor/pdfjs/',import.meta.url);
const runtime=new URL('../node_modules/pdfjs-dist/legacy/build/',import.meta.url);
const hooks=registerHooks({resolve(specifier,context,nextResolve){
  const resolved=new URL(specifier,context.parentURL??import.meta.url).href;
  if(resolved===new URL('pdf.js',vendor).href)return nextResolve(new URL('pdf.mjs',runtime).href,context);
  if(resolved===new URL('pdf.worker.js',vendor).href)return nextResolve(new URL('pdf.worker.mjs',runtime).href,context);
  return nextResolve(specifier,context);
}});
after(()=>hooks.deregister());
const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
const destroyed=[];
const originalDestroy=pdfjs.PDFWorker.prototype.destroy;
pdfjs.PDFWorker.prototype.destroy=function(...args){const result=originalDestroy.apply(this,args);destroyed.push(this);return result;};
after(()=>{pdfjs.PDFWorker.prototype.destroy=originalDestroy;});

// A complete PDF writer for deliberately small, uncompressed fixture pages.
// Correct object offsets and xref entries are parsed by the independent PDF.js engine.
function makePDF(pages,annotations=[],rotation=0){
  const objects=[null,'<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const kids=[];
  for(const lines of pages){
    const pageID=objects.length,streamID=pageID+1;kids.push(pageID+' 0 R');
    const escape=text=>text.replace(/[\\()]/g,'\\$&');
    const stream='BT /F1 1 Tf 2 TL 20 500 Td\n'+lines.map((line,i)=>(i?'T*\n':'')+'('+escape(line)+') Tj').join('\n')+'\nET\n';
    const refs=annotations.map((_,i)=>(streamID+1+i)+' 0 R').join(' ');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 3000 600] /Rotate '+rotation+' /Resources << /Font << /F1 3 0 R >> >> /Contents '+streamID+' 0 R'+(refs?' /Annots ['+refs+']':'')+' >>',
      '<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'endstream');
    objects.push(...annotations);
  }
  objects[2]='<< /Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+'] >>';
  let body='%PDF-1.7\n% TensorArchitect text fixture\n';const offsets=[0];
  for(let i=1;i<objects.length;i++){offsets.push(Buffer.byteLength(body));body+=i+' 0 obj\n'+objects[i]+'\nendobj\n';}
  const xref=Buffer.byteLength(body);
  body+='xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return new Uint8Array(Buffer.from(body));
}
const brief=()=>makePDF([
  ['Project brief','Keep west entrance.','Floor area 1200 m2.'],
  ['Level height 3.6 m.','Courtyard (open to sky) & planted.'],
]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('actual PDF.js extracts a two-page brief with page provenance and leaves source bytes intact',async()=>{
  assert.equal(pdfjs.version,'6.5.438');
  const original=brief(),padded=new Uint8Array(original.length+21);padded.fill(39);padded.set(original,7);
  const bytes=padded.subarray(7,7+original.length),before=sha(padded),initial=destroyed.length;
  const result=await readProjectPDFText(bytes,{sourceName:'actual-fixture.pdf'});
  assert.equal(result.method,'pdfjs-text-content');assert.equal(result.pageCount,2);assert.equal(result.sourceName,'actual-fixture.pdf');
  assert.equal(result.text,'【第 1 页】\nProject brief\nKeep west entrance.\nFloor area 1200 m2.\n\n【第 2 页】\nLevel height 3.6 m.\nCourtyard (open to sky) & planted.');
  assert.equal(bytes.byteLength,original.length);assert.equal(sha(padded),before);assert.deepEqual(bytes,original);
  assert.ok(result.limitations.some(note=>note.includes('OCR')));
  assert.ok(destroyed.length>initial);assert.ok(destroyed.slice(initial).every(worker=>worker.destroyed));
});

test('Buffer input is copied rather than sharing a Buffer.slice view with PDF.js',async()=>{
  const bytes=Buffer.from(brief()),before=sha(bytes),length=bytes.length;
  const result=await readProjectPDFText(bytes);
  assert.ok(result.text.includes('Keep west entrance.'));assert.equal(bytes.length,length);assert.equal(sha(bytes),before);
});

test('blank pages do not manufacture task text and mixed documents identify omitted text layers',async()=>{
  const empty=await readProjectPDFText(makePDF([[],[]]));
  assert.equal(empty.text,'');assert.equal(empty.pageCount,2);assert.ok(empty.limitations.some(note=>note.includes('第 1、2 页')));
  const mixed=await readProjectPDFText(makePDF([['Actual text'],[]]));
  assert.equal(mixed.text,'【第 1 页】\nActual text\n\n【第 2 页】');
  assert.ok(mixed.limitations.some(note=>note.includes('第 2 页没有')));
  const raster=await readProjectPDFText(new Uint8Array(fs.readFileSync(new URL('./fixtures/project-pdf/raster-only.pdf',import.meta.url))));
  assert.equal(raster.text,'');assert.equal(raster.pageCount,1);assert.ok(raster.limitations.some(note=>note.includes('OCR')));
});

test('actual encrypted PDF is rejected with a clear locked state, retaining original bytes',async()=>{
  const bytes=new Uint8Array(fs.readFileSync(new URL('./fixtures/project-pdf/brief-locked.pdf',import.meta.url))),before=sha(bytes),initial=destroyed.length;
  await assert.rejects(readProjectPDFText(bytes),error=>error.code==='pdf_locked'&&error.message.includes('密码'));
  assert.equal(sha(bytes),before);assert.ok(destroyed.slice(initial).every(worker=>worker.destroyed));
});

test('real page trees and streamed text enforce page and text budgets without returning partial briefs',async()=>{
  await assert.rejects(readProjectPDFText(makePDF(Array.from({length:101},()=>['One line']))),error=>error.code==='pdf_pages');
  const large=makePDF([Array.from({length:90},()=>('Text content '+'.'.repeat(1490)))]);
  assert.ok(large.byteLength<PROJECT_PDF_LIMITS.bytes);
  await assert.rejects(readProjectPDFText(large),error=>error.code==='pdf_text_limit');
  const after=await readProjectPDFText(brief());assert.equal(after.pageCount,2);
});

test('malformed, truncated and oversized files are rejected before any accepted text is returned',async()=>{
  const encoder=new TextEncoder();
  assert.throws(()=>validateProjectPDFBytes(encoder.encode('Renamed text file ending in .pdf')),error=>error.code==='pdf_format');
  assert.throws(()=>validateProjectPDFBytes(new Uint8Array(PROJECT_PDF_LIMITS.bytes+1)),error=>error.code==='pdf_size');
  await assert.rejects(readProjectPDFText(brief().subarray(0,200)),error=>error.code==='pdf_invalid');
  await assert.rejects(readProjectPDFText(encoder.encode('%PDF-1.7\nnot a PDF object tree\n%%EOF\n')),error=>error.code==='pdf_invalid');
});

test('bounded deadline and caller cancellation destroy the read and allow a later independent read',async()=>{
  const aborted=new AbortController();aborted.abort();
  await assert.rejects(readProjectPDFText(brief(),{signal:aborted.signal}),error=>error.code==='pdf_aborted');
  const active=new AbortController(),pending=readProjectPDFText(brief(),{signal:active.signal});
  queueMicrotask(()=>active.abort());await assert.rejects(pending,error=>error.code==='pdf_aborted');
  await assert.rejects(readProjectPDFText(makePDF(Array.from({length:100},()=>['Deadline workload'])),{timeoutMs:1}),error=>error.code==='pdf_timeout');
  await assert.rejects(readProjectPDFText(brief(),{timeoutMs:PROJECT_PDF_LIMITS.timeoutMs+1}),error=>error.code==='pdf_options');
  const result=await readProjectPDFText(brief());assert.ok(result.text.includes('Project brief'));
  assert.ok(destroyed.every(worker=>worker.destroyed));
});

test('physical page citations match real page text only and keep whole-brief limits intact',async()=>{
  const pages=Array.from({length:103},()=>['Typical unrelated page']);
  pages[102]=['Select layer','Select layer'];const bytes=makePDF(pages);
  const result=await verifyProjectPDFCitation(bytes,103,'Select   layer');
  assert.equal(result.matches,2);assert.equal(result.pageCount,103);
  await assert.rejects(readProjectPDFText(bytes),e=>e.code==='pdf_pages');
  for(const [page,quote,code] of [[102,'Select layer','pdf_quote'],[103,'【第 103 页】','pdf_quote'],[104,'layer','pdf_page'],[0,'layer','pdf_page']])
    await assert.rejects(verifyProjectPDFCitation(bytes,page,quote),e=>e.code===code);
});

test('review quotations bind to one visible markup object and leave the project brief text unchanged',async()=>{
  const note=(type,flags,contents)=>'<< /Type /Annot /Subtype /'+type+' /Rect [10 10 110 42] /F '+flags+' /Contents ('+contents+') >>';
  const bytes=makePDF([['Received request']],[
    note('FreeText',4,'Issued review from source'),note('Text',4,'Issued review from source'),
    note('Text',2,'Hidden text'),note('Square',4,'Graphic caption')
  ]);
  assert.ok(!(await readProjectPDFText(bytes)).text.includes('Issued review'));
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Issued review'),e=>e.code==='pdf_quote');
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Issued review',{source:'annotation'}),/多条批注/);
  for(const id of ['6R','7R']){
    const result=await verifyProjectPDFCitation(bytes,1,'Issued review',{source:'annotation',annotationId:id});
    assert.equal(result.annotationId,id);assert.equal(result.matches,1);
  }
  for(const quote of ['Hidden text','Graphic caption','Received request']){
    await assert.rejects(verifyProjectPDFCitation(bytes,1,quote,{source:'annotation'}),e=>e.code==='pdf_quote');
  }
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Issued',{source:'annotation',annotationId:'150R'}),e=>e.code==='pdf_quote');
});

test('a displayed page region distinguishes nearby connection identifiers on the same source page',async()=>{
  const bytes=makePDF([['Ledger type II','Ledger type I','Ledger type II']]);
  const firstLine=[0,16.60,20,16.78],secondLine=[0,16.90,20,17.10];
  assert.equal((await verifyProjectPDFCitation(bytes,1,'Ledger type II',{region:firstLine})).matches,1);
  const selected=await verifyProjectPDFCitation(bytes,1,'Ledger type I',{region:secondLine});
  assert.deepEqual(selected.region,secondLine);
  assert.equal(selected.matches,1);
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Ledger type I',{region:firstLine}),/未找到/);
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Ledger type II',{region:secondLine}),/未找到/);
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Ledger',{source:'annotation',region:firstLine}),/正文/);
  for(const region of [[0,0,101,100],[30,50,20,60],[0,0,1,NaN],[0,0,2]]){
    await assert.rejects(verifyProjectPDFCitation(bytes,1,'Ledger',{region}),/区域/);
  }
});

test('displayed page rotation is applied before checking percentage coordinates',async()=>{
  const bytes=makePDF([['Rotated detail']],[],90);
  assert.equal((await verifyProjectPDFCitation(bytes,1,'Rotated detail',{region:[83,0,84,2]})).matches,1);
  await assert.rejects(verifyProjectPDFCitation(bytes,1,'Rotated detail',{region:[0,16,1,18]}),/未找到/);
});
