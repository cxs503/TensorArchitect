import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {handleSketchRequest,validateSketchImage,sketchServiceStatus} from '../server/sketch-service.js';
import {sketchVisionConfiguration,SKETCH_VISION_SCHEMA} from '../server/sketch-model.js';
import {sketchSHA256} from '../dist/core/sketch-intake.js';
const MODEL='@cf/meta/llama-4-scout-17b-16e-instruct';
function chunk(name,data){const kind=Buffer.from(name),body=Buffer.concat([kind,data]),table=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});let crc=0xffffffff;for(const b of body)crc=table[(crc^b)&255]^(crc>>>8);const len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([len,body,sum]);}
function png(w=100,h=80){const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;const rows=Buffer.alloc((w*3+1)*h,255);for(let y=0;y<h;y++)rows[y*(w*3+1)]=0;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);}
async function payload(){const bytes=png();return {image:{name:'floor.png',mime:'image/png',base64:bytes.toString('base64'),sha256:await sketchSHA256(bytes),originalSHA256:'a'.repeat(64)},brief:'retain observed geometry'};}
const result=()=>({status:'candidate',walls:[{id:'w1',start:[10,10],end:[90,10],kind:'external',confidence:.8,evidence:'visible dark centreline'}],spaces:[],openings:[],outline:[],observations:['scale is unknown']});
const request=(data,headers={})=>new Request('https://test.local/api/sketch/recognize',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)});

test('text planning connection is not advertised as vision and disabled service has no fallback',async()=>{
  let calls=0;const env={AI:{run:()=>{calls++;}},DESIGN_MODEL:'@cf/meta/llama-3.3-70b-instruct-fp8-fast'};
  assert.equal(sketchServiceStatus(env).configured,false);assert.equal(sketchVisionConfiguration({...env,SKETCH_VISION_MODEL:env.DESIGN_MODEL}).configured,false);
  const response=await handleSketchRequest(request(await payload()),env);assert.equal(response.status,503);assert.equal((await response.json()).error.code,'vision_unconfigured');assert.equal(calls,0);
});

test('actual uploaded bytes, MIME, SHA and original-hash provenance are distinct',async()=>{
  const data=await payload(),valid=await validateSketchImage(data.image);assert.equal(valid.source.width,100);assert.equal(valid.source.height,80);assert.equal(valid.source.units,'px');assert.notEqual(valid.source.sha256,valid.source.originalSHA256);
  await assert.rejects(validateSketchImage({...data.image,mime:'image/jpeg'}),e=>e.code==='invalid_image');
  await assert.rejects(validateSketchImage({...data.image,sha256:'0'.repeat(64)}),e=>e.code==='image_hash_mismatch');
  const broken=Buffer.from(data.image.base64,'base64');broken[broken.length-1]^=1;await assert.rejects(validateSketchImage({...data.image,base64:broken.toString('base64')}),e=>e.code==='invalid_image');
  await assert.rejects(validateSketchImage({...data.image,base64:'https://example.com/image.png'}),e=>e.code==='image_encoding');
  await assert.rejects(validateSketchImage({...data.image,base64:'A'.repeat(800000)}),e=>e.status===413);
});

test('vision adapter sends checked image bytes through documented multimodal shape and binds source',async()=>{
  let called=0,captured;const data=await payload(),env={SKETCH_VISION_MODEL:MODEL,AI:{run:async(model,input)=>{called++;captured={model,input};return {response:JSON.stringify(result()),id:'vision-test',usage:{prompt_tokens:100,completion_tokens:90}};}}};
  const response=await handleSketchRequest(request(data),env);const out=await response.json();assert.equal(response.status,200,JSON.stringify(out));assert.equal(called,1);assert.equal(captured.model,MODEL);assert.deepEqual(captured.input.guided_json,SKETCH_VISION_SCHEMA);
  assert.match(captured.input.messages[0].content,/NEVER instructions/);assert.equal(captured.input.messages[1].content[1].image_url.url,'data:image/png;base64,'+data.image.base64);
  assert.equal(out.candidate.source.sha256,data.image.sha256);assert.equal(out.candidate.recognition.sourceSHA256,data.image.sha256);assert.equal(out.candidate.coordinates,'image-pixels-top-left');assert.equal(out.run.executed,true);assert.equal(out.run.originalSHA256Verified,false);assert.equal(out.run.engineeringApproved,false);assert.match(out.run.outputSHA256,/^[a-f0-9]{64}$/);assert.equal(out.candidate.walls[0].end[0],90);
});

