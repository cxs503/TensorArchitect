import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {collectValidationAssets,restoreValidationAssets,VALIDATION_ASSET_REVISION} from '../scripts/restore-validation-assets.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function put(root,relative,bytes){const file=path.join(root,relative);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,bytes);}
async function exists(file){try{await fs.lstat(file);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}}
async function fixture(t) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'ta-asset-restore-')),root=path.join(base,'source'),checkout=path.join(base,'checkout');
  await fs.mkdir(root);await fs.mkdir(checkout);t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const contents=new Map(),models=[];
  for(let i=1;i<=24;i++) {
    const id='case-'+String(i).padStart(2,'0'),files={};
    for(const [key,filename]of Object.entries({blend:id+'.blend',mesh:'model.mesh.gz',exterior:'exterior.jpg',opposite:'opposite.jpg',exteriorPng:'exterior.png',oppositePng:'opposite.png',manifest:'manifest.json',validation:'validation.json'})) {
      const bytes=Buffer.from('asset-fixture:'+id+':'+key);
      files[key]={filename,bytes:bytes.length,sha256:hash(bytes)};contents.set('examples/world-buildings/'+id+'/'+filename,bytes);
    }
    models.push({id,status:'verified-rendered',files});
  }
  const blend=Buffer.from('retained-courtyard-fixture'),blendRecord={bytes:blend.length,sha256:hash(blend)};
  contents.set('examples/blender/courtyard-learning-centre.blend',blend);
  const catalogue={format:'tensorarchitect-world-catalogue',schemaVersion:1,assetRevision:VALIDATION_ASSET_REVISION,models};
  await put(root,'dist/world-models.json',JSON.stringify(catalogue));
  await put(root,'docs/blender-render-manifest.json',JSON.stringify({status:'rendered',blend:blendRecord}));
  await put(root,'docs/blender-model-validation.json',JSON.stringify({format:'tensorarchitect-blender-model-validation',status:'pass',input:{blend:blendRecord}}));
  for(const [name,bytes]of contents)await put(checkout,name,bytes);
  return {base,root,checkout,contents,catalogue};
}
function mockFetch(contents,calls,mutate=bytes=>bytes) {
  return async(url,options)=>{
    calls.push(url);assert.equal(options.redirect,'error');assert.ok(options.signal);
    assert.ok(url.startsWith('https://raw.githubusercontent.com/cxs503/TensorArchitect/'+VALIDATION_ASSET_REVISION+'/'));
    const relative=new URL(url).pathname.split('/').slice(4).join('/'),original=contents.get(relative);assert.ok(original,relative);
    const bytes=mutate(original,relative),response=new Response(bytes,{status:200,headers:{'Content-Length':String(bytes.length)}});
    Object.defineProperty(response,'url',{value:url});return response;
  };
}
async function walk(root){let files=[];for(const e of await fs.readdir(root,{withFileTypes:true})){const p=path.join(root,e.name);if(e.isDirectory())files.push(...await walk(p));else files.push(p);}return files;}

test('inventory pins one immutable revision and exactly the 193 required paths',async t=>{
  const f=await fixture(t),assets=await collectValidationAssets({root:f.root});
  assert.equal(assets.length,193);assert.equal(new Set(assets.map(a=>a.path)).size,193);
  assert.equal(assets.reduce((n,a)=>n+a.bytes,0),[...f.contents.values()].reduce((n,b)=>n+b.length,0));
  f.catalogue.assetRevision='main';await put(f.root,'dist/world-models.json',JSON.stringify(f.catalogue));
  await assert.rejects(collectValidationAssets({root:f.root}),/pinned/);
});

