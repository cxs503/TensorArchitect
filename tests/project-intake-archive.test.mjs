import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import {createProjectDossier,addProjectDocument,setActiveProjectModel} from '../dist/core/project-dossier.js';
import {prepareIntakeFile,openProjectIntakeStorage} from '../dist/core/project-intake-storage.js';
import {createProjectIntakeArchive,readProjectIntakeArchive,intakeZip,INTAKE_ARCHIVE_LIMITS} from '../dist/core/project-intake-archive.js';
import {listDesignCalculators,runDesignCalculation} from '../dist/core/design-calculations.js';
import {normalizeCadContract,analyzeCadContract} from '../dist/core/cad-delivery.js';
import {normalizeSketchUpExchange} from '../dist/core/sketchup-exchange.js';

const encode=new TextEncoder(),decode=new TextDecoder();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const asJSON=value=>encode.encode(JSON.stringify(value,null,2)+'\n');
const PYTHON=process.env.PYTHON||'python3';
function python(code,input){
  const result=spawnSync(PYTHON,['-c',code],{input:JSON.stringify(input),encoding:'utf8',maxBuffer:20*1024*1024});
  assert.equal(result.status,0,result.stderr||result.error?.message);return JSON.parse(result.stdout);
}
function unpack(zip){
  const rows=python('import sys,json,io,base64,zipfile\nb=base64.b64decode(json.load(sys.stdin))\nwith zipfile.ZipFile(io.BytesIO(b)) as z:\n assert z.testzip() is None\n print(json.dumps([[i.filename,base64.b64encode(z.read(i)).decode()] for i in z.infolist()]))',Buffer.from(zip).toString('base64'));
  return new Map(rows.map(([name,data])=>[name,new Uint8Array(Buffer.from(data,'base64'))]));
}
function pythonZip(rows,{compression='store',descriptor=false,symlink=false}={}){
  const result=python(`import sys,json,io,base64,zipfile
p=json.load(sys.stdin)
class Stream(io.BytesIO):
 def seek(self,*args): raise io.UnsupportedOperation('fixture stream')
b=Stream() if p['descriptor'] else io.BytesIO()
compression={'store':zipfile.ZIP_STORED,'deflate':zipfile.ZIP_DEFLATED,'bzip2':zipfile.ZIP_BZIP2}[p['compression']]
with zipfile.ZipFile(b,'w',compression=compression) as z:
 for name,body in p['rows']:
  if p['symlink']:
   i=zipfile.ZipInfo(name);i.create_system=3;i.external_attr=(0o120777<<16);z.writestr(i,base64.b64decode(body))
  else:z.writestr(name,base64.b64decode(body))
print(json.dumps(base64.b64encode(b.getvalue()).decode()))`,{rows:[...rows].map(([name,b])=>[name,Buffer.from(b).toString('base64')]),compression,descriptor,symlink});
  return new Uint8Array(Buffer.from(result,'base64'));
}
function rebuildManifest(files){
  const manifest=JSON.parse(decode.decode(files.get('manifest.json')));
  manifest.files=[...files].filter(([name])=>name!=='manifest.json').map(([name,bytes])=>({name,bytes:bytes.length,sha256:hash(bytes)}));
  files.set('manifest.json',asJSON(manifest));
}
function repack(files){return intakeZip([...files].map(([name,content])=>({name,content})));}
function editJSON(files,name,fn){const value=JSON.parse(decode.decode(files.get(name)));fn(value);files.set(name,asJSON(value));}
function edited(zip,mutate,{rehash=true}={}){const files=unpack(zip);mutate(files);if(rehash)rebuildManifest(files);return repack(files);}
function directory(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),end=bytes.length-22,start=view.getUint32(end+16,true),entries=[];
  let at=start;
  for(let n=0;n<view.getUint16(end+10,true);n++){
    const nameLength=view.getUint16(at+28,true),extra=view.getUint16(at+30,true),comment=view.getUint16(at+32,true),local=view.getUint32(at+42,true);
    entries.push({central:at,local,name:decode.decode(bytes.subarray(at+46,at+46+nameLength)),body:local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true),length:46+nameLength+extra+comment});at+=46+nameLength+extra+comment;
  }
  return {view,end,start,entries};
}
async function expectCode(bytes,code){await assert.rejects(readProjectIntakeArchive(bytes),error=>error.code===code,code);}