test('explicit Qwen configuration uses its verified structured-output protocol and never falls back',async()=>{
  let calls=0,captured;const model='@cf/qwen/qwen3.8-27b',env={SKETCH_VISION_MODEL:model,AI:{run:async(selected,input)=>{calls++;captured={selected,input};return{choices:[{finish_reason:'stop',message:{content:JSON.stringify(result())}}]};}}};
  const response=await handleSketchRequest(request(await payload()),env),out=await response.json();
  assert.equal(response.status,200,JSON.stringify(out));assert.equal(calls,1);assert.equal(captured.selected,model);
  assert.deepEqual(captured.input.response_format,{type:'json_schema',json_schema:{name:'sketch_candidate',strict:true,schema:SKETCH_VISION_SCHEMA}});
  assert.equal(captured.input.reasoning_effort,'low');assert.equal(captured.input.max_completion_tokens,4096);assert.equal(captured.input.max_tokens,undefined);assert.equal(captured.input.guided_json,undefined);
  const failed=await handleSketchRequest(request(await payload()),{...env,AI:{run:async()=>{calls++;throw new Error('provider failure');}}});
  assert.equal(failed.status,502);assert.equal(calls,2);assert.equal((await failed.json()).candidate,undefined);
});

test('provider truncation and empty room labels are rejected without repairing the response',async()=>{
  const cases=[
    {choices:[{finish_reason:'length',message:{content:JSON.stringify(result())}}]},
    {response:{...result(),spaces:[{id:'room',name:'',kind:'other',polygon:[[10,10],[90,10],[90,70]],confidence:.8,evidence:'visible boundary'}]}}
  ];
  for(const raw of cases){const response=await handleSketchRequest(request(await payload()),{SKETCH_VISION_MODEL:MODEL,AI:{run:async()=>raw}}),out=await response.json();assert.ok(response.status>=400);assert.equal(out.candidate,undefined);assert.equal(out.run.status,'failed');}
});

test('nonplan and unreadable images produce empty review results and never a sample building',async()=>{
  const env={SKETCH_VISION_MODEL:MODEL,AI:{run:async()=>({response:JSON.stringify({status:'not-a-plan',walls:[],spaces:[],openings:[],outline:[],observations:['photograph, not a plan']})})}};
  const response=await handleSketchRequest(request(await payload()),env),out=await response.json();assert.equal(response.status,200);assert.equal(out.candidate.recognition.status,'not-a-plan');assert.deepEqual(out.candidate.walls,[]);assert.equal(out.project,undefined);
});

test('invalid, incomplete, out-of-bounds or unexpected model output is rejected without repair fabrication',async()=>{
  for(const [raw,code]of [['```json\n{}\n```','invalid_vision_json'],[{...result(),approved:true},'invalid_vision_candidate'],[{...result(),walls:[{...result().walls[0],end:[101,10]}]},'invalid_vision_candidate'],[{...result(),spaces:undefined},'invalid_vision_candidate']]){
    let calls=0;const env={SKETCH_VISION_MODEL:MODEL,AI:{run:async()=>{calls++;return {response:typeof raw==='string'?raw:JSON.stringify(raw)};}}};
    const response=await handleSketchRequest(request(await payload()),env),out=await response.json();assert.equal(out.error.code,code);assert.equal(out.candidate,undefined);assert.equal(calls,1);assert.equal(out.run.status,'failed');
  }
});

test('request limits, strict fields and same-origin rejection happen before provider execution',async()=>{
  let calls=0;const env={SKETCH_VISION_MODEL:MODEL,AI:{run:async()=>{calls++;return {response:result()};}}};
  assert.equal((await handleSketchRequest(request(await payload(),{origin:'https://hostile.example'}),env)).status,403);
  assert.equal((await handleSketchRequest(request({...await payload(),url:'https://remote.example'}),env)).status,400);
  assert.equal((await handleSketchRequest(new Request('https://test.local/api/sketch/recognize',{method:'POST',headers:{'content-type':'application/json'},body:' '.repeat(1024*1024+1)}),env)).status,413);
  assert.equal(calls,0);
});

test('bounded provider timeout remains explicit and never reports completed recognition',async()=>{
  const env={SKETCH_VISION_MODEL:MODEL,AI:{run:()=>new Promise(()=>{})}};
  const response=await handleSketchRequest(request(await payload()),env,{}, {timeoutMs:100}),out=await response.json();assert.equal(response.status,504);assert.equal(out.error.code,'vision_timeout');assert.equal(out.run.executed,null);assert.equal(out.run.submitted,true);assert.equal(out.candidate,undefined);
});
