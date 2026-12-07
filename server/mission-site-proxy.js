/** Same-origin proxy. Owner scopes are derived from trusted gateway identity,
 * never copied from browser-supplied owner fields or authorization headers. */
import {isPublicVisitorIdentity} from './public-visitor-budget.js';
const SITE_ID = 'appgprj_6b144e0eb6808191be5035dbda0487bb';
const REQUEST_LIMIT = 2 * 1024 * 1024;
const RESPONSE_LIMIT = 16 * 1024 * 1024;
const route = /^\/api\/missions(?:\/(status|[A-Za-z0-9][A-Za-z0-9_.:-]{0,159})(?:\/(control|feedback|select|artifacts)(?:\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,259}))?)?)?$/;
const json = (value, status = 200) => Response.json(value, {status, headers: {'cache-control':'no-store','x-content-type-options':'nosniff'}});
const error = (status, code, message) => json({error:{code,message}}, status);
async function bytes(stream, limit, signal) {
  if (!stream) return new Uint8Array();
  const reader=stream.getReader(), chunks=[]; let size=0;
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  try { for (;;) {
    if(signal?.aborted)throw new Error('aborted');
    const result=await reader.read(); if(result.done)break;
    size+=result.value.byteLength;
    if(size>limit){await reader.cancel();throw new Error('limit');}
    chunks.push(result.value);
  }} finally {signal?.removeEventListener('abort',cancel);reader.releaseLock();}
  const output=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.length;}
  return output;
}
function configuration(env, publicVisitor) {
  // Public sessions must never inherit the private/Sites service credential.
  const token=publicVisitor?env.MISSION_PUBLIC_GATEWAY_TOKEN:env.MISSION_GATEWAY_TOKEN;
  if(typeof token!=='string'||token.length<32||token.length>512)return null;
  if(env.MISSION_GATEWAY?.fetch)return {origin:'https://mission-gateway.internal',service:env.MISSION_GATEWAY,token};
  try{const url=new URL(env.MISSION_GATEWAY_URL);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;return {origin:url.origin,token};}catch{return null;}
}
export async function missionOwnerScope(userId) {
  const value=new TextEncoder().encode(SITE_ID+'\n'+userId);
  const digest=await crypto.subtle.digest('SHA-256',value);
  return (isPublicVisitorIdentity(userId)?'public:':'site:')+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export function createMissionSiteProxy({fetchImpl=(...args)=>fetch(...args),timeoutMs=30000}={}) {
  return async (request,env={})=>{
    const url=new URL(request.url);let decodedPath;
    try{decodedPath=url.pathname.split('/').map(segment=>{const decoded=decodeURIComponent(segment);if(decoded.includes('/')||decoded.includes('\\'))throw new Error('segment');return decoded;}).join('/');}catch{return error(404,'NOT_FOUND','未知设计任务接口。');}
    const match=route.exec(decodedPath);
    if(!match)return error(404,'NOT_FOUND','未知设计任务接口。');
    const [,id,action,artifact]=match,isStatus=id==='status'&&!action;
    const allowed=artifact?'GET':action==='artifacts'?'GET':action?'POST':id?'GET':null;
    if((allowed&&request.method!==allowed)||(!allowed&&!['GET','POST'].includes(request.method))||artifact&&action!=='artifacts'||id==='status'&&action)return error(405,'METHOD_NOT_ALLOWED','任务接口不支持此请求方法。');
    const origin=request.headers.get('origin');
    if(origin&&origin!==url.origin||request.headers.get('sec-fetch-site')==='cross-site')return error(403,'ORIGIN_REJECTED','请在当前工作台访问设计任务。');
    const user=request.headers.get('oai-authenticated-user-id');
    if((!user||user.length>512||/[\u0000-\u001f\u007f]/.test(user))&&!isStatus)return error(401,'AUTHENTICATION_REQUIRED','请登录后创建和查看持续设计任务。');
    if(user?.startsWith('public-visitor:')&&!isPublicVisitorIdentity(user))return error(401,'AUTHENTICATION_REQUIRED','访客身份无效，请刷新页面后重试。');
    const config=configuration(env,isPublicVisitorIdentity(user));
    if(!config)return isStatus?json({configured:false,capabilities:{},message:'设计任务后台尚未连接。已有建筑项目仍可打开。'}):error(503,'MISSION_UNCONFIGURED','设计任务后台尚未连接。');
    if(request.method==='POST'&&!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return error(415,'JSON_REQUIRED','请提交 JSON 设计任务。');
    let body;
    try{body=request.method==='POST'?await bytes(request.body,REQUEST_LIMIT,request.signal):undefined;}catch{return error(413,'INPUT_TOO_LARGE','任务输入超过 2 MiB 限制。');}
    // A status request without identity can only inspect configured capability.
    // No read/write route is reachable under this reserved service scope.
    const scope=await missionOwnerScope(user||'reserved-anonymous-status');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    const abort=()=>controller.abort();request.signal.addEventListener('abort',abort,{once:true});
    if(request.signal.aborted)controller.abort();
    try{
      const target=config.origin+url.pathname+url.search;
      const options={method:request.method,body,redirect:'manual',signal:controller.signal,headers:{authorization:'Bearer '+config.token,'x-mission-owner-scope':scope,...(body?{'content-type':'application/json'}:{})}};
      const response=config.service?await config.service.fetch(new Request(target,options)):await fetchImpl(target,options);
      if(response.status>=300&&response.status<400)throw new Error('redirect');
      const mime=response.headers.get('content-type')||'';
      if(!artifact&&!/^application\/json(?:\s*;|$)/i.test(mime))throw new Error('format');
      if(artifact&&!/^(?:application\/(?:json|octet-stream|pdf|zip|x-step|dxf)|image\/(?:png|jpeg|svg\+xml)|text\/(?:plain|csv)|model\/[^;\s]+)(?:\s*;|$)/i.test(mime))throw new Error('format');
      let data=await bytes(response.body,RESPONSE_LIMIT,controller.signal);
      if(isStatus&&response.ok){const status=JSON.parse(new TextDecoder().decode(data));status.limits={...status.limits,maxRequestBytes:Math.min(REQUEST_LIMIT,status.limits?.maxRequestBytes??REQUEST_LIMIT)};data=new TextEncoder().encode(JSON.stringify(status));}
      const headers={'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff'};
      if(artifact){headers['content-security-policy']="sandbox; default-src 'none'";const disposition=response.headers.get('content-disposition');if(disposition&&/^attachment; filename="[A-Za-z0-9_.-]{1,180}"$/.test(disposition))headers['content-disposition']=disposition;else headers['content-disposition']='attachment';}
      return new Response(data,{status:response.status,headers});
    }catch{return error(controller.signal.aborted?504:502,controller.signal.aborted?'MISSION_TIMEOUT':'MISSION_UNAVAILABLE','任务后台暂时无法响应。已提交的任务仍会保留，请稍后重新打开。');}
    finally{clearTimeout(timer);request.signal.removeEventListener('abort',abort);}
  };
}