test('explicit checkout restores only verified inventory files and a repeat reuses all assets',async t=>{
  const f=await fixture(t);await put(f.checkout,'unrelated-private-file.txt','never copy');
  const before=await fs.readFile(path.join(f.root,'docs/blender-model-validation.json'));
  const noNetwork=()=>{throw new Error('checkout mode must not request the network');};
  const report=await restoreValidationAssets({root:f.root,fromCheckout:f.checkout,fetch:noNetwork});
  assert.equal(report.restored,193);assert.equal(report.reused,0);assert.equal(report.source,'explicit-checkout');
  for(const [name,bytes]of f.contents)assert.deepEqual(await fs.readFile(path.join(f.root,name)),bytes);
  assert.equal(await exists(path.join(f.root,'unrelated-private-file.txt')),false);
  assert.deepEqual(await fs.readFile(path.join(f.root,'docs/blender-model-validation.json')),before);
  const repeat=await restoreValidationAssets({root:f.root,fetch:noNetwork});
  assert.equal(repeat.restored,0);assert.equal(repeat.reused,193);
  assert.equal((await walk(f.root)).some(p=>p.endsWith('.tmp')),false);
});

test('existing mismatched files are preserved and rejected before any network request or restore',async t=>{
  const f=await fixture(t),asset=[...f.contents][8],bad=Buffer.alloc(asset[1].length,33),calls=[];
  await put(f.root,asset[0],bad);
  await assert.rejects(restoreValidationAssets({root:f.root,fetch:mockFetch(f.contents,calls)}),/Existing asset differs/);
  assert.equal(calls.length,0);assert.deepEqual(await fs.readFile(path.join(f.root,asset[0])),bad);
  assert.equal(await exists(path.join(f.root,[...f.contents.keys()][0])),false);
});

test('fetch restores missing files from the immutable raw URL and skips an already correct file',async t=>{
  const f=await fixture(t),first=[...f.contents][0],calls=[];await put(f.root,...first);
  const report=await restoreValidationAssets({root:f.root,fetch:mockFetch(f.contents,calls)});
  assert.equal(report.restored,192);assert.equal(report.reused,1);assert.equal(calls.length,192);
  assert.ok(calls.every(url=>url.includes('/'+VALIDATION_ASSET_REVISION+'/')));
  for(const [name,bytes]of f.contents)assert.equal(hash(await fs.readFile(path.join(f.root,name))),hash(bytes));
});

test('wrong downloaded bytes never become a destination and all temporary files are cleaned',async t=>{
  const f=await fixture(t),first=[...f.contents.keys()][0],calls=[];
  const fetch=mockFetch(f.contents,calls,(bytes,name)=>name===first?Buffer.alloc(bytes.length,42):bytes);
  await assert.rejects(restoreValidationAssets({root:f.root,fetch}),/SHA-256 mismatch/);
  assert.equal(await exists(path.join(f.root,first)),false);
  assert.equal((await walk(f.root)).some(p=>p.endsWith('.tmp')),false);
});

test('path traversal and symbolic link destinations are refused without touching the target',async t=>{
  const f=await fixture(t);f.catalogue.models[0].id='../../escape';await put(f.root,'dist/world-models.json',JSON.stringify(f.catalogue));
  await assert.rejects(collectValidationAssets({root:f.root}),/Invalid or duplicate/);
  f.catalogue.models[0].id='case-01';await put(f.root,'dist/world-models.json',JSON.stringify(f.catalogue));
  const outside=path.join(f.base,'outside');await fs.mkdir(outside);await fs.symlink(outside,path.join(f.root,'examples'),'dir');
  await assert.rejects(restoreValidationAssets({root:f.root,fromCheckout:f.checkout}),/Symbolic link/);
  assert.deepEqual(await fs.readdir(outside),[]);
});

test('source checkout symlinks are refused and cannot be used to import unrelated data',async t=>{
  const f=await fixture(t),first=[...f.contents.keys()][0],original=path.join(f.checkout,first),outside=path.join(f.base,'outside.blend');
  await fs.rename(original,outside);await fs.symlink(outside,original);
  await assert.rejects(restoreValidationAssets({root:f.root,fromCheckout:f.checkout}),/Symbolic link/);
  assert.equal(await exists(path.join(f.root,first)),false);
  assert.deepEqual(await fs.readFile(outside),f.contents.get(first));
});
