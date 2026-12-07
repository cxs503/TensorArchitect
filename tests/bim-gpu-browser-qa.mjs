/** Real WebGL acceptance and bounded performance measurement. This exercises
 * actual Chromium readPixels/depth/stencil behavior, never a mocked GL API.
 * BIM_PLAYWRIGHT_MODULE and BIM_CHROMIUM_MODULE select the existing CI runtime.
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),output=path.join(root,'artifacts/bim-gpu');await mkdir(output,{recursive:true});
const startedAt=new Date().toISOString(),checks=[],errors=[],hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sources=['dist/bim-gpu-renderer.js','dist/bim-viewer.js','dist/building-viewer.js','tests/bim-gpu-browser-qa.mjs'];
const startingHashes=Object.fromEntries(await Promise.all(sources.map(async file=>[file,hash(await readFile(path.join(root,file)))])));
const playwright=await import(process.env.BIM_PLAYWRIGHT_MODULE||'playwright'),launch={headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']};
if(process.env.BIM_CHROMIUM_MODULE){const {default:chromium}=await import(process.env.BIM_CHROMIUM_MODULE);launch.executablePath=await chromium.executablePath();launch.args=chromium.args;}
const port=Number(process.env.BIM_GPU_QA_PORT||5199),base='http://127.0.0.1:'+port,server=spawn(process.execPath,['scripts/devserver.mjs','--host','127.0.0.1','--port',String(port)],{cwd:root,stdio:['ignore','pipe','pipe']});
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('GPU QA server timeout')),10000);server.stdout.once('data',()=>{clearTimeout(timer);resolve();});server.once('error',reject);server.once('exit',code=>{if(code)reject(new Error('GPU QA server exit '+code));});});
let browser,report;
const check=(name,details={})=>{checks.push({name,status:'passed',...details});console.log('PASS '+name);};
try{
  browser=await playwright.chromium.launch(launch);const page=await browser.newPage({viewport:{width:1280,height:900}});page.on('pageerror',error=>errors.push(error.message));
  // A blank same-origin harness isolates the renderer from unrelated UI edits.
  await page.goto(base+'/robots.txt');await page.evaluate(()=>{document.body.innerHTML='<canvas id="test" style="width:1000px;height:700px"></canvas>';document.body.style.margin='0';});
  const rendering=await page.evaluate(async()=>{
    const {BimGpuRenderer}=await import('/bim-gpu-renderer.js'),{rasterizeBuildingFaces}=await import('/building-viewer.js');
    const r=new BimGpuRenderer(),gl=r.gl;window.testRenderer=r;const debug=gl.getExtension('WEBGL_debug_renderer_info'),runtime={vendor:debug?gl.getParameter(debug.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),version:gl.getParameter(gl.VERSION),depthBits:gl.getParameter(gl.DEPTH_BITS),stencilBits:gl.getParameter(gl.STENCIL_BITS)};
    const face=(id,z,fill,alpha=1)=>({id,kind:'bim',fill,alpha,points:[[0,0,z],[2,0,z],[2,2,z],[0,2,z]]}),front=face('glass-front',2,'#00ff00',.5),back=face('glass-back',1,'#0000ff',.8),opaque=face('opaque',0,'#ff0000'),camera={width:400,height:300,yaw:0,pitch:Math.PI/2};
    function sample(faces){r.setFaces(faces);const frame=r.render(camera);gl.finish();const rgba=new Uint8Array(4);gl.readPixels(200,150,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);const hit=r.pick({x:200,y:150});return {rgba:[...rgba],hit,projection:frame.projectPoint};}
    const a=sample([back,opaque,front]),b=sample([front,back,opaque]);const cpuFaces=[back,opaque,front].map(f=>({...f,points:f.points.map(a.projection)})),cpu=rasterizeBuildingFaces(cpuFaces,400,300,{outlines:false}),offset=(150*400+200)*4;
    const opaqueFront=sample([front,face('opaque-near',3,'#ffff00'),back]);
    const depthPrecision=sample([face('thin-back',0,'#ff0000'),face('thin-front',.001,'#00ff00'),face('distant',-1000,'#0000ff')]);
    const before=r.diagnostics();r.render({...camera,yaw:.2,pan:{x:10,y:0}});r.render({...camera,selection:{id:'opaque-near'}});const after=r.diagnostics();
    return {runtime,alphaA:a.rgba,alphaB:b.rgba,cpu:[...cpu.data.slice(offset,offset+4)],alphaHit:a.hit,opaqueHit:opaqueFront.hit,opaquePixel:opaqueFront.rgba,depthPrecisionHit:depthPrecision.hit,depthPrecisionPixel:depthPrecision.rgba,uploadsBefore:before.uploadCount,uploadsAfter:after.uploadCount,error:gl.getError()};
  });
  assert.deepEqual(rendering.alphaA,rendering.alphaB);for(let i=0;i<4;i++)assert.ok(Math.abs(rendering.alphaA[i]-rendering.cpu[i])<=1);assert.equal(rendering.alphaHit.id,'glass-front');assert.equal(rendering.opaqueHit.id,'opaque-near');assert.deepEqual(rendering.opaquePixel,[255,255,0,255]);assert.equal(rendering.depthPrecisionHit.id,'thin-front');assert.deepEqual(rendering.depthPrecisionPixel,[0,255,0,255]);assert.equal(rendering.uploadsBefore,rendering.uploadsAfter);assert.equal(rendering.error,0);
  check('real GPU depth, order-independent nearest alpha, CPU colour agreement and ID picking',rendering);
  const architecture=await page.evaluate(async()=>{
    window.testRenderer.destroy();const {BimViewer}=await import('/bim-viewer.js'),{createAuthoringDemoProject,addAuthoringStairCore}=await import('/core/bim-authoring-commands.js'),{listBimObjects}=await import('/core/bim-model.js');
    const p=addAuthoringStairCore(createAuthoringDemoProject()),objects=listBimObjects(p),canvas=document.querySelector('#test'),selected=[];window.gpuViewer=new BimViewer(canvas,{onSelect:(kind,id)=>selected.push({kind,id})});const v=window.gpuViewer;v.setProject(p,{objects,levelId:p.levels[0].id});v.setMode('plan');v.setOptions({showSpaces:false});v.paint();
    window.viewerProject=p;window.viewerObjects=objects;window.selected=selected;
    const world=(x,y,z=1.2)=>[p.buildings[0].x+x,p.buildings[0].y+y,z],screen=q=>{const p=v.lastProjection.projectPoint(q);return{x:p.x/v.lastPixelScale,y:p.y/v.lastPixelScale};};
    const courtyard=screen(world(12,9)),wall=screen(world(4,1)),hit=v.pick3D(wall),voidHit=v.pick3D(courtyard),before=v.getRenderDiagnostics();
    v.yaw+=.2;v.zoom=1.1;v.pan={x:12,y:-6};v.paint();const after=v.getRenderDiagnostics();
    // A filter rebuild changes the GPU geometry once; a selection only changes uniforms.
    v.setOptions({filters:{category:'wall'}});v.paint();const filtered=v.getRenderDiagnostics();v.setProject(p,{objects,levelId:p.levels[0].id,selection:'A0-W0',filters:{category:'wall'}});v.paint();const selection=v.getRenderDiagnostics();
    v.setOptions({filters:{},showSpaces:false});v.zoom=1;v.pan={x:0,y:0};v.paint();const click=screen(world(4,1));
    return {hit,voidHit,before,after,filtered,selection,click,backend:canvas.dataset.renderer,objects:objects.length};
  });
  assert.equal(architecture.backend,'webgl');assert.equal(architecture.voidHit,null);assert.equal(architecture.hit.id,'A0-W0');assert.equal(architecture.before.uploadCount,architecture.after.uploadCount);assert.equal(architecture.before.geometryBuilds,architecture.after.geometryBuilds);assert.equal(architecture.filtered.uploadCount,architecture.after.uploadCount+1);assert.equal(architecture.selection.uploadCount,architecture.filtered.uploadCount);
  await page.mouse.click(architecture.click.x,architecture.click.y);assert.equal(await page.evaluate(()=>window.selected.at(-1)?.id),'A0-W0');
  await page.screenshot({path:path.join(output,'authored-plan-webgl.png')});check('actual courtyard void, wall cut picking, pointer controls and selective upload cache',architecture);
  const section=await page.evaluate(()=>{const v=window.gpuViewer;v.setMode('section');v.setOptions({section:{axis:'x',position:window.viewerProject.buildings[0].x+5}});v.paint();return {diagnostics:v.getRenderDiagnostics(),caps:v.viewCache.view.faces.filter(f=>f.meshKind==='section-cap').length,allClipped:v.viewCache.view.faces.filter(f=>f.kind!=='site').every(f=>f.points.every(p=>p[0]<=window.viewerProject.buildings[0].x+5+1e-8)),error:v.gpuRenderer.gl.getError()};});
  assert.ok(section.caps>0);assert.equal(section.allClipped,true);assert.equal(section.error,0);await page.screenshot({path:path.join(output,'authored-section-webgl.png')});check('actual authored wall, floor and stair clipped section with model-derived caps',section);
  const contextLoss=await page.evaluate(async()=>{const v=window.gpuViewer,extension=v.gpuRenderer.gl.getExtension('WEBGL_lose_context');if(!extension)throw new Error('Context-loss extension unavailable');extension.loseContext();for(let i=0;i<20&&v.activeRenderer!=='cpu';i++)await new Promise(r=>setTimeout(r,25));return v.getRenderDiagnostics();});assert.equal(contextLoss.backend,'cpu');assert.match(contextLoss.fallbackReason,/context lost/);check('context loss automatically falls back to the deterministic CPU renderer',contextLoss);
  const performance=await page.evaluate(async()=>{
    window.gpuViewer.destroy();const {BimGpuRenderer}=await import('/bim-gpu-renderer.js'),r=new BimGpuRenderer(),faces=[],started=performance.now();
    // 20,000 regular hexagonal prisms: 6 quad sides + 2 hexagonal caps,
    // exactly 20 triangles per object. No imported element cap is raised.
    for(let i=0;i<20000;i++){const x=(i%200)*3,y=Math.floor(i/200)*3,z=(i%7)*.05,low=Array.from({length:6},(_,k)=>[x+Math.cos(k*Math.PI/3),y+Math.sin(k*Math.PI/3),z]),high=low.map(p=>[p[0],p[1],z+1]),meta={id:'REF-'+i,kind:'bim',fill:'#adbca2',alpha:1};faces.push({...meta,points:low},{...meta,points:high});for(let k=0;k<6;k++)faces.push({...meta,points:[low[k],low[(k+1)%6],high[(k+1)%6],high[k]]});}
    const buildMs=performance.now()-started,uploadStart=performance.now();r.setFaces(faces);const prepareAndUploadSubmitMs=performance.now()-uploadStart,samples=[],camera={width:1000,height:700,yaw:-.6,pitch:.8};
    // Chromium may defer WebGL commands beyond a JS gl.finish call. A synchronous
    // pixel read is the measured completion barrier; it includes actual work.
    const pixel=new Uint8Array(4),complete=()=>r.gl.readPixels(500,350,1,1,r.gl.RGBA,r.gl.UNSIGNED_BYTE,pixel);
    const initial=performance.now();r.render(camera);complete();const firstCompletedFrameMs=performance.now()-initial;
    for(let i=0;i<8;i++){const start=performance.now();r.render({...camera,yaw:camera.yaw+i*.025,pan:{x:i,y:0}});complete();samples.push(performance.now()-start);}
    const projection=r.render({...camera,yaw:0,pitch:Math.PI/2});complete();const target=projection.projectPoint([.1,.1,1]),pickStart=performance.now(),hit=r.pick(target),pickMs=performance.now()-pickStart,stats=r.diagnostics();
    document.body.innerHTML='';r.canvas.style.width='1000px';r.canvas.style.height='700px';document.body.append(r.canvas);const heap=performance.memory?{usedJSHeapSize:performance.memory.usedJSHeapSize,totalJSHeapSize:performance.memory.totalJSHeapSize,jsHeapSizeLimit:performance.memory.jsHeapSizeLimit}:null;window.largeRenderer=r;return {objects:20000,sourceFaces:faces.length,triangles:stats.triangles,buildMs,prepareAndUploadSubmitMs,firstCompletedFrameMs,completedFrameMs:samples,frameCompletionBarrier:'synchronous 1-pixel readPixels',pickMs,hit,stats,heap,error:r.gl.getError()};
  });
  assert.equal(performance.triangles,400000);assert.equal(performance.stats.objects,20000);assert.equal(performance.stats.uploadCount,1);assert.equal(performance.stats.geometryUploadBytes,48000000);assert.equal(performance.stats.outlines,false);assert.equal(performance.hit.id,'REF-0');assert.equal(performance.error,0);await page.screenshot({path:path.join(output,'reference-20000-webgl.png')});check('measured 20,000 semantic objects and 400,000 triangles without reupload on camera changes',performance);
  assert.deepEqual(errors,[]);for(const file of sources)assert.equal(hash(await readFile(path.join(root,file))),startingHashes[file],'Source changed during GPU acceptance: '+file);
  report={schemaVersion:1,status:'passed',startedAt,completedAt:new Date().toISOString(),browser:await browser.version(),runtime:rendering.runtime,sourceHashes:startingHashes,checks,pageErrors:errors,limitations:['Timing is the measured headless Chromium / SwiftShader environment and is not a hardware GPU or mobile performance promise.','Frame samples use synchronous readPixels as the completion barrier; CPU submission time and gl.finish calls alone did not reliably measure completed rendering in this browser.','Reported JS heap is a Chromium snapshot; GPU buffer bytes are exact typed buffer allocations, not measured total device VRAM.','Transparent composition intentionally shows only the nearest transparent surface, matching the deterministic CPU renderer.','Per-face outlines are disabled above 50,000 triangles; geometry and semantic picking are retained.','The software fallback is verified on the authored fixture, not benchmarked for 400,000 triangles.']};
  await writeFile(path.join(root,'docs/bim-gpu-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:'passed',checks:checks.length,report:'docs/bim-gpu-validation.json'}));
}finally{await browser?.close();server.kill();}
