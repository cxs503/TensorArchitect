/** Restore omitted, immutable validation assets; never regenerate historical evidence. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const VALIDATION_ASSET_REVISION='becbd82adbcc13d28bc6aff88dd692a143ef7b20';
export const VALIDATION_ASSET_REPOSITORY='cxs503/TensorArchitect';
const DEFAULT_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const MAX_BYTES=64*1024*1024;
const FILES={blend:id=>id+'.blend',mesh:()=> 'model.mesh.gz',exterior:()=> 'exterior.jpg',exteriorPng:()=> 'exterior.png',opposite:()=> 'opposite.jpg',oppositePng:()=> 'opposite.png',manifest:()=> 'manifest.json',validation:()=> 'validation.json'};

function require(condition,message){if(!condition)throw new Error(message);}
async function plainRoot(value) {
  const root=path.resolve(value),stat=await fsp.lstat(root);
  require(stat.isDirectory()&&!stat.isSymbolicLink(),'Asset root must be a regular directory: '+root);
  require(await fsp.realpath(root)===root,'Symbolic links are not allowed in the asset root path: '+root);
  return root;
}
function safeRelative(relative) {
  require(typeof relative==='string'&&!path.isAbsolute(relative)&&!relative.includes('\\')&&relative.split('/').every(p=>p&&p!=='.'&&p!=='..'),'Unsafe asset path: '+relative);
  return relative.split('/');
}
async function guardedPath(root,relative,{createParents=false}={}) {
  const parts=safeRelative(relative);let current=root;
  for(let i=0;i<parts.length;i++) {
    current=path.join(current,parts[i]);
    let stat;
    try {stat=await fsp.lstat(current);} catch(error) {
      if(error.code!=='ENOENT')throw error;
      if(i<parts.length-1&&createParents) {
        try{await fsp.mkdir(current);}catch(makeError){if(makeError.code!=='EEXIST')throw makeError;}
        stat=await fsp.lstat(current);
      } else return {filename:path.join(root,...parts),exists:false};
    }
    require(!stat.isSymbolicLink(),'Symbolic link refused: '+current);
    require(i===parts.length-1?stat.isFile():stat.isDirectory(),'Unexpected asset path type: '+current);
  }
  return {filename:current,exists:true};
}
async function readJSON(root,relative) {
  const entry=await guardedPath(root,relative);
  require(entry.exists,'Required source metadata is missing: '+relative);
  return JSON.parse(await fsp.readFile(entry.filename,'utf8'));
}
function fileRecord(relative,record) {
  safeRelative(relative);
  require(Number.isSafeInteger(record?.bytes)&&record.bytes>0&&record.bytes<=MAX_BYTES,'Invalid expected asset length: '+relative);
  require(typeof record.sha256==='string'&&/^[a-f0-9]{64}$/.test(record.sha256),'Invalid expected SHA-256: '+relative);
  return {path:relative,bytes:record.bytes,sha256:record.sha256};
}

/** Inventory is derived only from bundled metadata and fixed destination paths. */
export async function collectValidationAssets({root=DEFAULT_ROOT}={}) {
  root=await plainRoot(root);
  const catalogue=await readJSON(root,'dist/world-models.json');
  require(catalogue.format==='tensorarchitect-world-catalogue'&&catalogue.schemaVersion===1,'Unsupported world catalogue');
  require(catalogue.assetRevision===VALIDATION_ASSET_REVISION,'Catalogue does not match the pinned validation asset commit');
  require(Array.isArray(catalogue.models)&&catalogue.models.length===24,'Expected the 24 retained world cases');
  const assets=[],ids=new Set();
  for(const model of catalogue.models) {
    require(typeof model.id==='string'&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(model.id)&&!ids.has(model.id),'Invalid or duplicate world case ID');ids.add(model.id);
    require(model.status==='verified-rendered','World case is not a retained verified render: '+model.id);
    require(model.files&&Object.keys(model.files).sort().join(',')===Object.keys(FILES).sort().join(','),'Incomplete file inventory: '+model.id);
    for(const [kind,filenameFor]of Object.entries(FILES)) {
      const expectedName=filenameFor(model.id),record=model.files[kind];
      require(record?.filename===expectedName,'Unexpected world asset filename: '+model.id+' / '+kind);
      assets.push(fileRecord('examples/world-buildings/'+model.id+'/'+expectedName,record));
    }
  }
  const render=await readJSON(root,'docs/blender-render-manifest.json'),validation=await readJSON(root,'docs/blender-model-validation.json');
  require(render.status==='rendered'&&validation.format==='tensorarchitect-blender-model-validation'&&validation.status==='pass','Missing retained courtyard Blender evidence');
  require(render.blend?.sha256===validation.input?.blend?.sha256&&render.blend?.bytes===validation.input?.blend?.bytes,'Courtyard Blender records disagree');
  assets.push(fileRecord('examples/blender/courtyard-learning-centre.blend',render.blend));
  require(assets.length===193&&new Set(assets.map(a=>a.path)).size===193,'Expected exactly 193 unique validation assets');
  return assets;
}

