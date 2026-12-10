/** Root regression gate for specialist suite registration, not an execution-count
 * or engineering-acceptance claim. Registration uses explicit relative static
 * imports/re-exports between .test.mjs suites; helper and dynamic chains do not
 * qualify. Match the root discovery used by npm test and scripts/check.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {build,version as parserVersion} from 'esbuild';

const repository=path.resolve(import.meta.dirname,'..');
function suiteFiles(directory){
  return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(directory,entry.name);
    return entry.isDirectory()?suiteFiles(file):entry.isFile()&&entry.name.endsWith('.test.mjs')?[fs.realpathSync(file)]:[];
  }).sort();
}
async function registrations(directory){
  const root=fs.realpathSync(directory),files=suiteFiles(root),graph=new Map(files.map(file=>[file,new Set()]));
  assert.ok(files.length,'No test suites were discovered');
  const {metafile}=await build({absWorkingDir:root,entryPoints:files,bundle:false,metafile:true,write:false,
    outdir:path.join(root,'.registration-parse-only'),platform:'node',format:'esm',logLevel:'silent',treeShaking:false});
  const imports=new Map();
  // With bundle:false esbuild leaves inputs[*].imports empty. Output imports
  // retain the original specifier and distinguish static from dynamic imports.
  for(const output of Object.values(metafile.outputs)){
    const entry=fs.realpathSync(path.resolve(root,output.entryPoint));
    assert.ok(graph.has(entry),'Unexpected parser entry point: '+output.entryPoint);
    assert.equal(imports.has(entry),false,'Duplicate parser entry point');
    imports.set(entry,output.imports);
    for(const dependency of output.imports){
      const specifier=dependency.path;
      if(dependency.kind!=='import-statement'||!specifier.endsWith('.test.mjs')||!/^\.\.?\//.test(specifier))continue;
      const target=fs.realpathSync(path.resolve(path.dirname(entry),specifier));
      assert.ok(target.startsWith(root+path.sep),'Suite registration escapes tests: '+specifier);
      assert.ok(graph.has(target),'Suite registration does not name a discovered test: '+specifier);
      graph.get(entry).add(target);
    }
  }
  assert.equal(imports.size,files.length,'Parser omitted a suite');
  const roots=files.filter(file=>path.dirname(file)===root),reached=new Set(),pending=[...roots];
  while(pending.length){const file=pending.pop();if(reached.has(file))continue;reached.add(file);pending.push(...graph.get(file));}
  const nested=files.filter(file=>path.dirname(file)!==root);
  return {root,files,roots,nested,imports,graph,reached,missing:nested.filter(file=>!reached.has(file)).map(file=>path.relative(root,file))};
}
function requireRegistered(result){
  assert.deepEqual(result.missing,[],
    'Unregistered nested test suites: '+result.missing.join(', ')+'. Add explicit static imports to an existing root .test.mjs wrapper (or its registered suite chain).');
}
function fixture(t,files){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ta-suite-registration-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  for(const [name,content] of Object.entries(files)){
    const file=path.join(directory,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,"throw new Error('Parser fixtures must never execute');\n"+content+'\n');
  }
  return directory;
}

test('every nested specialist suite is statically reachable from the actual root test entry points',async t=>{
  const command=JSON.parse(fs.readFileSync(path.join(repository,'package.json'),'utf8')).scripts.test.trim().split(/\s+/);
  assert.equal(command[0],'node');assert.ok(command.includes('--test'));
  assert.deepEqual(command.slice(1).filter(argument=>!argument.startsWith('--')),['tests/*.test.mjs'],
    'Update this registration gate deliberately if npm test changes its entry-point contract');
  const result=await registrations(path.join(repository,'tests'));assert.ok(result.roots.length);requireRegistered(result);
  t.diagnostic(JSON.stringify({parser:'esbuild '+parserVersion,rootSuites:result.roots.length,nestedSuites:result.nested.length,
    parsedSuites:result.files.length,unregistered:result.missing,scope:'parse-only static test-to-test registration; no specialist suite executed by this gate'}));
});

test('parser retains static side effects, unused bindings and re-exports through transitive cycles without executing fixtures',async t=>{
  const directory=fixture(t,{
    'root.test.mjs':"import './specialist/first.test.mjs';\nimport {value} from './specialist/unused.test.mjs';\nexport {value as forwarded} from './specialist/reexport.test.mjs';",
    'specialist/first.test.mjs':"import './second.test.mjs';",
    'specialist/second.test.mjs':"import './first.test.mjs';",
    'specialist/unused.test.mjs':'export const value=1;',
    'specialist/reexport.test.mjs':'export const value=2;'
  });
  const result=await registrations(directory);requireRegistered(result);
  assert.equal(result.roots.length,1);assert.equal(result.nested.length,4);assert.equal(result.reached.size,5);
  assert.deepEqual(result.imports.get(path.join(directory,'root.test.mjs')).filter(row=>row.kind==='import-statement').map(row=>row.path),
    ['./specialist/first.test.mjs','./specialist/unused.test.mjs','./specialist/reexport.test.mjs']);
  assert.equal(fs.existsSync(path.join(directory,'.registration-parse-only')),false,'Parse-only mode wrote output files');
});

test('comments, strings, templates, dynamic imports and unreachable cycles cannot register specialist suites',async t=>{
  const directory=fixture(t,{
    'root.test.mjs':[
      "// import './specialist/comment.test.mjs';",
      "/* export {value} from './specialist/block.test.mjs'; */",
      'const text="import \'./specialist/string.test.mjs\'";',
      "const template=`import './specialist/template.test.mjs'`;",
      "export const later=()=>import('./specialist/dynamic.test.mjs');"
    ].join('\n'),
    'specialist/comment.test.mjs':'',
    'specialist/block.test.mjs':'export const value=1;',
    'specialist/string.test.mjs':'',
    'specialist/template.test.mjs':'',
    'specialist/dynamic.test.mjs':'',
    'specialist/cycle-a.test.mjs':"import './cycle-b.test.mjs';",
    'specialist/cycle-b.test.mjs':"import './cycle-a.test.mjs';"
  });
  const result=await registrations(directory),parsed=result.imports.get(path.join(directory,'root.test.mjs'));
  assert.equal(parsed.filter(row=>row.kind==='import-statement').length,0);
  assert.ok(parsed.some(row=>row.kind==='dynamic-import'&&row.path==='./specialist/dynamic.test.mjs'));
  assert.equal(result.reached.size,1);assert.equal(result.missing.length,7);
  assert.throws(()=>requireRegistered(result),/Unregistered nested test suites/);
  assert.equal(fs.existsSync(path.join(directory,'.registration-parse-only')),false,'Parse-only mode wrote output files');
});