async function fixture({model=true,calculations=true,cad=true}={}){
  let dossier=createProjectDossier({id:'archive-roundtrip-project',name:'资料包往返合成验证',createdAt:'2026-12-07T00:00:00.000Z'});
  const files=[];
  async function attach(name,bytes,role,id){const p=await prepareIntakeFile(new File([bytes],name),{role,source:'明确标记的合成资料'});dossier=addProjectDocument(dossier,{...p.metadata,id});files.push({documentId:id,bytes:p.bytes});return p.metadata;}
  const brief=await attach('建筑任务书.txt','保留西侧入口，层高 3.6 米。','design-brief','brief-document');
  let exchange=null;
  if(model){const bytes=fs.readFileSync(new URL('../examples/sketchup-exchange/courtyard-reference.json',import.meta.url));exchange=normalizeSketchUpExchange(JSON.parse(bytes));await attach('建筑师方案.json',bytes,'concept-model','exchange-document');dossier=setActiveProjectModel(dossier,'exchange-document');}
  const records=[];
  if(calculations){
    for(const [index,calculator] of listDesignCalculators().slice(0,2).entries()){
      const input=structuredClone(calculator.inputExample);input.basis.sourceDocumentHash=brief.sha256;
      records.push({id:'calculation-'+index,sourceRevision:dossier.sourceRevision-index,createdAt:'2026-12-07T12:00:00.000Z',example:true,report:runDesignCalculation(calculator.id,input)});
    }
  }
  return {dossier,files,exchange,calculations:records,cad:cad?normalizeCadContract({receiver:'明确指定的测试 CAD 版本',dwgVersion:'R2018',drawingUnits:'mm',layerStandard:'测试项目图层表',fontStandard:'测试字体表',titleBlock:'测试图框 v1',plotStandard:'测试 A1 图幅',source:'合成的交付要求',confirmedBy:'合成测试记录人'}):null};
}

test('complete STORE archive actually round-trips sources, active model, stale calculations and CAD into storage',async()=>{
  const state=await fixture(),snapshot=structuredClone(state),created=await createProjectIntakeArchive(state),originalHash=hash(created.zip);
  const padded=new Uint8Array(created.zip.length+15);padded.fill(67);padded.set(created.zip,4);
  const restored=await readProjectIntakeArchive(padded.subarray(4,4+created.zip.length));
  for(const field of ['dossier','files','exchange','calculations','cad'])assert.deepEqual(restored[field],state[field],field);
  assert.deepEqual(state,snapshot);assert.equal(hash(created.zip),originalHash);assert.equal(restored.verification.archiveSHA256,created.sha256);
  assert.equal(restored.verification.sourceFiles.count,2);assert.equal(restored.verification.activeModel.status,'source-matched');
  assert.deepEqual(restored.verification.calculations.staleIds,['calculation-1']);assert.equal(restored.verification.calculations.recomputed,2);
  assert.equal(restored.verification.authenticityVerified,false);assert.equal(restored.verification.engineeringApproved,false);
  assert.ok(restored.verification.limitations.some(text=>text.includes('不能据此证明来源')));
  const store=await openProjectIntakeStorage({indexedDB:new IDBFactory(),name:'archive-restore-test'});
  try{await store.save(restored);const reopened=await store.load(state.dossier.id);for(const field of ['dossier','files','exchange','calculations','cad'])assert.deepEqual(reopened[field],state[field]);}finally{store.close();}
  const again=await readProjectIntakeArchive((await createProjectIntakeArchive(restored)).zip);assert.deepEqual(again.calculations,state.calculations);assert.deepEqual(again.dossier,state.dossier);
});

test('Python-produced DEFLATE archive uses the actual browser decompressor and preserves all records',async()=>{
  const state=await fixture(),created=await createProjectIntakeArchive(state),deflated=pythonZip(unpack(created.zip),{compression:'deflate'});
  assert.ok(deflated.length<created.zip.length);const restored=await readProjectIntakeArchive(deflated);
  assert.deepEqual(restored.files,state.files);assert.deepEqual(restored.calculations,state.calculations);assert.deepEqual(restored.exchange,state.exchange);
  assert.deepEqual(restored.verification.compressionMethods,['deflate']);assert.equal(restored.verification.archiveSHA256,hash(deflated));
});

