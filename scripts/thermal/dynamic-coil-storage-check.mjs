import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertDynamicCoilStoredFile,assertDynamicCoilStoredInventory} from '../../dist/core/hvac/room-dynamic-coil-delivery-storage.js';
const dir=await mkdtemp(join(tmpdir(),'coil-storage-'));
const files=[{name:'dynamic-coil-segment-0001.csv',content:'\uFEFF"spaceId","heatingKWh"\r\n"办公-A","1.5"\r\n'},{name:'dynamic-coil-segment-0002.csv',content:'\uFEFF"spaceId","heatingKWh"\r\n"会议-B",""\r\n'}];
const storage={readBytes:name=>readFile(join(dir,name)),listNames:()=>readdir(dir)};
try{
 for(const f of files)await writeFile(join(dir,f.name),f.content,'utf8');
 for(const f of files)await assertDynamicCoilStoredFile(storage,f);
 await assertDynamicCoilStoredInventory(storage,files);
 const f=files[0],path=join(dir,f.name);
 const original=await readFile(path),changed=Buffer.from(original);changed[changed.length-3]^=1;
 await writeFile(path,changed);await assert.rejects(assertDynamicCoilStoredFile(storage,f),/bytes differ/);
 await writeFile(path,f.content.replace(/^\uFEFF/,''));await assert.rejects(assertDynamicCoilStoredFile(storage,f),/bytes differ/);
 await writeFile(path,f.content.replaceAll('\r\n','\n'));await assert.rejects(assertDynamicCoilStoredFile(storage,f),/bytes differ/);
 await writeFile(path,original);
 await writeFile(join(dir,'unexpected.csv'),'extra');await assert.rejects(assertDynamicCoilStoredInventory(storage,files),/inventory differs/);await unlink(join(dir,'unexpected.csv'));
 await unlink(join(dir,files[1].name));await assert.rejects(assertDynamicCoilStoredInventory(storage,files),/inventory differs/);await assert.rejects(assertDynamicCoilStoredFile(storage,files[1]),{code:'ENOENT'});
 await writeFile(join(dir,files[1].name),files[1].content);
 await assertDynamicCoilStoredInventory(storage,files);
 for(const entry of files)await assertDynamicCoilStoredFile(storage,entry);
 console.log(JSON.stringify({actualFilesystem:true,files:files.length,bytes:(await Promise.all(files.map(f=>readFile(join(dir,f.name))))).reduce((n,b)=>n+b.length,0),rejected:['same-length byte alteration','missing BOM','newline normalization','extra file','missing inventory entry','missing bytes']}));
}finally{await rm(dir,{recursive:true,force:true});}
