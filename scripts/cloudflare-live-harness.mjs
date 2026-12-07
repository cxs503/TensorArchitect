/** Isolated acceptance entry only. Never deploy this as the production entry. */
import {createSiteWorker} from '../server/site-worker.js';
import {createCloudflareModelGateway} from '../server/cloudflare-model.js';
import {consumeCdeJobs} from '../server/cde-service.js';

const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
async function permitted(request,env){
  const token=/^Bearer ([a-f0-9]{96})$/.exec(request.headers.get('authorization')??'')?.[1],expected=env.ACCEPTANCE_TOKEN_SHA256;
  if(!token||typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))return false;
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),target=Uint8Array.from(expected.match(/../g),value=>parseInt(value,16));
  let different=0;for(let i=0;i<32;i++)different|=hash[i]^target[i];return different===0;
}
export default {
  async fetch(request,env,ctx){
    // Every HTTP path, including metadata, errors and static routes, is gated.
    if(!await permitted(request,env))return json({error:{code:'ACCEPTANCE_AUTH_REQUIRED'}},401);
    if(!/^tensorarchitect-bim-acceptance-[a-z0-9-]+$/.test(env.ACCEPTANCE_RUN_ID??''))return json({error:{code:'ACCEPTANCE_CONFIG_INVALID'}},503);
    if(new URL(request.url).pathname==='/__acceptance')return json({runId:env.ACCEPTANCE_RUN_ID,authentication:'ephemeral-isolated-test-token',productionAuthenticationTested:false});
    const headers=new Headers(request.headers);
    for(const key of ['authorization','cookie','cf-access-jwt-assertion','cf-access-authenticated-user-email','cf-access-client-id','cf-access-client-secret','oai-authenticated-user-id'])headers.delete(key);
    headers.set('oai-authenticated-user-id','isolated-acceptance-fixed-owner');
    const runtime={...env,DESIGN_GATEWAY:createCloudflareModelGateway(env,ctx)};
    return createSiteWorker(async()=>null).fetch(new Request(request,{headers}),runtime,ctx);
  },
  async queue(batch,env,ctx){
    if(batch.queue!==env.ACCEPTANCE_QUEUE_NAME)throw new Error('Unexpected isolated acceptance queue');
    await consumeCdeJobs(batch,env);
  }
};
