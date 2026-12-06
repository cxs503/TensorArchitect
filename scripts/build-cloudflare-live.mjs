/** Bundles current production modules; secret bytes never enter the build tree. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,createHash} from 'node:crypto';
import {build} from 'esbuild';
const root=path.resolve(import.meta.dirname,'..'),directory=path.join(root,'artifacts/bim-cloudflare-live'),refresh=process.argv.includes('--refresh'),exists=fs.existsSync(path.join(directory,'resources.json'));
if(exists&&!refresh)throw new Error('Inspect or clean up the previous isolated acceptance resources before rebuilding');
if(refresh&&!exists)throw new Error('No isolated acceptance checkpoint exists for refresh');
fs.mkdirSync(directory,{recursive:true});
const previous=refresh?JSON.parse(fs.readFileSync(path.join(directory,'resources.json'),'utf8')):{};
let tokenFile=previous.tokenFile,tokenSHA256=previous.tokenSHA256;
if(!refresh){const secretDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'ta-cloudflare-live-'));fs.chmodSync(secretDirectory,0o700);tokenFile=path.join(secretDirectory,'token');const token=randomBytes(48).toString('hex');fs.writeFileSync(tokenFile,token,{mode:0o600});tokenSHA256=createHash('sha256').update(token).digest('hex');}
const runId=previous.runId??'tensorarchitect-bim-acceptance-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+randomBytes(3).toString('hex'),outfile=path.join(directory,'worker.js');
const bundled=await build({entryPoints:[path.join(root,'scripts/cloudflare-live-harness.mjs')],outfile,bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,metafile:true,legalComments:'none'});
const sourceHashes={};for(const name of Object.keys(bundled.metafile.inputs).sort()){const file=path.resolve(root,name);sourceHashes[path.relative(root,file)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
for(const name of ['drizzle/0001_bim_cde.sql','drizzle/0002_bim_d1_blobs.sql','scripts/build-cloudflare-live.mjs'])sourceHashes[name]=createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex');
const data=fs.readFileSync(outfile),resources={...previous,runId,workerName:runId,databaseName:runId+'-db',queueName:runId+'-jobs',createdAt:previous.createdAt??new Date().toISOString(),compatibilityDate:'2026-12-06',model:'@cf/meta/llama-3.3-70b-instruct-fp8-fast',tokenFile,tokenSHA256,bundle:{path:outfile,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')},sourceHashes};
fs.writeFileSync(path.join(directory,'resources.json'),JSON.stringify(resources,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify({runId,bundleBytes:data.length,bundleSHA256:resources.bundle.sha256,sourceFiles:Object.keys(sourceHashes).length,resources:'artifacts/bim-cloudflare-live/resources.json',tokenStoredPrivately:true}));