test('empty states and the original v1 CAD not-configured sentinel retain null semantics',async()=>{
  const empty={dossier:createProjectDossier({id:'empty-archive',name:'空白项目'}),files:[],calculations:[],exchange:null,cad:null};
  const current=await createProjectIntakeArchive(empty),restored=await readProjectIntakeArchive(current.zip);
  assert.deepEqual(restored.files,[]);assert.deepEqual(restored.calculations,[]);assert.equal(restored.cad,null);assert.equal(restored.exchange,null);
  const legacy=edited(current.zip,files=>files.set('cad-delivery-contract.json',asJSON({status:'not-configured'})));
  assert.equal((await readProjectIntakeArchive(legacy)).cad,null);
  const noActive=edited(current.zip,files=>editJSON(files,'project-dossier.json',row=>delete row.activeModelDocumentId));
  assert.equal((await readProjectIntakeArchive(noActive)).dossier.activeModelDocumentId,null);
});

test('source-only model registration is retained without claiming to have parsed a native SKP',async()=>{
  const state=await fixture({model:false,calculations:false,cad:false});state.dossier=setActiveProjectModel(state.dossier,'brief-document');
  const restored=await readProjectIntakeArchive((await createProjectIntakeArchive(state)).zip);
  assert.equal(restored.dossier.activeModelDocumentId,'brief-document');assert.equal(restored.exchange,null);assert.equal(restored.verification.activeModel.status,'source-only');
});

test('integrity alone is not authentication: a self-consistent renamed project has a new package hash, not a verified author',async()=>{
  const a=await fixture(),b=structuredClone(a);b.dossier.name='另一个声明的项目名称';
  const first=await createProjectIntakeArchive(a),second=await createProjectIntakeArchive(b),result=await readProjectIntakeArchive(second.zip);
  assert.notEqual(first.sha256,second.sha256);assert.equal(result.verification.integrityVerified,true);assert.equal(result.verification.authenticityVerified,false);
});

test('ZIP CRC, local/central headers and source buffers are independently checked',async()=>{
  const archive=(await createProjectIntakeArchive(await fixture())).zip;
  for(const alter of [
    (b,d)=>{b[d.entries[0].body]^=1;},
    (b,d)=>{d.view.setUint32(d.entries[0].local+14,0,true);},
    (b,d)=>{d.view.setUint32(d.entries[0].local+18,1,true);},
    (b,d)=>{b[d.entries[0].local+30]^=1;},
    (b,d)=>{d.view.setUint32(d.entries[1].central+42,d.entries[0].local,true);},
  ]){const corrupted=new Uint8Array(archive),info=directory(corrupted);alter(corrupted,info);await assert.rejects(readProjectIntakeArchive(corrupted));}
  const corrupted=new Uint8Array(archive),d=directory(corrupted);corrupted[d.entries[0].body]^=1;await expectCode(corrupted,'archive_crc');
  assert.ok((await readProjectIntakeArchive(archive)).dossier.id);
});

test('ZIP rejects path escape, duplicate/case aliases, symlinks, directories, descriptors and unsupported compression',async()=>{
  for(const name of ['../escape.txt','/absolute.txt','C:/drive.txt','a\\escape.txt','a/../b','./relative.txt','name.','folder/'])await assert.rejects(readProjectIntakeArchive(pythonZip([[name,encode.encode('x')]])));
  await expectCode(pythonZip([['same.txt',encode.encode('1')],['same.txt',encode.encode('2')]]),'archive_path');
  await expectCode(pythonZip([['README.txt',encode.encode('1')],['readme.txt',encode.encode('2')]]),'archive_path');
  await expectCode(pythonZip([['linked.txt',encode.encode('../outside')]],{symlink:true}),'archive_zip');
  await expectCode(pythonZip([['descriptor.txt',encode.encode('x')]],{compression:'deflate',descriptor:true}),'archive_zip');
  await expectCode(pythonZip([['unsupported.txt',encode.encode('x')]],{compression:'bzip2'}),'archive_zip');
});

