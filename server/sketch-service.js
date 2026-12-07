/** Bounded source image intake. Same-origin/identity/quota gates wrap this service.
 * Images are data only. Source bytes are hashed before exactly one vision call.
 */
import {SKETCH_MAX_IMAGE_BYTES,SKETCH_CANDIDATE_FORMAT,SKETCH_INTAKE_VERSION,normalizeSketchCandidate,sketchSHA256} from '../dist/core/sketch-intake.js';
import {inspectMissionImage} from './mission-image-evidence.js';
import {callSketchVision,sketchVisionConfiguration,SketchServiceError,SKETCH_VISION_SCHEMA,SKETCH_VISION_TIMEOUT_MS} from './sketch-model.js';
export {SketchServiceError} from './sketch-model.js';
export const SKETCH_MAX_REQUEST_BYTES=1024*1024;
const response=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
function fields(v,allowed,label){if(!v||typeof v!=='object'||Array.isArray(v))throw new SketchServiceError('invalid_input',label+'须为 JSON 对象。');for(const k of Object.keys(v))if(!allowed.includes(k))throw new SketchServiceError('invalid_input',label+'含未知字段 '+k+'。');}
function text(v,label,max){if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))throw new SketchServiceError('invalid_input',label+'无效。');return v.trim();}
async function readJSON(request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))throw new SketchServiceError('json_required','草图识别请求须为 JSON。',415);
  if(Number(request.headers.get('content-length'))>SKETCH_MAX_REQUEST_BYTES)throw new SketchServiceError('request_too_large','草图识别请求超过 1 MiB。',413);
  const reader=request.body?.getReader();if(!reader)throw new SketchServiceError('body_required','请求内容为空。');const chunks=[];let n=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>SKETCH_MAX_REQUEST_BYTES){await reader.cancel();throw new SketchServiceError('request_too_large','草图识别请求超过 1 MiB。',413);}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new SketchServiceError('invalid_json','请求不是有效 UTF-8 JSON。');}
}

export function sketchServiceStatus(env={}){
  const vision=sketchVisionConfiguration(env);
  return {version:SKETCH_INTAKE_VERSION,configured:vision.configured,vision,capabilities:{imageRecognition:vision.configured,manualTracing:true,dxfLineImport:true,confirmedScaleRequired:true,engineeringApproved:false},limits:{maxImageBytes:SKETCH_MAX_IMAGE_BYTES,maxRequestBytes:SKETCH_MAX_REQUEST_BYTES,maxImageDimension:4096},message:vision.reason??'视觉识别仅返回待审阅的像素候选；比例与工程尺寸须另行确认。'};
}

export async function validateSketchImage(input){
  fields(input,['name','mime','base64','sha256','originalSHA256'],'图像');
  const name=text(input.name,'图像名称',240);if(!name)throw new SketchServiceError('invalid_input','图像名称不能为空。');
  if(!['image/png','image/jpeg'].includes(input.mime))throw new SketchServiceError('image_type','仅支持 PNG 或 JPEG 图像，不接收 URL、SVG 或可执行内容。',415);
  if(typeof input.base64!=='string'||!input.base64.length||input.base64.length>Math.ceil(SKETCH_MAX_IMAGE_BYTES/3)*4||input.base64.length%4!==0||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.base64))throw new SketchServiceError('image_encoding','图像须为不超过 512 KiB 的纯 Base64 数据。',413);
  let binary;try{binary=atob(input.base64);}catch{throw new SketchServiceError('image_encoding','图像 Base64 无效。');}
  if(binary.length>SKETCH_MAX_IMAGE_BYTES)throw new SketchServiceError('image_too_large','图像超过 512 KiB，请缩放或压缩后再识别。',413);
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));let dimensions;
  try{dimensions=inspectMissionImage(bytes,input.mime);}catch{throw new SketchServiceError('invalid_image','图像内容、MIME 或尺寸校验失败；仅接受完整 PNG/JPEG，单边不超过 4096。',422);}
  const actual=await sketchSHA256(bytes);if(typeof input.sha256!=='string'||input.sha256!==actual)throw new SketchServiceError('image_hash_mismatch','上传图像摘要与实际字节不一致，请重新选择文件。',422);
  if(input.originalSHA256!==undefined&&(typeof input.originalSHA256!=='string'||!/^[a-f0-9]{64}$/.test(input.originalSHA256)))throw new SketchServiceError('invalid_input','原始图像摘要格式无效。');
  return {source:{name,mime:input.mime,sha256:actual,...(input.originalSHA256?{originalSHA256:input.originalSHA256}:{}),width:dimensions.width,height:dimensions.height,units:'px'},base64:input.base64};
}

