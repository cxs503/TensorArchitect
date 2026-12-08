/** Start the actual compiled Worker in workerd, with no inherited credentials or outbound network.
 * This is an import/startup and unauthenticated HTTP probe. It does not emulate
 * production databases, AI bindings, Workflows or Durable Object persistence.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=path.resolve(import.meta.dirname,'..');
const defaultBinary=path.join(root,'node_modules/workerd/bin/workerd');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function checkWorkerStartup({workerBytes,expectedSHA256,compatibilityDate,bindings={},expectedStatus,expectedErrorCode,binary=defaultBinary,timeoutMs=15000}){
 const startedAt=new Date().toISOString();
 if(!(workerBytes instanceof Uint8Array)||!workerBytes.length)throw new Error('Actual compiled Worker bytes are required');
 const bytes=Buffer.from(workerBytes),workerSHA256=sha(bytes);
 if(!/^[a-f0-9]{64}$/.test(expectedSHA256??'')||workerSHA256!==expectedSHA256)throw new Error('Worker startup input SHA-256 differs from its manifest');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(compatibilityDate??''))throw new Error('Explicit Worker compatibility date required');
 if(!Number.isSafeInteger(expectedStatus)||expectedStatus<100||expectedStatus>599||typeof expectedErrorCode!=='string'||!expectedErrorCode)throw new Error('Explicit expected unauthenticated response required');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>30000)throw new Error('Invalid startup timeout');
 const entries=Object.entries(bindings);
 if(entries.some(([k,v])=>!/^[_A-Z][_A-Z0-9]*$/.test(k)||typeof v!=='string'||v.length>512))throw new Error('Only explicit bounded text test bindings are permitted');
 const runtime=spawnSync(binary,['--version'],{encoding:'utf8',env:{},timeout:5000});
 if(runtime.status!==0)throw new Error('Pinned workerd binary is unavailable: '+String(runtime.error?.message??runtime.stderr).slice(0,1000));
 const runtimeSHA256=sha(await fs.readFile(binary));
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'tensorarchitect-startup-'));
 let child,stderr='',control='',exitPromise,timer,requestTimer;
 try{
  await fs.writeFile(path.join(directory,'index.js'),bytes,{mode:0o600});
  const textBindings=entries.map(([name,text])=>`(name = ${JSON.stringify(name)}, text = ${JSON.stringify(text)})`).join(',');
  const config=`using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [(name = "target", worker = .target), (name = "network-denied", worker = .deny)],
 sockets = [(name = "http", address = "127.0.0.1:0", http = (forwardedProtoHeader = "X-TensorArchitect-Startup-Proto"), service = "target")]
);
const target :Workerd.Worker = (
 modules = [(name = "index.js", esModule = embed "index.js")],
 compatibilityDate = ${JSON.stringify(compatibilityDate)},
 bindings = [${textBindings}],
 globalOutbound = "network-denied"
);
const deny :Workerd.Worker = (
 modules = [(name = "deny.js", esModule = "export default {fetch(){throw new Error('Startup probe outbound network denied');}};")],
 compatibilityDate = ${JSON.stringify(compatibilityDate)}
);
`;
  await fs.writeFile(path.join(directory,'config.capnp'),config,{mode:0o600});
  const port=await new Promise((resolve,reject)=>{
   let settled=false;
   const fail=error=>{if(!settled){settled=true;reject(error);}};
   child=spawn(binary,['serve','--experimental','--control-fd=3',path.join(directory,'config.capnp')],{cwd:directory,env:{},stdio:['ignore','ignore','pipe','pipe'],windowsHide:true});
   exitPromise=new Promise(done=>child.once('exit',done));
   child.stderr.setEncoding('utf8');child.stderr.on('data',part=>{stderr=(stderr+part).slice(-12000);});
   child.stdio[3].setEncoding('utf8');child.stdio[3].on('data',part=>{
    control+=part;
    for(;;){const at=control.indexOf('\n');if(at<0)break;const line=control.slice(0,at);control=control.slice(at+1);let record;try{record=JSON.parse(line);}catch{continue;}
     if(!settled&&Number.isSafeInteger(record.port)&&record.port>0&&record.port<65536){settled=true;resolve(record.port);}
    }
   });
   child.once('error',error=>fail(new Error('workerd startup failed: '+error.message)));
   child.once('exit',(code,signal)=>fail(new Error('workerd startup failed: '+(stderr||`exit ${code}, signal ${signal}`))));
   timer=setTimeout(()=>{fail(new Error('workerd startup timed out: '+stderr));child.kill('SIGKILL');},timeoutMs);
  });
  clearTimeout(timer);timer=null;
  const abort=new AbortController();requestTimer=setTimeout(()=>abort.abort(new Error('Worker startup HTTP probe timed out')),timeoutMs);
  // Model the HTTPS URL delivered after edge TLS termination. The loopback
  // socket is plain HTTP; this probe does not claim to validate TLS itself.
  const response=await fetch('http://127.0.0.1:'+port+'/api/agent/status',{method:'GET',headers:{'X-TensorArchitect-Startup-Proto':'https'},signal:abort.signal,redirect:'error'});
  const body=await response.text();clearTimeout(requestTimer);requestTimer=null;
  let value;try{value=JSON.parse(body);}catch{throw new Error('Worker did not return its expected HTTP error JSON: '+body.slice(0,1000)+' '+stderr);}
  if(response.status!==expectedStatus||value?.error?.code!==expectedErrorCode)throw new Error('Worker startup HTTP response differs: '+JSON.stringify({status:response.status,body:value})+' '+stderr);
  if(sha(await fs.readFile(path.join(directory,'index.js')))!==expectedSHA256)throw new Error('Worker bytes changed during startup check');
  return {format:'tensorarchitect-actual-workerd-startup',status:'passed',startedAt,completedAt:new Date().toISOString(),runtime:runtime.stdout.trim(),runtimeSHA256,workerSHA256,workerBytes:bytes.length,compatibilityDate,request:{method:'GET',path:'/api/agent/status',workerURLScheme:'https',transport:'loopback-http-with-explicit-forwarded-protocol'},response:{status:response.status,errorCode:value.error.code},inheritedEnvironment:false,outboundNetwork:'denied',cloudflareBaseClasses:'native-unmodified',warnings:stderr.trim(),scope:'Actual compiled-module initialization and one local unauthenticated request; no TLS verification, production services, storage writes, AI execution or engineering approval.'};
 }finally{
  clearTimeout(timer);clearTimeout(requestTimer);
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await Promise.race([exitPromise,new Promise(resolve=>{const t=setTimeout(resolve,1000);t.unref();})]);}
  await fs.rm(directory,{recursive:true,force:true});
 }
}