test('ZIP rejects hidden local records, trailing bytes, encryption, disks, ZIP64 and metadata extensions',async()=>{
  const archive=(await createProjectIntakeArchive(await fixture())).zip;
  const removed=directory(archive).entries[0],old=directory(archive);
  const hidden=new Uint8Array(Buffer.concat([archive.subarray(0,removed.central),archive.subarray(removed.central+removed.length)]));
  const h=new DataView(hidden.buffer),e=hidden.length-22;h.setUint16(e+8,old.entries.length-1,true);h.setUint16(e+10,old.entries.length-1,true);h.setUint32(e+12,old.view.getUint32(old.end+12,true)-removed.length,true);
  await expectCode(hidden,'archive_zip');
  await expectCode(new Uint8Array(Buffer.concat([archive,Buffer.from('tail')])),'archive_zip');
  for(const mutate of [
    d=>d.view.setUint16(d.end+4,1,true),
    d=>d.view.setUint16(d.end+10,65535,true),
    d=>{d.view.setUint16(d.entries[0].central+6,45,true);d.view.setUint16(d.entries[0].local+4,45,true);},
    d=>{d.view.setUint16(d.entries[0].central+8,0x801,true);d.view.setUint16(d.entries[0].local+6,0x801,true);},
    d=>d.view.setUint16(d.entries[0].central+30,4,true),
  ]){const changed=new Uint8Array(archive);mutate(directory(changed));await expectCode(changed,'archive_zip');}
});

test('declared and actual expansion are bounded before allocating archive members',async()=>{
  await expectCode(new Uint8Array(INTAKE_ARCHIVE_LIMITS.archiveBytes+1),'archive_size');
  const deflated=pythonZip(unpack((await createProjectIntakeArchive(await fixture())).zip),{compression:'deflate'});
  const over=new Uint8Array(deflated),a=directory(over);a.view.setUint32(a.entries[0].central+24,INTAKE_ARCHIVE_LIMITS.memberBytes+1,true);a.view.setUint32(a.entries[0].local+22,INTAKE_ARCHIVE_LIMITS.memberBytes+1,true);await expectCode(over,'archive_size');
  const total=new Uint8Array(deflated),b=directory(total);for(const row of b.entries.slice(0,4)){b.view.setUint32(row.central+24,INTAKE_ARCHIVE_LIMITS.memberBytes,true);b.view.setUint32(row.local+22,INTAKE_ARCHIVE_LIMITS.memberBytes,true);}await expectCode(total,'archive_size');
  const under=new Uint8Array(deflated),c=directory(under);c.view.setUint32(c.entries[0].central+24,1,true);c.view.setUint32(c.entries[0].local+22,1,true);await expectCode(under,'archive_size');
});

test('the real DEFLATE reader rejects trailing compressed payload and truncation instead of ignoring bytes',async()=>{
  const plain=encode.encode('{"fixture":"actual deflate stream"}');
  const packed=python('import sys,json,base64,zlib\nb=base64.b64decode(json.load(sys.stdin));c=zlib.compressobj(wbits=-15);data=c.compress(b)+c.flush();print(json.dumps({"bytes":base64.b64encode(data).decode(),"crc":zlib.crc32(b)}))',Buffer.from(plain).toString('base64'));
  const compressed=new Uint8Array(Buffer.from(packed.bytes,'base64'));
  for(const body of [new Uint8Array(Buffer.concat([compressed,Buffer.from('hidden trailing payload')])),compressed.subarray(0,compressed.length-3)]){
    const archive=intakeZip([{name:'manifest.json',content:body}]),d=directory(archive),entry=d.entries[0];
    d.view.setUint16(entry.local+8,8,true);d.view.setUint16(entry.central+10,8,true);
    d.view.setUint32(entry.local+22,plain.length,true);d.view.setUint32(entry.central+24,plain.length,true);
    d.view.setUint32(entry.local+14,packed.crc,true);d.view.setUint32(entry.central+16,packed.crc,true);
    await expectCode(archive,'archive_compression');
  }
});