/** Recheck the exact small JSON schema locally; provider guided JSON is not evidence. */
function validateVisionSchema(value,schema,path='candidate'){
  const fail=message=>{throw new SketchServiceError('invalid_vision_candidate',path+' '+message,422);};
  const actual=Array.isArray(value)?'array':value===null?'null':typeof value;
  if(actual!==schema.type)fail('类型与候选合同不符。');
  if(schema.enum&&!schema.enum.includes(value))fail('不在允许值中。');
  if(actual==='object'){
    for(const key of schema.required??[])if(!Object.hasOwn(value,key))fail('缺少字段 '+key+'。');
    for(const [key,item]of Object.entries(value)){if(!Object.hasOwn(schema.properties??{},key))fail('包含未定义字段。');validateVisionSchema(item,schema.properties[key],path+'.'+key);}
  }else if(actual==='array'){
    if(value.length<(schema.minItems??0)||value.length>(schema.maxItems??1000))fail('条目数量不符合合同。');
    value.forEach((item,index)=>validateVisionSchema(item,schema.items,path+'['+index+']'));
  }else if(actual==='string'){
    if(value.length<(schema.minLength??0)||value.length>(schema.maxLength??2000))fail('文本长度不符合合同。');
  }else if(actual==='number'&&(!Number.isFinite(value)||schema.minimum!==undefined&&value<schema.minimum||schema.maximum!==undefined&&value>schema.maximum||schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum))fail('数值不符合合同。');
}

function bindVisionCandidate(value,source,run){
  validateVisionSchema(value,SKETCH_VISION_SCHEMA);
  try{fields(value,['status','walls','spaces','openings','outline','observations'],'视觉候选');}catch{throw new SketchServiceError('invalid_vision_candidate','视觉候选对象或字段无效，未接受未定义内容。',422);}
  for(const field of ['status','walls','spaces','openings','outline','observations'])if(!Object.hasOwn(value,field))throw new SketchServiceError('invalid_vision_candidate','视觉候选缺少字段 '+field+'。',422);
  if(!['candidate','unreadable','not-a-plan'].includes(value.status))throw new SketchServiceError('invalid_vision_candidate','视觉候选缺少有效状态。',422);
  if(!Array.isArray(value.observations)||value.observations.length>12)throw new SketchServiceError('invalid_vision_candidate','视觉观察列表无效。',422);
  const diagnostics=value.observations.map((v,i)=>({code:'vision-observation-'+(i+1),message:text(v,'视觉观察',500)||'此项没有可确认内容。'}));
  if(value.status!=='candidate'&&['walls','spaces','openings','outline'].some(k=>!Array.isArray(value[k])||value[k].length))throw new SketchServiceError('invalid_vision_candidate','拒识结果不应包含生成几何。',422);
  if(value.status==='candidate'&&(!Array.isArray(value.walls)||!value.walls.length))throw new SketchServiceError('invalid_vision_candidate','没有识别到可核对的墙线；未生成替代模板。',422);
  if(value.status!=='candidate')diagnostics.push({code:value.status,message:value.status==='not-a-plan'?'源图未识别为平面草图；可以选择平面图或在底图上手工描线。':'源图内容无法可靠辨认；请换清晰图片或手工描线。'});
  try{return normalizeSketchCandidate({format:SKETCH_CANDIDATE_FORMAT,version:1,source,coordinates:'image-pixels-top-left',walls:value.walls,spaces:value.spaces,openings:value.openings,outline:value.outline,diagnostics,recognition:{status:value.status,executed:true,provider:run.provider,model:run.model,...(run.requestId?{requestId:run.requestId}:{}),sourceSHA256:source.sha256}});}
  catch(error){throw new SketchServiceError('invalid_vision_candidate','视觉候选未通过几何／字段校验：'+String(error.message).slice(0,600),422);}
}

export async function handleSketchRequest(request,env={},ctx={},options={}){
  let run=null;
  try{
    const url=new URL(request.url),path=url.pathname.replace(/\/$/,'');
    if(path==='/api/sketch/status'&&request.method==='GET')return response(sketchServiceStatus(env));
    if(path!=='/api/sketch/recognize')throw new SketchServiceError('not_found','草图接口不存在。',404);
    if(request.method!=='POST')throw new SketchServiceError('method_not_allowed','草图识别需要 POST 请求。',405);
    const origin=request.headers.get('origin');if(origin&&origin!==url.origin||request.headers.get('sec-fetch-site')==='cross-site')throw new SketchServiceError('origin_rejected','请在当前工作台提交草图。',403);
    const input=await readJSON(request);fields(input,['image','brief'],'请求');
    const brief=input.brief===undefined?'':text(input.brief,'补充说明',2000),image=await validateSketchImage(input.image);
    const config=sketchVisionConfiguration(env);if(!config.configured)throw new SketchServiceError('vision_unconfigured',config.reason,503);
    run={id:crypto.randomUUID(),provider:config.provider,model:config.model,startedAt:new Date().toISOString(),completedAt:null,submitted:true,executed:null,sourceSHA256:image.source.sha256,originalSHA256:image.source.originalSHA256??null,originalSHA256Verified:false,status:'running',engineeringApproved:false};
    const result=await callSketchVision(env,{...image,brief,signal:request.signal,timeoutMs:options.timeoutMs??SKETCH_VISION_TIMEOUT_MS},{run:options.run});
    Object.assign(run,{executed:true,completedAt:new Date().toISOString(),requestId:result.requestId,usage:result.usage,status:'completed'});
    const candidate=bindVisionCandidate(result.value,image.source,run);run.outputSHA256=await sketchSHA256(JSON.stringify(candidate));
    return response({candidate,run});
  }catch(error){
    if(run){run.completedAt=new Date().toISOString();run.status='failed';}
    const known=error instanceof SketchServiceError;
    return response({error:{code:known?error.code:'sketch_service_error',message:known?error.message:'草图服务暂时不可用；当前模型未修改。'},...(run?{run}:{})},known?error.status:503);
  }
}