async function hashFile(filename,expectedBytes) {
  const hash=createHash('sha256');let bytes=0;
  for await(const chunk of fs.createReadStream(filename)) {
    bytes+=chunk.length;
    require(bytes<=expectedBytes,'Asset exceeds expected length: '+filename);
    hash.update(chunk);
  }
  return {bytes,sha256:hash.digest('hex')};
}
function matches(actual,expected) {return actual.bytes===expected.bytes&&actual.sha256===expected.sha256;}
async function writeCheckedFile(root,asset,source) {
  const destination=await guardedPath(root,asset.path,{createParents:true});
  require(!destination.exists,'Asset appeared before restoration; rerun to verify it: '+asset.path);
  const temporary=destination.filename+'.restore-'+randomUUID()+'.tmp';
  let handle;
  try {
    handle=await fsp.open(temporary,'wx',0o600);
    const hash=createHash('sha256');let bytes=0;
    for await(const value of source) {
      const chunk=Buffer.from(value);bytes+=chunk.length;
      require(bytes<=asset.bytes,'Downloaded/copied asset exceeds expected length: '+asset.path);
      hash.update(chunk);let offset=0;
      while(offset<chunk.length) {
        const {bytesWritten}=await handle.write(chunk,offset,chunk.length-offset,null);
        require(bytesWritten>0,'Failed to write asset: '+asset.path);offset+=bytesWritten;
      }
    }
    require(matches({bytes,sha256:hash.digest('hex')},asset),'Asset bytes/SHA-256 mismatch; destination preserved: '+asset.path);
    await handle.sync();await handle.close();handle=null;
    // Recheck all parents and the final destination immediately before publishing.
    // A mismatched existing file is never a repair target of this command.
    const current=await guardedPath(root,asset.path);
    if(current.exists) {
      require(matches(await hashFile(current.filename,asset.bytes),asset),'Existing asset differs; refusing to overwrite: '+asset.path);
      return 'reused';
    }
    await fsp.chmod(temporary,0o644);
    await fsp.rename(temporary,destination.filename);
    return 'restored';
  } finally {
    if(handle)await handle.close().catch(()=>{});
    await fsp.unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});
  }
}

/** Injectable root/fetch for independent tests; checkout mode never requests the network. */
export async function restoreValidationAssets({root=DEFAULT_ROOT,fromCheckout=null,fetch:fetchImpl=globalThis.fetch,onProgress=()=>{}}={}) {
  root=await plainRoot(root);
  const sourceRoot=fromCheckout===null?null:await plainRoot(fromCheckout);
  const assets=await collectValidationAssets({root}),missing=[];
  let reused=0,restored=0,completed=0;
  // Preflight every existing target before writing anything or contacting a server.
  for(const asset of assets) {
    const current=await guardedPath(root,asset.path);
    if(!current.exists){missing.push(asset);continue;}
    require(matches(await hashFile(current.filename,asset.bytes),asset),'Existing asset differs; refusing to overwrite: '+asset.path);
    reused++;
  }
  completed=reused;
  if(reused)onProgress({completed,total:assets.length,reused,restored});
  let next=0,failure=null;
  async function worker() {
    while(!failure&&next<missing.length) {
      const asset=missing[next++];
      try {
        let source;
        if(sourceRoot) {
          const entry=await guardedPath(sourceRoot,asset.path);
          require(entry.exists,'Source checkout asset is missing: '+asset.path);
          source=fs.createReadStream(entry.filename);
        } else {
          require(typeof fetchImpl==='function','This Node.js runtime has no fetch implementation');
          const url='https://raw.githubusercontent.com/'+VALIDATION_ASSET_REPOSITORY+'/'+VALIDATION_ASSET_REVISION+'/'+asset.path;
          const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(60_000),headers:{'Accept-Encoding':'identity','User-Agent':'TensorArchitect-validation-asset-restorer/1.0'}});
          require(response.status===200&&!response.redirected&&response.url===url,'Unexpected HTTP response for '+asset.path+': '+response.status);
          const length=response.headers.get('content-length');
          require(length===null||(Number.isSafeInteger(Number(length))&&Number(length)===asset.bytes),'HTTP Content-Length mismatch: '+asset.path);
          require(response.body,'Empty response body: '+asset.path);source=response.body;
        }
        const outcome=await writeCheckedFile(root,asset,source);
        if(outcome==='reused')reused++;else restored++;
        completed++;onProgress({completed,total:assets.length,reused,restored,path:asset.path});
      } catch(error) {failure??=error;}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,missing.length)},worker));
  if(failure)throw failure;
  return {status:'passed',execution:'verified-asset-restoration-no-render',repository:VALIDATION_ASSET_REPOSITORY,assetRevision:VALIDATION_ASSET_REVISION,source:sourceRoot?'explicit-checkout':'https-immutable-commit',filesVerified:assets.length,restored,reused,totalBytes:assets.reduce((sum,a)=>sum+a.bytes,0),engineeringApproved:false};
}

async function main(args) {
  let root=DEFAULT_ROOT,fromCheckout=null;
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--root'||args[i]==='--from-checkout') {
      const flag=args[i],value=args[++i];require(value&&!value.startsWith('--'),'Missing value for '+flag);
      if(flag==='--root')root=value;else fromCheckout=value;
    } else if(args[i]==='--help') {
      console.log('Usage: node scripts/restore-validation-assets.mjs [--root SOURCE_ROOT] [--from-checkout EXISTING_CHECKOUT]\nRestores only 193 pinned, SHA-256-verified assets. Existing mismatches are preserved and rejected.');return;
    } else throw new Error('Unknown argument: '+args[i]);
  }
  const report=await restoreValidationAssets({root,fromCheckout,onProgress:p=>{if(p.completed%16===0||p.completed===p.total)console.error('Validation assets '+p.completed+'/'+p.total+' verified ('+p.restored+' restored, '+p.reused+' reused)');}});
  console.log(JSON.stringify(report));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main(process.argv.slice(2)).catch(error=>{console.error('Validation asset restoration failed: '+error.message);process.exitCode=1;});
