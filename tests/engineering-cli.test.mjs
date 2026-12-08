import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,readdir,rm,symlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {validateEngineeringDeliveryFiles,ENGINEERING_ZIP_NAME} from '../scripts/export-engineering-delivery.mjs';
import {createEngineeringWorkspace} from '../dist/core/engineering-delivery.js';

const root=path.resolve(import.meta.dirname,'..');
const sha=value=>createHash('sha256').update(value).digest('hex');
function cli(args){
  const result=spawnSync(process.execPath,['scripts/export-engineering-delivery.mjs',...args],{cwd:root,encoding:'utf8',timeout:20000});
  assert.equal(result.error,undefined,result.error?.message);assert.equal(result.signal,null,result.stderr);
  let value;try{value=JSON.parse(result.stdout);}catch{assert.fail('Expected one JSON CLI result: '+result.stdout+' '+result.stderr);}
  return {...result,value};
}
async function temp(t){const directory=await mkdtemp(path.join(tmpdir(),'engineering-cli-'));t.after(()=>rm(directory,{recursive:true,force:true}));return directory;}
async function listFiles(directory,prefix=''){
  const found=[];for(const entry of await readdir(directory,{withFileTypes:true})){const relative=prefix?prefix+'/'+entry.name:entry.name;if(entry.isDirectory())found.push(...await listFiles(path.join(directory,entry.name),relative));else found.push(relative);}return found.sort();
}

test('synthetic bundle exports actual calculations, CAD, BIM, manifest and ZIP to a new directory',async t=>{
  const directory=await temp(t),output=path.join(directory,'delivery'),input=path.join(root,'examples/engineering-workspace.json');
  const source=await readFile(input),browserSource=await readFile(path.join(root,'dist/examples/engineering-workspace.json'));
  assert.deepEqual(source,browserSource,'browser and CLI samples must match');
  const workspace=JSON.parse(source);assert.equal(workspace.design.basis.status,'provisional');
  assert.ok(workspace.design.jobs.every(job=>!job.objectIds.length&&!job.spaceIds.length));
  assert.ok(workspace.design.jobs.find(job=>job.toolId==='structure.frame3d.combinations').input.members.every(member=>!Object.hasOwn(member,'objectId')));
  assert.ok(workspace.design.numericChecks.every(check=>check.standard.code==='SYNTHETIC-TEST'));
  const result=cli(['--workspace',input,'--output',output,'--created-at','2026-12-08T08:00:00Z']);
  assert.equal(result.status,0,result.stdout);assert.equal(result.value.exported,true);assert.equal(result.value.readyForConstruction,false);
  assert.equal(result.value.summary.calculatedCount,3);assert.equal(result.value.summary.numericPassed,4);
  const report=JSON.parse(await readFile(path.join(output,'engineering-report.json'),'utf8'));
  assert.ok(report.jobs.every(job=>job.status==='calculated'&&job.association.status==='independent'));
  assert.ok(report.coverage.every(row=>!row.linkedJobIds.length),'independent examples must not satisfy BIM design calculations');
  assert.equal(report.summary.readyForConstruction,false);
  const files=await listFiles(output);assert.equal(files.length,result.value.writtenFileCount);
  assert.equal(files.length,result.value.fileCount+1);assert.ok(files.includes(ENGINEERING_ZIP_NAME));
  assert.ok(files.some(name=>name.endsWith('.dxf')));assert.ok(files.some(name=>name.endsWith('.ifc')));
  assert.equal(files.filter(name=>name.endsWith('calculation-book.html')).length,3);
  const manifest=JSON.parse(await readFile(path.join(output,'manifest.json'),'utf8'));
  for(const entry of manifest.files){const contents=await readFile(path.join(output,entry.name));assert.equal(sha(contents),entry.sha256,entry.name);assert.equal(contents.length,entry.bytes,entry.name);}
  const zip=await readFile(path.join(output,ENGINEERING_ZIP_NAME));assert.equal(zip.subarray(0,4).toString('hex'),'504b0304');assert.equal(zip.length,result.value.zip.bytes);assert.equal(sha(zip),result.value.zip.sha256);
});

