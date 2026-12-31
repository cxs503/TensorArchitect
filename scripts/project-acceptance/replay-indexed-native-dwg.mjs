// Actual local LibreDWG WASM replay; not CAD application or print acceptance.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
import {inspectNativeDwgDXF,nativeDwgSHA256} from '../../dist/core/native-dwg.js';
const output=process.argv[2];
if(!output)throw new Error('usage: node replay-indexed-native-dwg.mjs NEW_OUTPUT_DIR [candidate-font-basename.ttf]');
const font=process.argv[3];
if(font&&!/^[A-Za-z0-9_.-]+\.ttf$/i.test(font))throw new Error('explicit TTF basename required');
await mkdir(output,{recursive:false});
const worker=new URL('../../dist/native-dwg-worker.js',import.meta.url),vendor=new URL('../../dist/vendor/native-dwg/',import.meta.url);
// Node host supplies only file-backed worker messaging and fetch; the production
// worker, normalization, real WASM conversion, readback and checks are unmodified.
let seq=0;
const previousFetch=globalThis.fetch,previousSelf=globalThis.self;
async function convert(name,bytes){
 const n=++seq;let response;
 globalThis.fetch=async url=>{const u=new URL(url);assert.ok(u.href===new URL('PROVENANCE.json',vendor).href||u.href===new URL('native-dwg-engine.wasm',vendor).href);return new Response(await readFile(u));};
 globalThis.self={postMessage:value=>{assert.equal(response,undefined);response=value;},close(){}};
 try{await import(worker.href+'?replay='+n);await self.onmessage({data:{id:String(n),method:'convert',name,bytes}});assert.ok(response);return response;}
 finally{globalThis.fetch=previousFetch;globalThis.self=previousSelf;}
}
const enc=new TextEncoder(),dec=new TextDecoder();
function candidate(text,font){
 const marker='\n3\ntxt\n4\n\n';assert.equal(text.split(marker).length,2,'expected one legacy text style');
 const modified=text.replace(marker,'\n3\n'+font+'\n4\n\n');
 const before=inspectNativeDwgDXF(enc.encode(text)),after=inspectNativeDwgDXF(enc.encode(modified));
 assert.deepEqual(after.records,before.records);assert.deepEqual(after.layers,before.layers);assert.deepEqual(after.linetypes,before.linetypes);
 assert.deepEqual(after.styles,before.styles.map(s=>s.name==='STANDARD'?{...s,font}:s));
 return modified;
}
const results=[],only=process.argv[4];
if(only&&! ['residential','office'].includes(only))throw new Error('invalid fixture selection');
for(const f of [{kind:'residential',name:'合成住宅',floorCount:1,width:28,depth:18},{kind:'office',name:'合成办公',floorCount:2,width:36,depth:24}]){
 if(only&&f.kind!==only)continue;
 const {kind,...options}=f,p=createBuildingProject(options);
 // Explicit synthetic residential use and room labels, not inferred client data.
 if(kind==='residential'){p.brief.use='residential';for(const room of p.spaces)if(room.kind==='office'){room.kind='residential';room.name='居住空间 '+room.id;}for(const item of p.program)if(item.kind==='office'){item.kind='residential';item.name='居住空间';}}
 const original=normalizeBuildingProject(p),originalText=JSON.stringify(original),changed=structuredClone(original);
 const opening=changed.openings.find(o=>o.kind==='window');assert.ok(opening);opening.width*=.8;changed.revision++;
 const revisions=[original,normalizeBuildingProject(changed)];
 for(const [i,project] of revisions.entries()){
  const drawing=createBimDrawingSet(project,{allowEmptyViews:true}),sheet=drawing.sheets.find(s=>s.view.kind==='plan'&&s.view.levelId===project.levels[0].id);assert.ok(sheet);
  const raw=drawing.files.find(x=>x.name===sheet.dxf).content,rawSHA=await nativeDwgSHA256(raw),source=inspectNativeDwgDXF(enc.encode(raw));
  for(const [mode,text] of [['original',raw],...(font?[['font-candidate',candidate(raw,font)]]:[])]){
   const stem=`${kind}-${i}-${mode}`,bytes=enc.encode(text),result=await convert(stem+'.dxf',bytes);
   const row={kind,revision:project.revision,mode,sourceSHA256:await nativeDwgSHA256(bytes),originalSHA256:rawSHA,entityCount:source.entityCount,ok:result.ok};
   if(result.ok){assert.equal(result.report.comparison.passed,true);assert.equal(dec.decode(result.dwg.subarray(0,6)),'AC1032');await writeFile(join(output,stem+'.dwg'),result.dwg);await writeFile(join(output,stem+'-readback.dxf'),result.readback);row.report=result.report;}
   else row.error=result.error;
   await writeFile(join(output,stem+'.dxf'),bytes);results.push(row);await writeFile(join(output,'receipt.json'),JSON.stringify({targetClientVerified:false,physicalPrintVerified:false,formalApproval:false,fontCandidate:font??null,results},null,2));console.log(JSON.stringify({kind,revision:row.revision,mode,ok:row.ok,entityCount:row.entityCount,error:row.error}));
  }
  assert.equal(await nativeDwgSHA256(raw),rawSHA);
 }
 assert.equal(JSON.stringify(original),originalText);
}
await writeFile(join(output,'receipt.json'),JSON.stringify({targetClientVerified:false,physicalPrintVerified:false,formalApproval:false,fontCandidate:font??null,results},null,2));
if(results.some(r=>!r.ok))process.exitCode=1;
