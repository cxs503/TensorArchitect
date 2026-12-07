import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSketchPDFBytes,sketchPDFRasterSize,SKETCH_MAX_PDF_BYTES} from '../dist/core/sketch-pdf.js';

test('PDF intake inspects bytes and bounds the local document before invoking the renderer',()=>{
  const bytes=new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
  assert.equal(validateSketchPDFBytes(bytes).bytes,bytes.length);
  assert.throws(()=>validateSketchPDFBytes(new TextEncoder().encode('not a PDF despite its filename.pdf')),/不是支持的 PDF/);
  assert.throws(()=>validateSketchPDFBytes(new Uint8Array(SKETCH_MAX_PDF_BYTES+1)),/20 MiB/);
});

test('PDF raster size preserves rotated or landscape proportions within the vision pixel budget',()=>{
  assert.deepEqual(sketchPDFRasterSize(842,595),{width:2048,height:1448,scale:2048/842});
  const portrait=sketchPDFRasterSize(595,842);assert.equal(portrait.height,2048);assert.equal(portrait.width,1448);
  assert.throws(()=>sketchPDFRasterSize(Infinity,800));
  assert.throws(()=>sketchPDFRasterSize(1,50000),/狭长/);
});
