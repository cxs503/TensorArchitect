#!/usr/bin/env node
/** Export explicit reference fixtures, then invoke an independent native reader.
 * No vision provider is called and no candidate is described as an AI response.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createBuildingFromSketch} from '../dist/core/sketch-intake.js';
import {createConstructionContext,createConstructionPackage} from '../dist/core/construction-workflow.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const argumentsList=process.argv.slice(2),options={output:'docs/validation/construction',python:process.env.CONSTRUCTION_VALIDATION_PYTHON??null};
for(let index=0;index<argumentsList.length;index++){
  const argument=argumentsList[index];
  if(argument==='--output')options.output=argumentsList[++index];
  else if(argument==='--python')options.python=argumentsList[++index];
  else if(argument==='--created-at')options.createdAt=argumentsList[++index];
  else throw new RangeError('Unknown argument '+argument);
}
const output=path.resolve(root,options.output);
const createdAt=new Date(options.createdAt??Date.now()).toISOString();
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const readJSON=async filename=>JSON.parse(await fs.readFile(filename,'utf8'));
const writeJSON=async(filename,value)=>fs.writeFile(filename,JSON.stringify(value,null,2)+'\n');

async function collectDependencies(filename,paths=new Set()){
  const absolute=path.resolve(filename);if(paths.has(absolute))return paths;paths.add(absolute);
  const source=await fs.readFile(absolute,'utf8');
  for(const match of source.matchAll(/(?:from\s+|import\s*)['"](\.[^'"]+)['"]/g)){
    const target=path.resolve(path.dirname(absolute),match[1]);
    if(target.endsWith('.js')||target.endsWith('.mjs'))await collectDependencies(target,paths);
  }
  return paths;
}

const sourcePaths=await collectDependencies(fileURLToPath(import.meta.url));
sourcePaths.add(path.join(root,'scripts/verify-construction-package.py'));
sourcePaths.add(path.join(root,'examples/sketch-intake/manifest.json'));
sourcePaths.add(path.join(root,'examples/sketch-intake/generate-fixtures.py'));
const fixtureManifest=await readJSON(path.join(root,'examples/sketch-intake/manifest.json'));
for(const fixture of fixtureManifest.cases){
  sourcePaths.add(path.join(root,'examples/sketch-intake',fixture.expectedCandidate));
  sourcePaths.add(path.join(root,'examples/sketch-intake',fixture.image));
  sourcePaths.add(path.join(root,'examples/sketch-intake',fixture.id+'.dxf'));
}
const hashes=async()=>Object.fromEntries(await Promise.all([...sourcePaths].sort().map(async filename=>[path.relative(root,filename),sha256(await fs.readFile(filename))])));
const sourceHashes=await hashes();
await fs.mkdir(output,{recursive:true});
const cases=[];
for(const fixture of fixtureManifest.cases){
  const candidatePath=path.join(root,'examples/sketch-intake',fixture.expectedCandidate),candidate=await readJSON(candidatePath);
  assert.equal(candidate.recognition.executed,false,'Reference candidates must not claim vision execution.');
  assert.equal(sha256(await fs.readFile(path.join(root,'examples/sketch-intake',fixture.image))),candidate.source.sha256);
  cases.push({id:fixture.id,fixture,candidate,variant:'unchanged-programmatic-reference'});
  if(fixture.id==='l-plan'){
    const withRoom=structuredClone(candidate);
    withRoom.spaces.push({id:'fixture-room',name:'显式空间计量验证房间',kind:'other',polygon:[[160,160],[360,160],[360,260],[160,260]],selected:true,evidence:'Explicit synthetic room added for nonphysical-space accounting only; not image recognition.'});
    withRoom.diagnostics.push({code:'accounting-room-variant',message:'独立计量验证变体：明确增加内部矩形房间，不作为视觉识别或实际建筑设计。'});
    cases.push({id:'l-plan-room',fixture,candidate:withRoom,variant:'explicit-room-accounting-reference'});
  }
}

const records=[];
for(const entry of cases){
  const directory=path.join(output,entry.id);await fs.mkdir(directory,{recursive:true});
  const confirmation={name:entry.id+' · 明确参考几何交付验证',calibration:entry.fixture.calibration,...entry.fixture.confirmedFixtureOnlyInputs,geometryConfirmed:true,openingHeights:{}};
  const project=createBuildingFromSketch(entry.candidate,confirmation);
  const context=createConstructionContext(project,{
    location:'程序化验证，非真实工程地点',
    measurement:{rule:{id:'fixture-volume-union',name:'测试构件优先保留',source:'此脚本的明确验证条件；非法定计量依据',basis:'独立比较原生实体并集，空间不计实体材料体积。',confirmed:true}},
    budget:{currency:'CNY',limit:null,stage:'drawing-budget',scope:'仅设置一项故意缺报价的楼板测试清单，其他专业未配置。',scopeDeclaredComplete:false,measurementMode:'raw',items:[{
      id:'UNPRICED-SLAB',name:'故意未报价的楼板计量验证项',discipline:'structure',objectIds:['sketch-slab'],unit:'m³',quantitySource:'netVolume',quantity:null,unitRate:null,currency:'CNY',kind:'material',factor:1,priceSource:'',priceDate:null,measurementBasis:'程序化参考楼板的原始体积；单价故意缺失以验证未知状态'
    }]}
  });
  const delivery=await createConstructionPackage(project,context,{createdAt});
  assert.equal(delivery.report.budget.status,'incomplete');
  assert.equal(delivery.report.budget.totalCost,null);
  assert.equal(delivery.report.budget.rows[0].cost,null);
  assert.equal(delivery.report.summary.readyForConstruction,false);
  assert.equal(delivery.report.quantities.rows.filter(row=>['slab','roof'].includes(row.category)&&row.physical).length,1,'The suppressed rectangular planning slab must not be counted.');
  assert.ok(delivery.report.quantities.rows.filter(row=>row.category==='space').every(row=>!row.physical));
  for(const file of delivery.files)await fs.writeFile(path.join(directory,file.name),file.content);
  await fs.writeFile(path.join(directory,'package.zip'),delivery.bytes);
  await writeJSON(path.join(directory,'candidate.reference.json'),entry.candidate);
  await writeJSON(path.join(directory,'confirmation.reference.json'),confirmation);
  records.push({
    id:entry.id,fixtureId:entry.fixture.id,variant:entry.variant,
    candidateProvenance:'programmatically authored reference; not a model response',
    visionExecuted:false,
    referenceCandidateFile:entry.id+'/candidate.reference.json',
    referenceCandidateSHA256:sha256(await fs.readFile(path.join(directory,'candidate.reference.json'))),
    confirmationFile:entry.id+'/confirmation.reference.json',
    confirmationSHA256:sha256(await fs.readFile(path.join(directory,'confirmation.reference.json'))),
    sourceCandidate:path.relative(root,path.join(root,'examples/sketch-intake',entry.fixture.expectedCandidate)),
    sourceImage:path.relative(root,path.join(root,'examples/sketch-intake',entry.fixture.image)),
    sourceImageSHA256:entry.candidate.source.sha256,
    sourceDXF:path.relative(root,path.join(root,'examples/sketch-intake',entry.fixture.id+'.dxf')),
    referenceOutlineAreaM2:entry.fixture.referenceOutlineAreaM2,
    package:entry.id+'/package.zip',packageSHA256:delivery.zipSHA256,packageBytes:delivery.bytes.length,
    projectId:project.id,projectRevision:project.revision,projectKey:delivery.manifest.projectKey,
    sheetCount:delivery.report.drawings.sheets.length,wallCount:entry.candidate.walls.filter(row=>row.selected).length,
    roomCount:entry.candidate.spaces.filter(row=>row.selected).length,
    budgetStatus:delivery.report.budget.status,readyForConstruction:false
  });
}
const sourceAfter=await hashes(),unchanged=JSON.stringify(sourceHashes)===JSON.stringify(sourceAfter);
const git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'});
await writeJSON(path.join(output,'generation.json'),{
  format:'tensorarchitect-construction-reference-export',schemaVersion:1,createdAt,
  status:unchanged?'generated':'source-changed',visionExecuted:false,
  purpose:'Independent file and geometry validation from explicitly authored reference candidates. No image recognition or engineering approval claimed.',
  gitRevision:git.status===0?git.stdout.trim():null,nodeVersion:process.version,
  sourceHashes,sourceUnchangedDuringGeneration:unchanged,cases:records,
  limitations:['These are synthetic software fixtures, not actual building designs.','No AI model or vision provider was run.','The checker validates bounded geometry, exchange units, quantity accounting and unknown budget status; it does not validate structural, MEP or code design.']
});
assert.ok(unchanged,'Source files changed during fixture generation; rerun against a stable source state.');
if(options.python){
  const check=spawnSync(options.python,[path.join(root,'scripts/verify-construction-package.py'),'--directory',output,'--repository',root],{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});
  if(check.stdout)process.stdout.write(check.stdout);
  if(check.stderr)process.stderr.write(check.stderr);
  if(check.status!==0)throw new Error('Independent construction package validation failed with exit '+check.status);
}else{
  console.log(JSON.stringify({status:'generated-independent-readback-not-run',output,cases:records.length,visionExecuted:false}));
  console.log('Run with --python pointing to an environment containing IfcOpenShell, ezdxf, numpy and Shapely for independent acceptance.');
}