test('manifest covers every actual member and rejects forged digests, project bindings and approval claims',async()=>{
  const archive=(await createProjectIntakeArchive(await fixture())).zip;
  const changes=[
    files=>editJSON(files,'manifest.json',m=>m.files[0].sha256='0'.repeat(64)),
    files=>editJSON(files,'manifest.json',m=>m.files[0].bytes++),
    files=>editJSON(files,'manifest.json',m=>m.files.pop()),
    files=>editJSON(files,'manifest.json',m=>{m.files[1]=m.files[0];}),
    files=>editJSON(files,'manifest.json',m=>m.projectId='other-project'),
    files=>editJSON(files,'manifest.json',m=>m.sourceRevision++),
    files=>editJSON(files,'manifest.json',m=>m.engineeringApproved=true),
  ];
  for(const change of changes)await expectCode(edited(archive,change,{rehash:false}),'archive_manifest');
  const body=edited(archive,files=>files.set('README.txt',encode.encode('changed but valid ZIP CRC')),{rehash:false});await expectCode(body,'archive_manifest');
  await expectCode(edited(archive,files=>files.set('unrecognized-records.json',asJSON({important:'must not be dropped'}))),'archive_members');
});

test('source-file links bind document ID, original filename, path, size and actual SHA one-to-one',async()=>{
  const archive=(await createProjectIntakeArchive(await fixture())).zip;
  for(const change of [
    rows=>rows[0].documentId='unregistered',rows=>rows[0].originalName='renamed.txt',rows=>rows[0].bytes++,rows=>rows[0].sha256='1'.repeat(64),
    rows=>rows[0].path=rows[1].path,rows=>rows.push(rows[0]),rows=>rows.pop(),rows=>rows[1].documentId=rows[0].documentId,
  ])await expectCode(edited(archive,files=>editJSON(files,'source-files.json',change)),'archive_sources');
  const modified=edited(archive,files=>{const sources=JSON.parse(decode.decode(files.get('source-files.json')));files.set(sources[0].path,encode.encode('different bytes with fresh outer manifest'));});await expectCode(modified,'archive_sources');
});

test('active exchange must equal its actual selected original, even after attacker rebuilds the manifest',async()=>{
  const state=await fixture(),archive=(await createProjectIntakeArchive(state)).zip;
  await expectCode(edited(archive,files=>editJSON(files,'sketchup-exchange.json',m=>m.name='substituted valid model')),'archive_model');
  await expectCode(edited(archive,files=>editJSON(files,'project-dossier.json',d=>d.activeModelDocumentId='brief-document')),'archive_model');
  await expectCode(edited(archive,files=>editJSON(files,'project-dossier.json',d=>d.activeModelDocumentId=null)),'archive_model');
  await expectCode(edited(archive,files=>files.set('sketchup-exchange.json',asJSON(null))),'archive_model');
  await assert.rejects(createProjectIntakeArchive({...state,exchange:{...state.exchange,name:'substituted'}}),error=>error.code==='archive_model');
});

test('saved SKP hash is bound when present, missing originals stay explicit, and same-name conflicts are rejected',async()=>{
  const state=await fixture(),skp=encode.encode('Synthetic opaque SKP bytes; no native SKP parsing is claimed.');
  state.exchange.source.savedFileSHA256=hash(skp);state.exchange.source.fileName='Native-Model.skp';
  const modelBytes=asJSON(state.exchange),modelDoc=state.dossier.documents.find(doc=>doc.id==='exchange-document');
  modelDoc.bytes=modelBytes.length;modelDoc.sha256=hash(modelBytes);state.files.find(row=>row.documentId===modelDoc.id).bytes=modelBytes;
  const missing=await readProjectIntakeArchive((await createProjectIntakeArchive(state)).zip);assert.equal(missing.verification.activeModel.savedSKP,'not-in-package');
  const prepared=await prepareIntakeFile(new File([skp],'native-model.SKP'),{role:'concept-model'});
  state.dossier=addProjectDocument(state.dossier,{...prepared.metadata,id:'native-skp-document'});state.files.push({documentId:'native-skp-document',bytes:prepared.bytes});
  const present=await readProjectIntakeArchive((await createProjectIntakeArchive(state)).zip);
  assert.equal(present.verification.activeModel.savedSKP,'hash-matched');assert.deepEqual(present.verification.activeModel.savedSKPDocumentIds,['native-skp-document']);
  const wrong=encode.encode('Different synthetic native bytes'),doc=state.dossier.documents.find(row=>row.id==='native-skp-document');
  doc.bytes=wrong.length;doc.sha256=hash(wrong);state.files.find(row=>row.documentId===doc.id).bytes=wrong;
  await assert.rejects(createProjectIntakeArchive(state),error=>error.code==='archive_model');
});

