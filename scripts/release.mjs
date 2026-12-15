/** Build both workbenches, execute the repository checks and package evidence. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DEFAULT_MODEL, evaluate, ENGINE_VERSION } from '../dist/core/physics.js';
import { generateCandidates } from '../dist/core/optimizer.js';
import { createProject, serializeProject, exportReport, exportCSV, exportDXF, exportOBJ } from '../dist/core/project.js';
import { DEFAULT_SCENE, SCENE_ENGINE_VERSION } from '../dist/core/facade-scene.js';
import { createBuildingProject, analyzeBuildingProject, BUILDING_PROJECT_VERSION } from '../dist/core/building-project.js';
import { serializeBuildingProject, parseBuildingProject, createBuildingDelivery } from '../dist/core/building-io.js';
import { BUILDING_FAMILIES, TYPOLOGY_AXES, resolveBuildingProfile, createProjectForType, evaluateTypeRequirements } from '../dist/core/building-types.js';
import { ARCHITECTURE_CASES } from '../dist/core/architecture-cases.js';
import { createMassingStudy, serializeMassingStudy, massingMesh, analyzeMassingStudy, MASSING_STRATEGIES } from '../dist/core/architecture-massing.js';
import { searchScene } from '../dist/core/facade-search.js';
import { createFacadeProject, parseFacadeProject, serializeFacadeProject, windowCsvTemplate, createDelivery } from '../dist/core/facade-io.js';
import { writeDesignPresetValidation } from './validate-design-presets.mjs';
import {createBimDemoProject,runBimChecks,createBimIssueFromClash,bimQuantities} from '../dist/core/bim-model.js';
import {createBimDelivery,readBCFArchive} from '../dist/core/bim-exchange.js';
import {measureBimQuantities,priceBimMeasurement} from '../dist/core/bim-measurement.js';
import {exportInformationIDS} from '../dist/core/bim-rules.js';
import {beginRelease, failRelease, completeRelease, checkReleaseDependencies, releaseRuntimeHashes} from './release-receipt.mjs';
import {preparePDFJSAssets} from './vendor-pdfjs.mjs';
import {restoreNativeDwgAssets} from './restore-native-dwg-assets.mjs';

import {packageProjectTools} from './package-project-tools.mjs';

const root = path.resolve(import.meta.dirname, '..');
preparePDFJSAssets(root);
// Restore only the independently validated immutable runtime before binding
// the release receipt and static-source hashes. A missing/bad pin fails closed.
await restoreNativeDwgAssets({projectRoot: root});
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(version)) throw new Error('Invalid release version');
// Refresh every shipped entry before the release and runtime hashes are bound.
// Generated downloads are replaced below, so old static links cannot be retained.
const entryDirectory = path.join(root, 'dist');
const downloadVersion = /(\bdownloads\/TensorArchitect-v)\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+?)??(?=-(?:source|example|benchmark|delivery|agent|building|school|bim|blender)(?=[-./])|\/)/g;
for (const entry of fs.readdirSync(entryDirectory, {withFileTypes: true})) {
  if (!entry.isFile() || !/\.(?:html|js)$/.test(entry.name)) continue;
  const filename = path.join(entryDirectory, entry.name), before = fs.readFileSync(filename, 'utf8');
  const after = before.replace(downloadVersion, (_, prefix) => prefix + version);
  if (after !== before) fs.writeFileSync(filename, after);
}
// Capture source changes before replacing the generated directories. One shipped
// evidence file in dist/docs is tracked and restored during packaging.
function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const gitCommit = git(['rev-parse', 'HEAD']);
const gitState = git(['status', '--porcelain', '--untracked-files=normal']);
const sourceDirty = gitState === null ? null : Boolean(gitState);
const releaseSession = beginRelease(root, version);
let releaseCompleted = false;
process.on('exit', () => {
  if (!releaseCompleted) failRelease(root, releaseSession);
});
const dependencyValidation = checkReleaseDependencies(root);
// These ignored directories contain only generated release copies. Recreate
// them so a second build cannot embed an older release ZIP or stale evidence.
for (const relative of ['dist/downloads', 'dist/docs']) {
  const directory = path.join(root, relative), stat = fs.lstatSync(directory, {throwIfNoEntry: false});
  if (stat && !stat.isDirectory()) throw new Error('Generated output must be a real directory: ' + relative);
  fs.rmSync(directory, {recursive: true, force: true});
  fs.mkdirSync(directory, {recursive: true});
}
const generatedAt = releaseSession.generatedAt;
const hash = data => createHash('sha256').update(data).digest('hex');
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const json = (relative, value) => write(relative, JSON.stringify(value, null, 2) + '\n');
const runtimeHashes = () => releaseRuntimeHashes(root);
const sourceHashes = runtimeHashes();
const sourceContentSHA256 = hash(JSON.stringify(sourceHashes));
let worldAssetIntegrity = {status:'not-applicable'};
if(fs.existsSync(path.join(root,'dist/world.html'))){
  const check=spawnSync(process.execPath,['scripts/check-world-models.mjs'],{cwd:root,encoding:'utf8'});
  if(check.status!==0)throw new Error(check.stderr||check.error?.message||'World model delivery is incomplete');
  worldAssetIntegrity={...JSON.parse(check.stdout.trim().split('\n').at(-1)),execution:'this-release-saved-evidence-integrity-check-no-render'};
}
let blenderAssetIntegrity = {status: 'not-applicable'};
if (fs.existsSync(path.join(root, 'docs/blender-render-manifest.json'))) {
  const check = spawnSync(process.execPath, ['scripts/check-blender-evidence.mjs'], {cwd: root, encoding: 'utf8'});
  if (check.status !== 0) throw new Error(check.stderr || check.error?.message || 'Stored Blender evidence does not match its source and artifacts');
  blenderAssetIntegrity = {...JSON.parse(check.stdout), execution: 'this-release-saved-evidence-integrity-check-no-render'};
}

const sourceRevision = process.env.SOURCE_REVISION || process.env.GITHUB_SHA ||
  (gitCommit ? `${gitCommit}${sourceDirty ? '+dirty' : ''}` : `source-${sourceContentSHA256}`);

function evidence(relative) {
  const filename = path.join(root, relative);
  if (!fs.existsSync(filename)) return { status: 'pending', source: relative,
    note: 'No evidence record exists in this source checkout; no verification is implied.' };
  const bytes = fs.readFileSync(filename);
  return { status: 'recorded', source: relative, sha256: hash(bytes),
    record: JSON.parse(bytes.toString('utf8')),
    execution: 'historical-record-not-rerun',
    note: 'Stored independently executed record. The release command does not rerun its external solver or manual browser session.' };
}

// A separately executed browser/model session is current only when its record
// names this exact runtime source. Missing or stale records do not prevent an
// offline software build, and never become a claimed execution of this build.
function currentSourceEvidence(relative) {
  const saved=evidence(relative);
  if(saved.status==='pending')return {...saved,execution:'not-executed',sourceMatches:false};
  const sourceMatches=saved.record.version===version&&saved.record.sourceContentSHA256===sourceContentSHA256;
  return {...saved,status:sourceMatches?'recorded':'pending-source-match',sourceMatches,
    execution:sourceMatches?'separately-executed-current-source':'recorded-other-source',
    note:sourceMatches
      ? 'A separately executed session record matches this release version and exact runtime source hash. This build did not rerun the session; its actual steps and outcome remain in the record.'
      : 'The saved session is retained, but its version or runtime source hash does not match this build. No current-source execution is implied.'};
}

// Geometry, solvers and imported-file validators declare the files they used.
// Match that explicit subset, including tests, schemas and WASM, without
// pretending it covers every UI or deployment source in the runtime digest.
function scopedSourceEvidence(relative, declaredHashes) {
  const saved=evidence(relative);
  if(saved.status==='pending')return {...saved,execution:'not-executed',sourceMatches:false,sourceMatchScope:'declared-file-subset'};
  const files=declaredHashes??saved.record.sourceHashes??saved.record.sourceFiles;
  if(!files||typeof files!=='object'||Array.isArray(files)||!Object.keys(files).length)
    return {...saved,status:'pending-source-match',execution:'recorded-without-source-file-binding',sourceMatches:false,sourceMatchScope:'unbound',resultStatus:saved.record.status??null,
      note:'This is a retained execution record without a declared file-hash map. It has not been promoted to current-source evidence.'};
  const mismatches=[];
  for(const [name,expected] of Object.entries(files)) {
    const safe=typeof name==='string'&&!name.includes('\\')&&!path.posix.isAbsolute(name)&&path.posix.normalize(name)===name&&!name.startsWith('../')&&name!=='.';
    const filename=safe?path.join(root,name):null;
    if(!safe||!/^([a-f0-9]{64})$/.test(expected)||!fs.statSync(filename,{throwIfNoEntry:false})?.isFile()||hash(fs.readFileSync(filename))!==expected)mismatches.push(name);
  }
  const sourceMatches=mismatches.length===0;
  return {...saved,status:sourceMatches?'recorded':'pending-source-match',sourceMatches,sourceMatchScope:'declared-file-subset',
    declaredSourceFiles:Object.keys(files),sourceMismatches:mismatches,resultStatus:saved.record.status??null,
    execution:sourceMatches?'separately-executed-current-source-subset':'recorded-other-source',
    note:sourceMatches?'Every source file declared by this separately executed record matches. Only that declared scope is covered; this build did not rerun the recorded external solver or browser session.'
      :'The retained record does not match every declared source file. No current-source execution is implied.'};
}

function currentBimCloudEvidence() {
  const relative='docs/bim-cloudflare-live-validation.json',saved=evidence(relative);
  return saved.record?.sourceContentSHA256?currentSourceEvidence(relative):scopedSourceEvidence(relative);
}

function copyDownload(source,destination) {
  const bytes=fs.readFileSync(path.join(root,source));write('dist/'+destination,bytes);
  return {path:destination,source,sha256:hash(bytes),bytes:bytes.length};
}

function packageReviewedPdf() {
  const saved=evidence('docs/bim-integrated-pdf-validation.json'),pdf='artifacts/bim-integrated/output/pdf/BIM-drawing-book.pdf',html='artifacts/bim-integrated/BIM-drawing-book.html';
  if(saved.status==='pending')return {...saved,execution:'not-executed',available:false};
  const issues=[],r=saved.record;
  if(!fs.existsSync(path.join(root,pdf)))issues.push('reviewed PDF artifact is absent from this checkout');
  else if(hash(fs.readFileSync(path.join(root,pdf)))!==r.pdfSHA256)issues.push('PDF bytes differ from the reviewed record');
  if(!fs.existsSync(path.join(root,html))||hash(fs.readFileSync(path.join(root,html)))!==r.sourceHTMLSHA256)issues.push('freshly generated HTML differs from the reviewed print source');
  if(hash(fs.readFileSync(path.join(root,'scripts/render-bim-drawing-book.mjs')))!==r.renderScriptSHA256)issues.push('PDF renderer script differs from the reviewed record');
  if(r.status!=='passed'||r.pageCount!==7||r.visualReview?.status!=='passed')issues.push('seven-page automated and visual acceptance is not recorded');
  if(issues.length)return {...saved,status:'pending-artifact-match',execution:'not-executed',available:false,issues,
    note:'The release did not print or visually review a PDF. No PDF was published; the retained record remains historical until its artifact and current HTML match.'};
  const artifact=copyDownload(pdf,`downloads/TensorArchitect-v${version}-bim-integrated-drawings.pdf`);
  return {...saved,status:'recorded',execution:'separately-printed-current-html',available:true,sourceMatchScope:'print-source-html-and-render-script',artifact,
    note:'The exact previously printed and visually reviewed PDF was copied after byte, current HTML and renderer-script hash checks. This release did not rerender it.'};
}

function copyDocs() {
  const docs = path.join(root, 'docs');
  fs.mkdirSync(path.join(root, 'dist/docs'), { recursive: true });
  for (const name of fs.readdirSync(docs)) {
    if (name !== 'project-worker-validation.json' && fs.statSync(path.join(docs, name)).isFile())
      fs.copyFileSync(path.join(docs, name), path.join(root, 'dist/docs', name));
  }
  for(const name of ['agent-scene','construction','sketch-intake']){
    const evidenceFolder=path.join(docs,'validation',name);
    if(fs.existsSync(evidenceFolder))fs.cpSync(evidenceFolder,path.join(root,'dist/docs/validation',name),{recursive:true});
  }
}

function sourceArchive() {
  const r = spawnSync(process.env.PYTHON || 'python', ['scripts/source-archive.py'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || r.error?.message || 'Source archive failed');
}

// The legacy examples retain their existing filenames for v0.1 imports.
const legacyBaseline = evaluate(DEFAULT_MODEL);
const legacySearch = generateCandidates(DEFAULT_MODEL);
const legacyProject = createProject(DEFAULT_MODEL);
legacyProject.saved = legacySearch.candidates.map(c => ({ id: c.id, name: c.label, model: c.model }));
write('dist/example.tensorarchitect.json', serializeProject(legacyProject));
write('dist/downloads/TensorArchitect-example.tensorarchitect.json', serializeProject(legacyProject));
write('dist/downloads/TensorArchitect-example-report.html', exportReport(legacyProject, legacyBaseline, legacyBaseline));
write('dist/downloads/TensorArchitect-example.csv', exportCSV(legacyBaseline));
write('dist/downloads/TensorArchitect-example.dxf', exportDXF(DEFAULT_MODEL));
write('dist/downloads/TensorArchitect-example.obj', exportOBJ(DEFAULT_MODEL));
json('dist/downloads/TensorArchitect-benchmark.json', { kind: 'parameterized-design-scenario',
  engineVersion: ENGINE_VERSION, baseline: legacyBaseline, search: legacySearch });

// v0.2 uses one shared explicit scene; search.baseline is its evaluated result.
const facadeSearch = searchScene(DEFAULT_SCENE, { quality: 'standard' });
const facadeBaseline = facadeSearch.baseline;
const facadeProject = createFacadeProject(DEFAULT_SCENE);
facadeProject.saved = facadeSearch.candidates.map(c => ({ id: c.id, name: c.label,
  scene: c.scene, createdAt: generatedAt }));
facadeProject.updatedAt = generatedAt;
write('dist/facade-example.tensorarchitect.json', serializeFacadeProject(facadeProject));
write(`dist/downloads/TensorArchitect-v${version}-example.tensorarchitect.json`, serializeFacadeProject(facadeProject));
const agentExampleFile = path.join(root, 'examples/agent-design-example.tensorarchitect.json');
if (fs.existsSync(agentExampleFile)) {
  const agentExample = parseFacadeProject(fs.readFileSync(agentExampleFile, 'utf8'));
  write(`dist/downloads/TensorArchitect-v${version}-agent-example.tensorarchitect.json`, serializeFacadeProject(agentExample));
}
write('dist/downloads/facade-windows.csv', windowCsvTemplate(DEFAULT_SCENE));
json(`dist/downloads/TensorArchitect-v${version}-benchmark.json`, {
  kind: 'validation-example', isRealProject: false, engineVersion: SCENE_ENGINE_VERSION,
  sourceRevision, baseline: facadeBaseline, search: facadeSearch,
});
const delivery = await createDelivery(facadeProject, facadeBaseline, { sourceRevision, baselineResult: facadeBaseline });
const deliveryName = `TensorArchitect-v${version}-delivery.zip`;
write(`dist/downloads/${deliveryName}`, delivery.zip);
for (const file of delivery.files) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(file.name)) throw new Error(`Unexpected delivery filename: ${file.name}`);
  write(`dist/downloads/TensorArchitect-v${version}/${file.name}`, file.content);
}
const deliveryMetadata = { path: `downloads/${deliveryName}`, sha256: hash(delivery.zip),
  bytes: delivery.zip.byteLength, manifestSHA256: delivery.manifestSHA256 || null,
  manifestRunId: delivery.manifest.runId ?? null, files: delivery.files.map(file => file.name) };
// An independent reader checks the exact ZIP generated above. The optional DXF
// parser reports not-run when unavailable unless the caller requires it.
const fileCheckArgs = ['scripts/validate-facade-files.py', '--zip', `dist/downloads/${deliveryName}`,
  '--out', 'docs/facade-file-validation.json'];
if (process.env.TENSORARCHITECT_REQUIRE_EZDXF === '1') fileCheckArgs.push('--require-ezdxf');
const fileCheck = spawnSync(process.env.PYTHON || 'python', fileCheckArgs,
  { cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
if (fileCheck.status !== 0) throw new Error(fileCheck.stderr || fileCheck.error?.message || 'Independent delivery validation failed');
const checkedDelivery = JSON.parse(fs.readFileSync(path.join(root, 'docs/facade-file-validation.json'), 'utf8'));
if (checkedDelivery.artifactSHA256 !== deliveryMetadata.sha256) throw new Error('Independent reader validated a different delivery artifact');

// Project-level model and its semantic exchange are independently read, not inferred from export success.
const buildingProject = createBuildingProject();
write('dist/building-example.tensorarchitect.json', serializeBuildingProject(buildingProject));
write(`dist/downloads/TensorArchitect-v${version}-building-example.tensorarchitect.json`, serializeBuildingProject(buildingProject));
const buildingAgentExampleFile = path.join(root, 'examples/building-agent-example.tensorarchitect-building.json');
if(fs.existsSync(buildingAgentExampleFile))write(`dist/downloads/TensorArchitect-v${version}-building-agent-example.tensorarchitect-building.json`,
  serializeBuildingProject(parseBuildingProject(fs.readFileSync(buildingAgentExampleFile,'utf8'))));
const schoolAgentExampleFile = path.join(root, 'examples/school-agent-example.tensorarchitect-building.json');
if(fs.existsSync(schoolAgentExampleFile))write(`dist/downloads/TensorArchitect-v${version}-school-agent-example.tensorarchitect-building.json`,
  serializeBuildingProject(parseBuildingProject(fs.readFileSync(schoolAgentExampleFile,'utf8'))));
const engineeringAgentExampleFile = path.join(root, 'examples/school-engineering-agent-example.tensorarchitect-building.json');
if(fs.existsSync(engineeringAgentExampleFile))write(`dist/downloads/TensorArchitect-v${version}-school-engineering-agent-example.tensorarchitect-building.json`,
  serializeBuildingProject(parseBuildingProject(fs.readFileSync(engineeringAgentExampleFile,'utf8'))));
const buildingDelivery = await createBuildingDelivery(buildingProject, { sourceRevision });
const buildingDeliveryName = `TensorArchitect-v${version}-building-delivery.zip`;
write(`dist/downloads/${buildingDeliveryName}`, buildingDelivery.zip);
for(const file of buildingDelivery.files)write(`dist/downloads/TensorArchitect-v${version}-building/${file.name}`,file.content);
const buildingDeliveryMetadata = {path:`downloads/${buildingDeliveryName}`,sha256:hash(buildingDelivery.zip),bytes:buildingDelivery.zip.byteLength,files:buildingDelivery.files.map(file=>file.name)};
const buildingArgs=['scripts/validate-building-files.py','--zip',`dist/downloads/${buildingDeliveryName}`,'--output','docs/building-file-validation.json'];
if(process.env.TENSORARCHITECT_REQUIRE_IFC==='1')buildingArgs.push('--require-ifc');
const buildingCheck=spawnSync(process.env.PYTHON||'python',buildingArgs,{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024});
if(buildingCheck.status!==0)throw new Error(buildingCheck.stderr||buildingCheck.error?.message||'Independent building exchange validation failed');
const buildingFileRecord=JSON.parse(fs.readFileSync(path.join(root,'docs/building-file-validation.json'),'utf8'));
if(buildingFileRecord.zipSHA256!==buildingDeliveryMetadata.sha256)throw new Error('Independent reader validated a different building delivery');

// Full BIM exchange is independently parsed against this exact native project.
let bimProject=createBimDemoProject({id:'release-bim-office'});
const bimCheckResults=runBimChecks(bimProject,{clearance:0});
const demoClash=bimCheckResults.clashes.find(c=>c.kind==='hard'&&[c.aId,c.bId].some(id=>id.includes('-duct-')));
if(!demoClash)throw new Error('BIM demonstration is missing its expected real coordination conflict');
bimProject=createBimIssueFromClash(bimProject,demoClash,{title:'示例：送风管与结构协调'});
const bimDelivery=await createBimDelivery(bimProject),bimDeliveryName=`TensorArchitect-v${version}-bim-delivery.zip`;
write(`dist/downloads/${bimDeliveryName}`,bimDelivery);
write('dist/bim-example.tensorarchitect-building.json',serializeBuildingProject(bimProject));
write(`dist/downloads/TensorArchitect-v${version}-bim-example.tensorarchitect-building.json`,serializeBuildingProject(bimProject));
const bimCheck=spawnSync(process.env.PYTHON||'python',['scripts/validate-bim-files.py','--zip',`dist/downloads/${bimDeliveryName}`,'--output','docs/bim-file-validation.json'],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024});
if(bimCheck.status!==0)throw new Error(bimCheck.stderr||bimCheck.stdout||bimCheck.error?.message||'Independent BIM IFC/BCF verification failed');
const bimFileRecord=JSON.parse(fs.readFileSync(path.join(root,'docs/bim-file-validation.json'),'utf8'));
if(bimFileRecord.status!=='passed')throw new Error('BIM independent verification did not pass');
const bimDeliveryMetadata={path:`downloads/${bimDeliveryName}`,sha256:hash(bimDelivery),bytes:bimDelivery.byteLength,objects:bimQuantities(bimProject).rows.length,nativeElements:bimProject.bim.elements.length};
if(bimFileRecord.zipSHA256&&bimFileRecord.zipSHA256!==bimDeliveryMetadata.sha256)throw new Error('BIM reader validated a different artifact');

// Recreate and independently verify the current integrated project and all 33
// delivery members. Stored browser, PDF, Blender and cloud records are handled
// separately below; none of those sessions is implied by this command.
const integratedCheck=spawnSync(process.execPath,['scripts/validate-bim-integrated.mjs'],{cwd:root,encoding:'utf8',maxBuffer:12*1024*1024});
if(integratedCheck.status!==0)throw new Error(integratedCheck.stderr||integratedCheck.stdout||integratedCheck.error?.message||'Independent integrated BIM verification failed');
const integratedValidation=scopedSourceEvidence('docs/bim-integrated-validation.json');
if(!integratedValidation.sourceMatches||integratedValidation.record.status!=='passed')throw new Error('Integrated validation does not match its declared current source files');
integratedValidation.execution='this-release';
integratedValidation.note='The integrated fixture generator and independent Python OCC / GEOS / DXF / IFC / route reader executed during this release. The checked source-file subset and actual outcomes remain in the record.';
const integratedZip=fs.readFileSync(path.join(root,'artifacts/bim-integrated/bim-integrated-delivery.zip'));
if(hash(integratedZip)!==integratedValidation.record.delivery.zipSHA256)throw new Error('Integrated reader validated a different delivery ZIP');
const integratedFiles=await readBCFArchive(integratedZip);
const expectedMembers = new Set([
  'README.txt','ifc-guid-registry.json','issues.bcfzip','manifest.json','model.ifc','model.obj',
  'project.tensorarchitect-building.json','quantities.csv','quantities.json','schedule.csv',
  'stair-geometry.json','BIM-drawing-book.html','BIM-drawings-index.json'
]);
for (const view of ['plan-L01','plan-L02','plan-L03','section-L01-x','section-L01-y',
  'elevation-L01-x','elevation-L01-y','rooms-L01-1','rooms-L02-1','rooms-L03-1']) {
  for (const ext of ['svg','dxf']) expectedMembers.add('BIM-'+view+'.'+ext);
}
if (integratedFiles.size !== 33 || integratedFiles.size !== expectedMembers.size ||
    integratedFiles.size !== integratedValidation.record.delivery.files ||
    [...expectedMembers].some(name => !integratedFiles.has(name)) ||
    integratedValidation.record.drawings.roomPages.length !== 3) {
  throw new Error('Integrated delivery members changed without acceptance');
}
const integratedFolder=`downloads/TensorArchitect-v${version}-bim-integrated`,integratedMembers=[];
for(const [name,bytes] of integratedFiles){
  if(!/^[a-zA-Z0-9_.-]+$/.test(name))throw new Error('Unexpected integrated delivery filename: '+name);
  const destination=integratedFolder+'/'+name;write('dist/'+destination,bytes);
  integratedMembers.push({path:destination,bytes:bytes.length,sha256:hash(bytes)});
}
const integratedProjectBytes=integratedFiles.get('project.tensorarchitect-building.json');
if(hash(integratedProjectBytes)!==integratedValidation.record.sourceProjectSHA256)throw new Error('Integrated project bytes differ from the independent record');
const integratedProject=parseBuildingProject(new TextDecoder().decode(integratedProjectBytes));
const integratedProjectPath=`downloads/TensorArchitect-v${version}-bim-integrated-project.tensorarchitect-building.json`;
write('dist/'+integratedProjectPath,integratedProjectBytes);
const integratedArchive=copyDownload('artifacts/bim-integrated/bim-integrated-delivery.zip',`downloads/TensorArchitect-v${version}-bim-integrated-delivery.zip`);
const integratedEngineering=copyDownload('artifacts/bim-integrated/engineering-report.json',integratedFolder+'/engineering-report.json');
const integratedCoordination=copyDownload('artifacts/bim-integrated/coordination-checks.json',integratedFolder+'/coordination-checks.json');
const integratedMeasurement=measureBimQuantities(integratedProject),integratedPricing=priceBimMeasurement(integratedProject,integratedMeasurement);
json('dist/'+integratedFolder+'/measurement.json',integratedMeasurement);
json('dist/'+integratedFolder+'/measurement-pricing.json',integratedPricing);
write('dist/'+integratedFolder+'/information-requirements.ids',exportInformationIDS(integratedProject.bim.engineering.rules));
const supplemental=['measurement.json','measurement-pricing.json','information-requirements.ids'].map(name=>{
  const relative=integratedFolder+'/'+name,bytes=fs.readFileSync(path.join(root,'dist',relative));return {path:relative,bytes:bytes.length,sha256:hash(bytes)};
});
const blenderBridge=copyDownload('scripts/blender-bim-bridge.py',`downloads/TensorArchitect-v${version}-blender-bim-bridge.py`);
const integratedPdf=packageReviewedPdf();
const integratedDeliveryMetadata={...integratedArchive,project:{path:integratedProjectPath,sha256:hash(integratedProjectBytes),bytes:integratedProjectBytes.length},
  memberCount:integratedFiles.size,members:integratedMembers,engineering:integratedEngineering,coordination:integratedCoordination,
  supplemental,blenderBridge,pdf:integratedPdf,measurement:{ruleConfirmed:integratedMeasurement.rule.confirmed,totals:integratedMeasurement.totals,pricingStatus:integratedPricing.status},
  engineeringApproved:false,note:'Software acceptance fixture. Recorded clashes, three travel-distance failures, unconfirmed example measurement rules and unknown costs remain explicit.'};
json('dist/'+integratedFolder+'/release-manifest.json',integratedDeliveryMetadata);

const atlasTypes=BUILDING_FAMILIES.flatMap(f=>f.types.map(t=>({familyId:f.id,typeId:t.id,name:t.name})));
const atlasCaseRecords=ARCHITECTURE_CASES.map(c=>{const study=createMassingStudy(c),mesh=massingMesh(study);if(mesh.vertices.some(v=>v.some(n=>!Number.isFinite(n))))throw new Error('Invalid study vertices: '+c.id);return {id:c.id,name:c.name,typeId:c.typeId,strategy:study.strategy,analysis:analyzeMassingStudy(study),sources:c.sources};});
const atlasTypeRecords=atlasTypes.map(({familyId,typeId})=>{const profile=resolveBuildingProfile({typeId}),project=createProjectForType(profile),analysis=analyzeBuildingProject(project);return {familyId,typeId,spaceCount:project.spaces.length,programCount:project.program.length,geometryErrors:analysis.checks.filter(c=>c.status==='fail'&&c.source==='geometry').length,requirements:evaluateTypeRequirements(profile,project).summary};});
if(atlasTypeRecords.some(t=>t.geometryErrors))throw new Error('A type-family default has a geometric error');
const atlasRecord={schemaVersion:1,version,generatedAt,sourceRevision,counts:{families:BUILDING_FAMILIES.length,types:atlasTypes.length,axes:Object.keys(TYPOLOGY_AXES).length,cases:ARCHITECTURE_CASES.length,strategies:MASSING_STRATEGIES.length},types:atlasTypeRecords,cases:atlasCaseRecords,engineeringApproved:false,scope:'Classification and editable original composition studies; type-specific programmes in the rectangular kernel; specialized professional validation remains pending.'};
json('dist/downloads/architecture-atlas-catalog.json',{version,types:atlasTypes,axes:TYPOLOGY_AXES,cases:ARCHITECTURE_CASES});
json('docs/atlas-validation.json',atlasRecord);
write('dist/downloads/architecture-study-example.json',serializeMassingStudy(createMassingStudy(ARCHITECTURE_CASES[0])));

// Execute the full catalogue against this source, rather than reusing prior QA.
// Negative research fixtures must match explicitly reviewed failures and retain
// all pending professional work. Their software acceptance is not design approval.
const executedPresets=writeDesignPresetValidation({sourceRevision,version,generatedAt});
if(executedPresets.report.gate.status!=='passed')
  throw new Error('Design preset acceptance failed; complete current evidence is in '+executedPresets.source+'\n'+executedPresets.report.gate.errors.slice(0,12).join('\n'));
const designPresetValidation={
  status:'passed',execution:'this-release',source:executedPresets.source,sha256:executedPresets.sha256,
  generatedAt:executedPresets.report.generatedAt,sourceRevision:executedPresets.report.sourceRevision,
  counts:executedPresets.report.counts,summary:executedPresets.report.summary,engineeringApproved:false
};

// This gate runs the real DXF reader and verifies the honest unavailable-ODA path.
// It does not install, simulate or claim a native DWG conversion.
const cadCheck=spawnSync(process.env.PYTHON||'python',['tests/test_cad_delivery.py','-v'],{cwd:root,encoding:'utf8',maxBuffer:2*1024*1024});
if(cadCheck.status!==0)throw new Error(cadCheck.stderr||cadCheck.stdout||cadCheck.error?.message||'CAD intake validation failed');
const cadTestCount=Number((cadCheck.stderr+'\n'+cadCheck.stdout).match(/Ran (\d+) tests?/)?.[1]);
if(!Number.isSafeInteger(cadTestCount)||cadTestCount<1)throw new Error('CAD intake validation did not report executed tests');
const projectCadValidation={status:'passed',execution:'this-release',testCount:cadTestCount,source:'tests/test_cad_delivery.py',sourceSHA256:hash(fs.readFileSync(path.join(root,'tests/test_cad_delivery.py'))),nativeDWGConversion:'not-executed',engineeringApproved:false};

const build = {
  schemaVersion: 2, application: 'TensorArchitect', version, generatedAt, releaseId: releaseSession.releaseId,
  sourceRevision, gitCommit, sourceDirty, sourceContentSHA256, runtime: process.version,
  engines: { building: BUILDING_PROJECT_VERSION, bim:version, facade: SCENE_ENGINE_VERSION, legacy: ENGINE_VERSION },
  sourceHashes, atlas:atlasRecord.counts, designPresetValidation, projectCadValidation, delivery: deliveryMetadata, buildingDelivery: buildingDeliveryMetadata,bimDelivery:bimDeliveryMetadata,bimIntegratedDelivery:integratedDeliveryMetadata,
  scope: 'Project-level architectural coordination: sites, buildings, storeys, clear spaces, walls and hosted openings; retained facade physics study. Shipped inputs are validation examples, not surveyed projects.',
};
json('dist/build-info.json', { ...build, verificationStatus: 'pending-tests' });
json('dist/validation.json', { schemaVersion: 2, version, status: 'pending-tests', generatedAt });
copyDocs();
packageProjectTools(root);
// Create the source download before link validation, then rebuild with final evidence.
sourceArchive();
const check = spawnSync(process.execPath, ['scripts/check.mjs'], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
if (check.status !== 0) {
  process.stdout.write(check.stdout || ''); process.stderr.write(check.stderr || '');
  if (check.error) process.stderr.write(check.error.message + '\n');
  process.exit(check.status || 1);
}
const summary = JSON.parse(check.stdout.trim().split('\n').at(-1));
const suites = fs.readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.test.mjs')).sort();
const browserQA = currentSourceEvidence('docs/browser-qa-v08.json');
const projectIntakeTransferBrowserQA = currentSourceEvidence('docs/project-intake-transfer-browser-qa.json');
const bimBrowserQA = currentSourceEvidence('docs/bim-browser-qa-v010.json');
const bimWorkspaceBrowserQA=currentSourceEvidence('docs/bim-workspace-browser-qa-v010.json');
const bimAuthoringValidation=scopedSourceEvidence('docs/bim-authoring-validation.json');
const bimEngineeringValidation=scopedSourceEvidence('docs/bim-engineering-independent-validation.json');
const bimMeasurementValidation=scopedSourceEvidence('docs/bim-measurement-validation.json');
const bimExternalIfcValidation=scopedSourceEvidence('docs/bim-external-ifc-validation.json');
const bimIfcBrowserValidation=scopedSourceEvidence('docs/bim-ifc-browser-validation.json');
const bimGpuValidation=scopedSourceEvidence('docs/bim-gpu-validation.json');
const bimCdeValidation=scopedSourceEvidence('docs/bim-cde-validation.json');
const bimD1CdeValidation=scopedSourceEvidence('docs/bim-cde-d1-validation.json');
const bimCloudflareLiveValidation=currentBimCloudEvidence();
const savedBlenderBridge=evidence('docs/bim-blender-interop-validation.json');
const bimBlenderInteropValidation=scopedSourceEvidence('docs/bim-blender-interop-validation.json',savedBlenderBridge.record?.scriptSHA256?{'scripts/blender-bim-bridge.py':savedBlenderBridge.record.scriptSHA256}:undefined);
if(bimBlenderInteropValidation.sourceMatches){bimBlenderInteropValidation.sourceMatchScope='declared-Blender-script-only';bimBlenderInteropValidation.note='The script hash of the actual recorded Blender session matches. This narrower check does not bind the JavaScript bridge or the whole runtime, and no Blender rendering was performed by release.mjs.';}
const worldBrowserQA = currentSourceEvidence('docs/world-browser-qa.json');
const worldCataloguePath=path.join(root,'dist/world-models.json');
if(worldBrowserQA.sourceMatches&&(!fs.existsSync(worldCataloguePath)||worldBrowserQA.record.catalogueSHA256!==hash(fs.readFileSync(worldCataloguePath)))){
  Object.assign(worldBrowserQA,{status:'pending-source-match',sourceMatches:false,execution:'recorded-other-source',note:'The retained world-browser session does not match this exact catalogue.'});
}
const buildingEngineeringQA = currentSourceEvidence('docs/building-engineering-live-validation.json');
const buildingEngineeringDeliveryQA = currentSourceEvidence('docs/building-engineering-delivery-validation.json');
const numerical = evidence('docs/facade-validation.json');
const radiance = evidence('docs/facade-radiance-validation.json');
const files = evidence('docs/facade-file-validation.json');
files.execution = 'this-release';
files.note = 'The independent Python ZIP/OBJ/SVG reader ran against this exact release delivery. The DXF parser has its own executed/not-run status in the record.';
const legacyNumerics = evidence('docs/validation-results.json');
if(JSON.stringify(runtimeHashes())!==JSON.stringify(sourceHashes))throw new Error('Runtime sources changed while the release checks ran; freeze the source and rebuild.');
const record = {
  schemaVersion: 2, version, engineVersion: SCENE_ENGINE_VERSION,
  legacyEngineVersion: ENGINE_VERSION, status: 'software-checks-passed',
  generatedAt, runtime: process.version, sourceRevision, gitCommit, sourceDirty,
  sourceContentSHA256, sourceHashes,
  tests: summary.tests, syntaxFiles: summary.syntaxFiles,
  testSuites: {
    facade: suites.filter(name => name.startsWith('facade-')),
    building: suites.filter(name => name.startsWith('building-')),
    bim: suites.filter(name=>name.startsWith('bim-')),
    designAgent: suites.filter(name => /^(design-|model-|site-)/.test(name)),
    agentTools: suites.filter(name => name.startsWith('agent-')),
    atlas: suites.filter(name => /^(architecture-|atlas-)/.test(name)),
    world: suites.filter(name => name.startsWith('world-')),
    legacy: suites.filter(name => !/^(agent-|architecture-|atlas-|building-|bim-|facade-|design-|model-|site-|world-)/.test(name)),
    execution: 'All listed Node test suites executed by scripts/check.mjs during this release.',
    tap: 'docs/test-results.tap',
  },
  independentNumerics: { facade: numerical, radiance, legacy: legacyNumerics },
  independentFileValidation: files,
  independentBuildingValidation: {...evidence('docs/building-file-validation.json'),execution:'this-release'},
  independentBimValidation:{...evidence('docs/bim-file-validation.json'),execution:'this-release'},
  integratedBimValidation:integratedValidation,
  bimAuthoringValidation,bimEngineeringValidation,bimMeasurementValidation,bimExternalIfcValidation,bimIfcBrowserValidation,
  bimGpuValidation,bimCdeValidation,bimD1CdeValidation,bimCloudflareLiveValidation,bimBlenderInteropValidation,
  bimPdfValidation:integratedPdf,
  bimBrowserQA,
  bimWorkspaceBrowserQA,
  browserQA,
  projectIntakeTransferBrowserQA,
  previousProjectIntakeBrowserQA:evidence('docs/project-intake-browser-qa.json'),
  worldBrowserQA,
  worldModelValidation:evidence('docs/world-model-validation.json'),
  worldAssetIntegrity, blenderAssetIntegrity, dependencyValidation,
  agentPlatform:{taskEntry:'agent.html',toolCatalogue:'core/agent-tool-catalog.js',moduleRuntime:'separate Cloudflare Dynamic Worker; workerd for reviewed local fixtures',modelFixtureTests:'Test model responses are explicitly marked fixtures; source execution and geometry checks run for real.',blenderRendering:'Generated same-source script; live tasks require a connected external Blender executor.',engineeringApproved:false},
  worldVisualReview:evidence('docs/world-visual-review.json'),
  worldGeometryFixValidation:evidence('docs/world-geometry-fixes-validation.json'),
  worldRemoteAssetValidation:evidence('docs/world-remote-assets-validation.json'),
  buildingEngineeringQA,
  buildingEngineeringDeliveryQA,
  atlasValidation:atlasRecord,
  designPresetValidation,
  projectCadValidation,
  previousTypeBrowserQA:evidence('docs/browser-qa-v05.json'),
  previousV06BrowserQA:evidence('docs/browser-qa-v06.json'),
  previousBuildingBrowserQA:evidence('docs/browser-qa-v04.json'),
  previousFacadeBrowserQA: evidence('docs/browser-qa-v02.json'),
  previousDesignBrowserQA: evidence('docs/browser-qa-v03.json'),
  legacyBrowserQA: evidence('docs/browser-qa.json'),
  designAgentQA: evidence('docs/design-agent-live-validation.json'),
  buildingAgentQA: evidence('docs/building-agent-live-validation.json'),
  typeAgentQA: evidence('docs/building-type-agent-live-validation.json'),
  delivery: deliveryMetadata, buildingDelivery:buildingDeliveryMetadata,bimDelivery:bimDeliveryMetadata,bimIntegratedDelivery:integratedDeliveryMetadata,
  acceptance: {
    softwareChecks: 'passed',
    browserSession: browserQA.status,
    bimBrowserSession:bimBrowserQA.status,
    bimWorkspaceBrowserSession:bimWorkspaceBrowserQA.status,
    integratedBimIndependentValidation:integratedValidation.record.status,
    bimPdf:integratedPdf.status,
    bimCloudflareLiveSession:bimCloudflareLiveValidation.status,
    buildingEngineeringSession: buildingEngineeringQA.status,
    buildingEngineeringDeliverySession: buildingEngineeringDeliveryQA.status,
    realProject: 'pending-user-data',
    professionalCadReceipt: 'pending',
    fieldMeasurement: 'not-performed',
  },
  scope: 'This release retains every shipped default type and research-study conversion gate and independently checks the current integrated BIM fixture: authored polygon spaces, real wall/slab voids, layered construction, incoming stairs in measured drawings, material quantities and cross-floor routes. Explicit fixture conflicts, three travel-distance failures and unknown cost coefficients remain visible. Separate source-bound records describe bounded frame, hydraulic, measurement, IFC, Blender, GPU and CDE checks; only the actually executed release checks are labelled this-release. Specialist typologies, arbitrary curved solids, statutory design approval, complete construction documents and professional receiving-application approval remain outside the verified scope. Synthetic examples and existing facade-method limitations remain explicit.',
};
json('dist/validation.json', record);
json('docs/release-validation.json', record);
json('dist/build-info.json', { ...build, verificationStatus: 'software-checks-passed',
  tests: summary.tests, browserQA: browserQA.status,bimBrowserQA:bimBrowserQA.status,bimWorkspaceBrowserQA:bimWorkspaceBrowserQA.status });
copyDocs();
sourceArchive();
const workerBuild = spawnSync(process.execPath, ['scripts/build-worker.mjs'], { cwd: root, encoding: 'utf8' });
if (workerBuild.status !== 0) throw new Error(workerBuild.stderr || 'Worker build failed');
// Keep this report outside the embedded assets: it hashes this exact bundle.
const workerCheck = spawnSync(process.execPath, ['scripts/validate-project-worker.mjs'], { cwd: root, encoding: 'utf8' });
if (workerCheck.status !== 0) throw new Error(workerCheck.stdout + workerCheck.stderr || 'Compiled Worker validation failed');
const workerValidation = JSON.parse(workerCheck.stdout.trim().split('\n').at(-1));
const agentWorkerBuild=spawnSync(process.execPath,['scripts/build-mission-worker.mjs'],{cwd:root,encoding:'utf8'});
if(agentWorkerBuild.status!==0)throw new Error(agentWorkerBuild.stderr||'Agent/mission Worker build failed');
if(JSON.stringify(runtimeHashes())!==JSON.stringify(sourceHashes))throw new Error('Runtime sources changed while the worker was built; freeze the source and rebuild.');
const releaseReceipt = completeRelease(root, releaseSession, {tests: summary.tests, workerValidation,
  agentWorkerBuild:JSON.parse(agentWorkerBuild.stdout.trim().split('\n').at(-1)),dependencyValidation, worldAssetIntegrity, blenderAssetIntegrity});
releaseCompleted = true;
console.log(JSON.stringify({ status: 'software-release-verified', version,
  tests: summary.tests, runtimeFiles: Object.keys(sourceHashes).length,
  workerValidation, releaseReceipt: {path: 'build/release-receipt.json', releaseId: releaseReceipt.releaseId, outputs: Object.keys(releaseReceipt.outputs).length},
  sourceRevision, sourceDirty, facadeWindows: DEFAULT_SCENE.windows.length,
  building:analyzeBuildingProject(buildingProject).summary,buildingDelivery:buildingDeliveryName,
  bim:{...bimDeliveryMetadata,browserQA:bimBrowserQA.status,independentValidation:bimFileRecord.status},
  bimIntegrated:{path:integratedDeliveryMetadata.path,memberCount:integratedDeliveryMetadata.memberCount,independentValidation:integratedValidation.record.status,pdf:integratedPdf.status,workspaceBrowserQA:bimWorkspaceBrowserQA.status,cloudflareLive:bimCloudflareLiveValidation.status,measurementComplete:integratedMeasurement.totals.complete},
  facadeCandidates: facadeSearch.candidates.length, delivery: deliveryName,
  designPresets:designPresetValidation.summary,
  browserQA: browserQA.status, realProject: 'pending-user-data' }));