test('CLI requires explicit local input and rejects existing output directories without alteration',async t=>{
  const directory=await temp(t),output=path.join(directory,'existing');await mkdir(output);
  const marker=path.join(output,'keep.txt');await writeFile(marker,'keep original');
  const result=cli(['--workspace','examples/engineering-workspace.json','--output',output]);
  assert.equal(result.status,1);assert.equal(result.value.error.code,'output_exists');assert.deepEqual(await readdir(output),['keep.txt']);assert.equal(await readFile(marker,'utf8'),'keep original');
  const empty=path.join(directory,'empty');await mkdir(empty);
  assert.equal(cli(['--workspace','examples/engineering-workspace.json','--output',empty]).value.error.code,'output_exists');
  const link=path.join(directory,'linked-output');await symlink(output,link);
  assert.equal(cli(['--workspace','examples/engineering-workspace.json','--output',link]).value.error.code,'output_exists');
  assert.equal(cli([]).value.error.code,'explicit_paths_required');
  assert.equal(cli(['--workspace','https://example.invalid/input.json','--output',path.join(directory,'remote')]).value.error.code,'local_path_required');
});

test('invalid workspace produces no output directory',async t=>{
  const directory=await temp(t),input=path.join(directory,'invalid.json'),output=path.join(directory,'delivery');await writeFile(input,'{"format":"not-engineering"}');
  const result=cli(['--workspace',input,'--output',output]);assert.equal(result.status,1);assert.equal(result.value.exported,false);await assert.rejects(stat(output),{code:'ENOENT'});
  await writeFile(input,'{incomplete');const malformed=cli(['--workspace',input,'--output',output]);assert.equal(malformed.value.error.code,'invalid_json');await assert.rejects(stat(output),{code:'ENOENT'});
});

test('failed calculations remain exportable for review and return a distinct nonzero result',async t=>{
  const directory=await temp(t),input=path.join(directory,'failed-job.json'),output=path.join(directory,'delivery');
  const workspace=createEngineeringWorkspace();workspace.design.jobs=[{id:'invalid-frame',toolId:'structure.frame3d.combinations',input:{format:'tensorarchitect-frame3d',schemaVersion:1},objectIds:[],spaceIds:[]}];await writeFile(input,JSON.stringify(workspace));
  const result=cli(['--workspace',input,'--output',output]);assert.equal(result.status,2,result.stdout);assert.equal(result.value.exported,true);assert.equal(result.value.status,'written-with-calculation-issues');assert.equal(result.value.summary.failedCount,1);assert.equal(result.value.readyForConstruction,false);
  const report=JSON.parse(await readFile(path.join(output,'engineering-report.json'),'utf8'));assert.equal(report.jobs[0].status,'failed');assert.ok(report.jobs[0].error.message);assert.ok((await stat(path.join(output,ENGINEERING_ZIP_NAME))).isFile());
});

test('delivery paths reject traversal, ambiguous names, reserved ZIP and file/directory collisions',()=>{
  const file=name=>({name,content:'test'});
  for(const name of ['../outside.txt','/absolute.txt','C:\\outside.txt','a/../../escape','a//b','a/./b','a\\b','CON','a/nul.txt','a/space.','a/'+String.fromCharCode(0)+'b',ENGINEERING_ZIP_NAME,ENGINEERING_ZIP_NAME+'/child'])assert.throws(()=>validateEngineeringDeliveryFiles([file(name)]),undefined,name);
  assert.throws(()=>validateEngineeringDeliveryFiles([file('A.json'),file('a.json')]),/重复/);
  assert.throws(()=>validateEngineeringDeliveryFiles([file('folder'),file('folder/file.json')]),/冲突/);
  assert.throws(()=>validateEngineeringDeliveryFiles([file('Folder/one.json'),file('folder/two.json')]),/冲突/);
  assert.equal(validateEngineeringDeliveryFiles([file('calculations/job-1/result.json')])[0].bytes,4);
});