test('calculation records are fully recomputed, never filtered, updated or promoted to current results',async()=>{
  const state=await fixture(),archive=(await createProjectIntakeArchive(state)).zip;
  for(const mutate of [
    rows=>rows[0].report.engineeringApproved=true,rows=>rows[0].report.calculatorVersion='99.0.0',rows=>rows[0].sourceRevision=9999,
    rows=>rows[0].projectId='another-project',rows=>rows[0].example='false',rows=>rows[0].createdAt='not a date',
    rows=>rows.push(structuredClone(rows[0])),rows=>rows.push({id:'unknown-record'}),rows=>rows[0].report.results.forgedResult=123,
    rows=>{const report=rows[0].report,input=structuredClone(report.input);input.basis.sourceDocumentHash='2'.repeat(64);rows[0].report=runDesignCalculation(report.calculatorId,input);},
  ])await assert.rejects(readProjectIntakeArchive(edited(archive,files=>editJSON(files,'calculation-records.json',mutate))),error=>['archive_calculation','archive_schema'].includes(error.code));
  await expectCode(edited(archive,files=>files.set('calculation-records.json',asJSON(null))),'archive_calculation');
  const bound=edited(archive,files=>editJSON(files,'calculation-records.json',rows=>{rows[0].projectId=state.dossier.id;}));const restored=await readProjectIntakeArchive(bound);assert.equal(restored.calculations[0].projectId,state.dossier.id);
});

test('CAD sentinel cannot hide other records, and status reports cannot impersonate contracts',async()=>{
  const state=await fixture(),archive=(await createProjectIntakeArchive(state)).zip;
  for(const cad of [{status:'not-configured',lost:'record'},analyzeCadContract(state.cad),{...state.cad,engineeringApproved:true},{...state.cad,drawingUnits:'cm'},{...state.cad,dwgVersion:'fake'}])await expectCode(edited(archive,files=>files.set('cad-delivery-contract.json',asJSON(cad))),'archive_cad');
  await expectCode(edited(archive,files=>editJSON(files,'input-review.json',report=>report.engineeringApproved=true)),'archive_report');
  await expectCode(edited(archive,files=>editJSON(files,'discipline-plan.json',report=>report.sourceRevision++)),'archive_report');
});

test('strict JSON rejects duplicate/escaped keys, dangerous keys, deep nesting and invalid UTF-8',async()=>{
  const archive=(await createProjectIntakeArchive(await fixture())).zip;
  for(const prefix of ['"projectId":"forged",','"\\u0070rojectId":"forged",','"\\u005f\\u005fproto__":{},']){
    const changed=edited(archive,files=>{const source=decode.decode(files.get('manifest.json'));files.set('manifest.json',encode.encode('{'+prefix+source.slice(1)));},{rehash:false});await expectCode(changed,'archive_json');
  }
  await expectCode(edited(archive,files=>files.set('calculation-records.json',encode.encode('['.repeat(33)+'0'+']'.repeat(33)))),'archive_json');
  await expectCode(edited(archive,files=>files.set('calculation-records.json',new Uint8Array([255,254,255]))),'archive_json');
  await expectCode(edited(archive,files=>files.set('calculation-records.json',encode.encode('[1e10000]'))),'archive_json');
});

test('writer rejects missing originals and invalid history instead of producing a non-restorable complete package',async()=>{
  const state=await fixture();
  await assert.rejects(createProjectIntakeArchive({...state,files:state.files.slice(1)}),/原始资料/);
  await assert.rejects(createProjectIntakeArchive({...state,calculations:[...state.calculations,{}]}));
  await assert.rejects(createProjectIntakeArchive({...state,cad:{nativeConversion:'passed'}}),error=>error.code==='archive_cad');
  const tooMany=Array.from({length:INTAKE_ARCHIVE_LIMITS.calculations+1},(_,i)=>({...state.calculations[0],id:'calc-'+i}));
  await assert.rejects(createProjectIntakeArchive({...state,calculations:tooMany}),error=>error.code==='archive_calculation');
});
