import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const modules=[
  ['reinforcement-design.js','listReinforcementDesignTools'],
  ['production-tools.js','listProductionTools'],
  ['design-production.js',null],
  ['agent-tool-catalog.js','listAgentTools'],
];

// A fresh process is essential: a cached ESM dependency would hide the startup
// operation that Workers reject before a request handler can run. These probes
// supplement, rather than replace, the separate actual workerd startup gate.
for(const [file,list] of modules)test(file+' initializes without request-only APIs',()=>{
  const url=new URL('dist/core/'+file,root).href;
  const code=`
    import assert from 'node:assert/strict';
    const attempts=[];
    const deny=name=>(...args)=>{attempts.push(name);throw new Error('Forbidden during module initialization: '+name);};
    Object.defineProperty(globalThis,'crypto',{configurable:true,value:{
      randomUUID:deny('crypto.randomUUID'),
      getRandomValues:deny('crypto.getRandomValues'),
      subtle:new Proxy({},{get:(_,name)=>deny('crypto.subtle.'+String(name))}),
    }});
    Math.random=deny('Math.random');
    for(const name of ['fetch','setTimeout','setInterval'])globalThis[name]=deny(name);
    const module=await import(${JSON.stringify(url)});
    const list=${JSON.stringify(list)};
    if(list){
      const tools=module[list]();
      assert.ok(tools.some(tool=>tool.id==='structure.rc.detailing.straight'));
      const example=tools.find(tool=>tool.id==='structure.rc.detailing.straight').inputExample;
      assert.equal(example.project.id,'SYNTHETIC-REINFORCEMENT-PRODUCTION');
      assert.equal(example.hostId,'BIM-L01-beam-1');
    }
    assert.deepEqual(attempts,[],'even a swallowed startup API error must fail this check');
  `;
  const result=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:root,encoding:'utf8',timeout:20000});
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,0,result.stderr||result.stdout);
});

test('reinforcement example preserves the complete public input except its formerly random project identity',async()=>{
  const {listReinforcementDesignTools,detailStraightReinforcement}=await import('../dist/core/reinforcement-design.js');
  const workspace=JSON.parse(readFileSync(new URL('examples/design-production-workspace.json',root),'utf8'));
  const oldInput=workspace.tasks.find(task=>task.toolId==='structure.rc.detailing.straight').input;
  const input=listReinforcementDesignTools()[0].inputExample;
  assert.equal(input.project.id,'SYNTHETIC-REINFORCEMENT-PRODUCTION');
  const normalized=structuredClone(input);
  normalized.project.id=oldInput.project.id;
  assert.deepEqual(normalized,oldInput);
  const before=await detailStraightReinforcement(oldInput),after=await detailStraightReinforcement(input);
  assert.equal(after.status,'calculated');
  assert.deepEqual(after.results.bars,before.results.bars);
  assert.deepEqual(after.diagrams,before.diagrams);
  for(const key of ['totalLengthM','totalVolumeM3','totalMassKg'])assert.equal(after.results[key],before.results[key]);
  input.project.bim.elements[0].name='caller-local edit';
  assert.notEqual(listReinforcementDesignTools()[0].inputExample.project.bim.elements[0].name,'caller-local edit');
});

test('request-time BIM creation still obtains real random project IDs',async()=>{
  const {createBimProject,createBimDemoProject}=await import('../dist/core/bim-model.js');
  const original=Object.getOwnPropertyDescriptor(globalThis,'crypto'),nativeCrypto=globalThis.crypto;
  let randomCalls=0;
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:{
    randomUUID(...args){randomCalls++;return nativeCrypto.randomUUID(...args);},
  }});
  try{
    const projects=[createBimProject(),createBimProject(),createBimDemoProject(),createBimDemoProject()];
    assert.equal(randomCalls,4);
    assert.equal(new Set(projects.map(project=>project.id)).size,4);
    for(const project of projects)assert.match(project.id,/^bim-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(createBimDemoProject({id:'EXPLICIT-REQUEST-ID'}).id,'EXPLICIT-REQUEST-ID');
    assert.equal(randomCalls,4,'an explicit identity does not request random bytes');
  }finally{
    Object.defineProperty(globalThis,'crypto',original);
  }
});
