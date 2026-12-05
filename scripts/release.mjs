import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DEFAULT_MODEL, evaluate, ENGINE_VERSION } from '../dist/core/physics.js';
import { generateCandidates } from '../dist/core/optimizer.js';
import { createProject, serializeProject, exportReport, exportCSV, exportDXF, exportOBJ } from '../dist/core/project.js';

const root = path.resolve(import.meta.dirname,'..');
const write = (relative,value) => { const file = path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value); };
const baseline = evaluate(DEFAULT_MODEL), search = generateCandidates(DEFAULT_MODEL);
const project = createProject(DEFAULT_MODEL);
project.saved = search.candidates.map(c=>({id:c.id,name:c.label,model:c.model}));
write('dist/example.tensorarchitect.json',serializeProject(project));
write('dist/downloads/TensorArchitect-example.tensorarchitect.json',serializeProject(project));
write('dist/downloads/TensorArchitect-example-report.html',exportReport(project,baseline,baseline));
write('dist/downloads/TensorArchitect-example.csv',exportCSV(baseline));
write('dist/downloads/TensorArchitect-example.dxf',exportDXF(DEFAULT_MODEL));
write('dist/downloads/TensorArchitect-example.obj',exportOBJ(DEFAULT_MODEL));
write('dist/downloads/TensorArchitect-benchmark.json',JSON.stringify({kind:'parameterized-design-scenario',baseline,search},null,2)+'\n');
const copyDocs = () => {
  for(const name of fs.readdirSync(path.join(root,'docs'))) {
    if(!fs.statSync(path.join(root,'docs',name)).isFile()) continue;
    fs.mkdirSync(path.join(root,'dist/docs'),{recursive:true});
    fs.copyFileSync(path.join(root,'docs',name),path.join(root,'dist/docs',name));
  }
};
copyDocs();
// The source archive is rebuilt after validation; create it once so link checks are meaningful.
function archive() {
  const r=spawnSync('python',['scripts/source-archive.py'],{cwd:root,encoding:'utf8'});
  if(r.status!==0)throw new Error(r.stderr);
}
archive();
write('dist/validation.json','{}\n');
const check=spawnSync(process.execPath,['scripts/check.mjs'],{cwd:root,encoding:'utf8'});
if(check.status!==0){process.stdout.write(check.stdout);process.stderr.write(check.stderr);process.exit(check.status||1);}
const summary=JSON.parse(check.stdout.trim().split('\n').at(-1));
const sources=['dist/app.js','dist/worker.js','dist/viewer.js','dist/core/physics.js','dist/core/geometry.js','dist/core/optimizer.js','dist/core/project.js','dist/core/session.js'];
const sourceHashes=Object.fromEntries(sources.map(p=>[p,createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')]));
const reference=JSON.parse(fs.readFileSync(path.join(root,'docs/validation-results.json'),'utf8'));
const record={schemaVersion:1,version:'0.1.0',engineVersion:ENGINE_VERSION,generatedAt:new Date().toISOString(),runtime:process.version,sourceRevision:process.env.GITHUB_SHA || null,
  tests:summary.tests,syntaxFiles:summary.syntaxFiles,sourceHashes,independentNumerics:reference,
  browserQA:JSON.parse(fs.readFileSync(path.join(root,'docs/browser-qa.json'),'utf8')),
  scope:'Simplified representative-window design scenario. No actual building/weather validation, full daylight factor, annual energy, code approval or LLM service.'};
write('dist/validation.json',JSON.stringify(record,null,2)+'\n');
write('docs/release-validation.json',JSON.stringify(record,null,2)+'\n');
copyDocs();archive();
console.log(JSON.stringify({status:'release-ready',version:'0.1.0',tests:summary.tests,baselineSolar:baseline.selected.solar.transmittedKWhM2Facade,candidates:search.candidates.length}));
