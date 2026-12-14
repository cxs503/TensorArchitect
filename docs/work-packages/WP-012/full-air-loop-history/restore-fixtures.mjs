import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const [history, runtime, out] = process.argv.slice(2);
if (!history || !runtime || !out) throw Error('Usage: node restore-fixtures.mjs <history-dir> <historical-runtime-root> <new-input-dir>');
const xz = n => execFileSync('xz', ['-dc', path.join(history,n)], {maxBuffer: 4e6});
const json = n => JSON.parse(xz(n));
const digest = (b,kind='sha256') => createHash(kind).update(b).digest('hex');
const blob = b => digest(Buffer.concat([Buffer.from(`blob ${b.length}\0`),b]),'sha1');
const verify = (b,size,sha,git) => {assert.equal(b.length,size);assert.equal(digest(b),sha);assert.equal(blob(b),git);return b;};
const entries=fs.readFileSync(path.join(history,'runtime-blobs.txt'),'utf8').trim().split(/\r?\n/);
assert.equal(entries.length,35);
for(const line of entries){const [sha,n]=line.split('  ');assert.match(sha,/^[0-9a-f]{40}$/);assert.match(n,/^dist\/(core|vendor)\//);assert.equal(blob(fs.readFileSync(path.join(runtime,n))),sha,n);}
const modelBytes=verify(xz('model.json.xz'),61023,'fe167f6f790a13b9c710f8da0545c27ca2cb12cf258f9fb961a531d0062bc539','5b5df949376b0e0fb8317d5faf2f389171ee9736');
const model=JSON.parse(modelBytes), {root,vals}=json('input-recipe.json.xz');
function decode(v){if(!Array.isArray(v))return v;const [tag,...args]=v;if(tag==='@'){assert.equal(args.shift(),'model');return args.reduce((o,k)=>o[k],model);}if(tag==='#')return decode(vals[args[0]]);if(tag==='a')return args.map(decode);if(tag==='o'){const o={};for(let i=0;i<args.length;i+=2)o[args[i]]=decode(args[i+1]);return o;}throw Error('unknown recipe tag');}
const input=decode(root); const serialize=o=>Buffer.from(JSON.stringify(o,null,2)+'\n');
const inputBytes=verify(serialize(input),391385,'f4952844764ae8648e74ac313969aecec1e16c79e8d18f565754a01622979eee','b571dee1064d5779cf10121f70e702f0fa6dc5ef');
const {buildAirLoopConnectorThermal}=await import(pathToFileURL(path.resolve(runtime,'dist/core/hvac/air-loop-connector-pressure.js')));
const calculation=await buildAirLoopConnectorThermal(input.thermalInput),ext=json('calculation-extension.json.xz');
assert.ok(!Object.hasOwn(calculation.results,'receipt'));
calculation.diagrams.push(...ext.diagrams); calculation.results.receipt=ext.receipt; calculation.tables.push(...ext.tables);
const calculationBytes=verify(serialize(calculation),234273,'4e89fc90328d3ea86f0285fde268c72d3d17eebe3a5a03464dee10e3c658fe27','f04c7efdd7a8e2df68282cce20d53182ab152974');
const small=[['cross-receipt.json',703,'940759038c5c1b00542f646c34d37bcd6561157da51a3828dc3203455832ac96','81528b2e0e75d27ff596e37c0c9a9ecb2b33bc66'],['opening-requests.json',1194,'f4d0aaa479333451a8a6f56c430847bc1a18aca57813a34137188918e00bc177','760f6a860553ba1b66bce062c1914be76c59d829']];
const files=[['model.json',modelBytes],['input.json',inputBytes],['calculation.json',calculationBytes],...small.map(([n,...checks])=>[n,verify(fs.readFileSync(path.join(history,'input',n)),...checks)])];
// Do not create output until all five original byte streams are verified.
fs.mkdirSync(out);for(const [n,b] of files)fs.writeFileSync(path.join(out,n),b,{flag:'wx'});
console.log('Exact historical fixtures reconstructed:',files.map(([n,b])=>`${n} ${b.length} ${blob(b)}`).join('\n'));
