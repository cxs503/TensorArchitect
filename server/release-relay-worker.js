/** Restricted GitHub Actions staging relay. No account API credential is present. */
const ISSUER='https://token.actions.githubusercontent.com';
const AUDIENCE='tensorarchitect-cloudflare-release';
const REPOSITORY='cxs503/TensorArchitect';
const REPOSITORY_ID='1485040497';
const REPOSITORY_OWNER_ID='31194764';
// This repository was created after GitHub's 2026-07-15 immutable-subject rollout.
const SUBJECT_REPOSITORY='repo:cxs503@'+REPOSITORY_OWNER_ID+'/TensorArchitect@'+REPOSITORY_ID;
const TTL=3600;
const encoder=new TextEncoder();
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
const answer=(status,value)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
function decode(value) {
  if(!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('token');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
async function bounded(body,maximum) {
  if(!body)return new Uint8Array();
  const reader=body.getReader(),chunks=[];let bytes=0;
  try { for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
    if(bytes>maximum){void reader.cancel().catch(()=>{});throw new Error('size');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const result=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.byteLength;}return result;
}
function json(bytes){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
export function createReleaseRelay({fetchImpl=(...args)=>fetch(...args),now=()=>Date.now()}={}) {
  async function verify(request,env) {
    const token=request.headers.get('authorization')||'';
    if(!token.startsWith('Bearer ')||token.length>20000)throw new Error('auth');
    const parts=token.slice(7).split('.');if(parts.length!==3)throw new Error('auth');
    const header=json(decode(parts[0])),claims=json(decode(parts[1])),seconds=Math.floor(now()/1000);
    if(header.alg!=='RS256'||header.typ!=='JWT'||typeof header.kid!=='string'||header.kid.length>200)throw new Error('header');
    if(claims.iss!==ISSUER||claims.aud!==AUDIENCE||claims.repository!==REPOSITORY||
      String(claims.repository_id)!==REPOSITORY_ID||String(claims.repository_owner_id)!==REPOSITORY_OWNER_ID||claims.repository_visibility!=='public'||
      claims.event_name!=='push'||claims.ref!==env.EXPECTED_REF||claims.sha!==env.EXPECTED_SOURCE_SHA||
      String(claims.run_id)!==env.EXPECTED_RUN_ID||
      claims.workflow_ref!==REPOSITORY+'/.github/workflows/verify.yml@'+env.EXPECTED_REF||
      claims.workflow_sha!==env.EXPECTED_SOURCE_SHA||
      claims.sub!==SUBJECT_REPOSITORY+':ref:'+env.EXPECTED_REF||
      !Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.nbf)||
      claims.exp<=seconds||claims.exp>seconds+900||claims.iat>seconds+30||claims.iat<seconds-900||claims.nbf>seconds+30){
      const checks={issuer:claims.iss===ISSUER,audience:claims.aud===AUDIENCE,repository:claims.repository===REPOSITORY,
        repository_id:String(claims.repository_id)===REPOSITORY_ID,owner_id:String(claims.repository_owner_id)===REPOSITORY_OWNER_ID,
        visibility:claims.repository_visibility==='public',event:claims.event_name==='push',ref:claims.ref===env.EXPECTED_REF,
        source:claims.sha===env.EXPECTED_SOURCE_SHA,run:String(claims.run_id)===env.EXPECTED_RUN_ID,
        workflow:claims.workflow_ref===REPOSITORY+'/.github/workflows/verify.yml@'+env.EXPECTED_REF,
        workflow_source:claims.workflow_sha===env.EXPECTED_SOURCE_SHA,subject:claims.sub===SUBJECT_REPOSITORY+':ref:'+env.EXPECTED_REF,
        expiration:Number.isSafeInteger(claims.exp)&&claims.exp>seconds&&claims.exp<=seconds+900,
        issued:Number.isSafeInteger(claims.iat)&&claims.iat<=seconds+30&&claims.iat>=seconds-900,
        not_before:Number.isSafeInteger(claims.nbf)&&claims.nbf<=seconds+30};
      throw new Error('claims:'+Object.keys(checks).filter(k=>!checks[k]).join(','));
    }
    let response;try{response=await fetchImpl(ISSUER+'/.well-known/jwks',{signal:AbortSignal.timeout(8000),redirect:'error'});}catch{throw new Error('jwks_network');}
    if(!response.ok)throw new Error('jwks_http');
    const jwks=json(await bounded(response.body,65536));
    if(!Array.isArray(jwks.keys)||jwks.keys.length>20)throw new Error('jwks_shape');
    const candidates=jwks.keys.filter(key=>key.kid===header.kid&&key.kty==='RSA'&&(!key.use||key.use==='sig')&&(!key.alg||key.alg==='RS256'));
    if(candidates.length!==1)throw new Error('jwks_key');
    const key=await crypto.subtle.importKey('jwk',candidates[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),encoder.encode(parts[0]+'.'+parts[1])))throw new Error('signature');
  }
  return {async fetch(request,env) {
    const path=new URL(request.url).pathname,match=/^\/ci\/([a-f0-9]{40})\/(manifest|session|completion|cloudflare-worker\.js|mission-worker\.js)$/.exec(path);
    if(!match)return answer(404,{error:'not_found'});
    if(!env.RELEASE_KV||!Number.isFinite(Number(env.ENABLED_UNTIL))||now()>=Number(env.ENABLED_UNTIL)||
       !/^[a-f0-9]{40}$/.test(env.EXPECTED_SOURCE_SHA||'')||!/^[a-f0-9]{64}$/.test(env.EXPECTED_MANIFEST_SHA256||'')||!/^\d+$/.test(env.EXPECTED_RUN_ID||'')||
       !['refs/heads/main','refs/heads/release/cloudflare-publish'].includes(env.EXPECTED_REF)||
       match[1]!==env.EXPECTED_SOURCE_SHA)return answer(503,{error:'release_not_authorized'});
    try{await verify(request,env);}catch(error){const reason=/^(?:auth|header|jwks_network|jwks_http|jwks_shape|jwks_key|signature|claims:[a-z_,]+)$/.test(error?.message||'')?error.message:'validation';console.warn(JSON.stringify({event:'release_identity_rejected',reason}));return answer(401,{error:'identity_rejected'});}
    const name=match[2],prefix=env.EXPECTED_SOURCE_SHA+':'+env.EXPECTED_RUN_ID+':';
    if(name==='session'){
      if(request.method!=='GET')return answer(405,{error:'method'});
      const value=await env.RELEASE_KV.get(prefix+'session','json');
      return value?answer(200,value):answer(202,{status:'awaiting_asset_session'});
    }
    if(request.method!=='POST')return answer(405,{error:'method'});
    try{
      const bytes=await bounded(request.body,name.endsWith('.js')?3*1024*1024:1024*1024);
      const digest=await hash(bytes),key=prefix+name;
      if(name==='manifest'&&digest!==env.EXPECTED_MANIFEST_SHA256)return answer(400,{error:'manifest_digest_mismatch'});
      const existing=await env.RELEASE_KV.get(key+':sha');
      if(existing)return existing===digest?answer(200,{status:'staged',sha256:digest,replayed:true}):answer(409,{error:'immutable_stage_conflict'});
      if(name==='manifest'){
        const value=json(bytes),m=value.deploymentManifest,registered=value.assetManifest?.manifest,mission=value.missionManifest;
        if(!/^[a-f0-9]{64}$/.test(value.assetManifestSHA256||''))throw new Error('manifest');
        if(m?.deploymentProfile!=='public'||m.release?.sourceRevision!==env.EXPECTED_SOURCE_SHA||
           !/^[a-f0-9]{64}$/.test(m.worker?.sha256||'')||!Array.isArray(m.assets)||m.assets.length>4000||
           !registered||typeof registered!=='object'||Array.isArray(registered)||
           mission?.applicationVersion!==m.release.applicationVersion||!/^[a-f0-9]{64}$/.test(mission.worker?.sha256||''))throw new Error('manifest');
        const routes=new Set();
        for(const entry of m.assets){
          if(typeof entry.route!=='string'||!entry.route.startsWith('/')||entry.route.includes('\\')||
             entry.route.split('/').some(part=>part.startsWith('.'))||
             /^\/(server|upload|uploads|private|secrets)(\/|$)/.test(entry.route)||
             /\.(skp|dwg|rar|env|pem|key)$/i.test(entry.route)||routes.has(entry.route)||
             !Number.isSafeInteger(entry.bytes)||entry.bytes<0||entry.bytes>25*1024*1024||
             !/^[a-f0-9]{64}$/.test(entry.sha256)||!/^[a-f0-9]{32}$/.test(entry.hash)||
             entry.path!=='assets'+entry.route||registered[entry.route]?.hash!==entry.hash||registered[entry.route]?.size!==entry.bytes)throw new Error('manifest');
          routes.add(entry.route);
        }
        if(routes.size!==Object.keys(registered).length)throw new Error('manifest');
      }else{
        const manifestText=await env.RELEASE_KV.get(prefix+'manifest');
        if(!manifestText)return answer(409,{error:'manifest_required'});
        if(await hash(encoder.encode(manifestText))!==env.EXPECTED_MANIFEST_SHA256)throw new Error('manifest_hash');
        const m=JSON.parse(manifestText);
        if(name.endsWith('.js')){
          const expected=name==='cloudflare-worker.js'?m.deploymentManifest.worker:m.missionManifest.worker;
          if(digest!==expected.sha256||bytes.length!==expected.bytes)throw new Error('worker_hash');
        }else{
          const value=json(bytes);
          if(typeof value.jwt!=='string'||value.jwt.length<30||value.jwt.length>65536||
             value.sourceRevision!==env.EXPECTED_SOURCE_SHA||value.releaseId!==m.deploymentManifest.release.releaseId||value.assetManifestSHA256!==m.assetManifestSHA256)throw new Error('completion');
        }
      }
      await env.RELEASE_KV.put(key,bytes,{expirationTtl:TTL});
      await env.RELEASE_KV.put(key+':sha',digest,{expirationTtl:TTL});
      return answer(201,{status:'staged',sha256:digest,bytes:bytes.length});
    }catch(error){return answer(error?.message==='size'?413:400,{error:'invalid_staged_artifact'});}
  }};
}
export default createReleaseRelay();

