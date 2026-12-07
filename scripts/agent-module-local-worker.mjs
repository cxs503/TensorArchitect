/** Explicit local workerd fixture adapter. Never used by the public Worker.
 * workerd supplies separate V8 isolates/capability controls but is not a hardened
 * operating-system sandbox. Only reviewed fixtures may use this development path.
 */
import {mkdtemp, writeFile, rm, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {AgentModuleError, AGENT_MODULE_COMPATIBILITY_DATE} from '../server/agent-module-runtime.js';

const root = path.resolve(import.meta.dirname, '..');
const defaultBinary = path.join(root, 'node_modules/workerd/bin/workerd');
const hostSource = `export default {
  async fetch(request, env) {
    try {
      const {workerCode,input} = await request.json();
      const stub = env.LOADER.load(workerCode);
      return await stub.getEntrypoint(null,{limits:workerCode.limits}).fetch(new Request('https://module.internal/run',{
        method:'POST',headers:{'content-type':'application/json'},body:input
      }));
    } catch (error) {
      return Response.json({error:{code:'module_runtime_failed',message:String(error?.message || 'workerd execution failed').slice(0,1200)}},{status:422});
    }
  }
};\n`;

function configSource() {
  return `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "main", worker = .host),
    (name = "internet", worker = .deny)
  ],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")]
);
const host :Workerd.Worker = (
  modules = [(name = "host.js", esModule = embed "host.js")],
  compatibilityDate = "${AGENT_MODULE_COMPATIBILITY_DATE}",
  bindings = [(name = "LOADER", workerLoader = ())],
  globalOutbound = "internet"
);
const deny :Workerd.Worker = (
  modules = [(name = "deny.js", esModule = "export default {fetch(){throw new Error('Network denied');}};")],
  compatibilityDate = "${AGENT_MODULE_COMPATIBILITY_DATE}"
);\n`;
}

export async function localAgentWorkerdAvailable(binary = process.env.AGENT_WORKERD_BINARY || defaultBinary) {
  try { await access(binary); return true; } catch { return false; }
}

/** Create an explicit fixture adapter with no inherited process credentials.
 * Every run starts a process and every completion/abort kills it and removes files.
 */
export function createLocalAgentModuleExecutor({allowTrustedFixtures = false, binary = process.env.AGENT_WORKERD_BINARY || defaultBinary} = {}) {
  if (allowTrustedFixtures !== true) throw new AgentModuleError('local_fixture_opt_in', '本地 workerd 仅用于明确授权的可信验证样例。', 503);
  return async function localExecutor(prepared, {signal} = {}) {
    if (!await localAgentWorkerdAvailable(binary)) throw new AgentModuleError('local_workerd_missing', '未安装固定版本 workerd，无法执行本地验证。', 503);
    if (signal?.aborted) throw new AgentModuleError('module_cancelled', '本地模块执行已取消。', 499);
    const directory = await mkdtemp(path.join(tmpdir(), 'tensorarchitect-module-'));
    let child, stderr = '', control = '', settled = false, onAbort;
    try {
      await writeFile(path.join(directory,'host.js'), hostSource, {mode:0o600});
      await writeFile(path.join(directory,'config.capnp'), configSource(), {mode:0o600});
      const ready = new Promise((resolve,reject) => {
        child = spawn(binary,['serve','--experimental','--control-fd=3',path.join(directory,'config.capnp')],{
          cwd:directory,env:{},stdio:['ignore','ignore','pipe','pipe'],windowsHide:true,
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data',part => { stderr = (stderr + part).slice(-5000); });
        child.stdio[3].setEncoding('utf8');
        child.stdio[3].on('data',part => {
          control += part;
          for (;;) {
            const end = control.indexOf('\n'); if (end < 0) break;
            const line = control.slice(0,end); control = control.slice(end+1);
            let item; try { item = JSON.parse(line); } catch { continue; }
            const port = item.port;
            if (!settled && Number.isSafeInteger(port) && port > 0 && port < 65536) { settled = true; resolve(port); }
          }
        });
        child.once('error',error => { if (!settled) {settled=true;reject(new AgentModuleError('local_workerd_start',error.message,503));} });
        child.once('exit',(code,killedBy) => { if (!settled) {settled=true;reject(new AgentModuleError('local_workerd_start',stderr || `workerd exited: ${code ?? killedBy}`,503));} });
        onAbort = () => { child.kill('SIGKILL'); if (!settled) {settled=true;reject(new AgentModuleError('module_cancelled','本地模块执行已取消。',499));} };
        signal?.addEventListener('abort',onAbort,{once:true});
      });
      const port = await ready;
      const response = await fetch('http://127.0.0.1:'+port+'/run',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({workerCode:prepared.workerCode,input:prepared.serializedInput}),signal});
      const reader=response.body.getReader(),chunks=[]; let size=0;
      try {
        for (;;) {
          const {done,value}=await reader.read(); if(done)break;
          size += value.byteLength;
          if(size>prepared.limits.maxOutputBytes){await reader.cancel();throw new AgentModuleError('module_output_large','模块输出超过大小限制。',413);}
          chunks.push(value);
        }
      } finally {reader.releaseLock();}
      const bytes=new Uint8Array(size); let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      return new Response(bytes,{status:response.status,headers:response.headers});
    } finally {
      signal?.removeEventListener('abort',onAbort);
      if(child && child.exitCode===null && child.signalCode===null) {
        child.kill('SIGKILL');
        await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,1000).unref();});
      }
      await rm(directory,{recursive:true,force:true});
    }
  };
}

// CLI is intentionally a reviewed fixture probe, not an arbitrary-source endpoint.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {executeAgentModule}=await import('../server/agent-module-runtime.js');
  const result=await executeAgentModule({source:'export default input => ({value: input.value * 2});'},
    {input:{value:21},localExecutor:createLocalAgentModuleExecutor({allowTrustedFixtures:true})});
  console.log(JSON.stringify(result,null,2));
}
