/** Package the exact relative-module closure for the existing Cloudflare gateway.
 * No credentials are read or written. Uploading is a separate authenticated step.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),mainModule='server/gateway-worker.js';
const digest=value=>createHash('sha256').update(value).digest('hex');
const modules=new Map();
function visit(name){
  if(modules.has(name))return;
  const filename=path.resolve(root,name);
  if(!filename.startsWith(root+path.sep)||!name.endsWith('.js')||!fs.lstatSync(filename).isFile())throw new Error('Unexpected gateway dependency: '+name);
  const content=fs.readFileSync(filename,'utf8');modules.set(name,{name,content,sha256:digest(content)});
  for(const match of content.matchAll(/(?:from\s+|import\s*)['"]([^'"]+)['"]/g)){
    if(!match[1].startsWith('.'))throw new Error('Non-relative gateway dependency needs an explicit build step: '+match[1]);
    visit(path.relative(root,path.resolve(path.dirname(filename),match[1])).replaceAll(path.sep,'/'));
  }
}
visit(mainModule);
// Native import resolves the same ESM graph before any upload is prepared.
await import(new URL('../'+mainModule,import.meta.url));
const ordered=[...modules.values()].sort((a,b)=>a.name.localeCompare(b.name));
const sourceHashes=Object.fromEntries(ordered.map(m=>[m.name,m.sha256]));
const revision=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'});
if(revision.status!==0)throw new Error('A committed source revision is required.');
const state=spawnSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8'});
if(state.status!==0||state.stdout.trim())throw new Error('Commit the source before preparing a production gateway package.');
const result={mainModule,version:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,
  sourceRevision:revision.stdout.trim(),kernelSHA256:digest(JSON.stringify(sourceHashes)),sourceHashes,modules:ordered};
const output=path.join(root,'artifacts/design-gateway-upload.json');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result));
console.log(JSON.stringify({output,sourceRevision:result.sourceRevision,version:result.version,kernelSHA256:result.kernelSHA256,modules:ordered.length,bytes:ordered.reduce((sum,m)=>sum+Buffer.byteLength(m.content),0)}));
