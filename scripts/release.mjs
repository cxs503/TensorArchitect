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

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(version)) throw new Error('Invalid release version');
// These ignored directories contain only generated release copies. Recreate
// them so a second build cannot embed an older release ZIP or stale evidence.
for (const relative of ['dist/downloads', 'dist/docs']) {
  const directory = path.join(root, relative), stat = fs.lstatSync(directory, {throwIfNoEntry: false});
  if (stat && !stat.isDirectory()) throw new Error('Generated output must be a real directory: ' + relative);
  fs.rmSync(directory, {recursive: true, force: true});
  fs.mkdirSync(directory, {recursive: true});
}
const generatedAt = new Date().toISOString();
const hash = data => createHash('sha256').update(data).digest('hex');
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const json = (relative, value) => write(relative, JSON.stringify(value, null, 2) + '\n');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
const runtimeFiles = [...walk(path.join(root, 'dist')), ...walk(path.join(root, 'server'))].filter(file =>
  /\.(?:js|html|css)$/.test(file) && !/[/\\](?:downloads|docs)[/\\]/.test(file) && !file.includes(path.join('dist','server') + path.sep)).sort();
const sourceHashes = Object.fromEntries(runtimeFiles.map(file =>
  [path.relative(root, file).replaceAll(path.sep, '/'), hash(fs.readFileSync(file))]));
const sourceContentSHA256 = hash(JSON.stringify(sourceHashes));
let worldAssetIntegrity = {status:'not-applicable'};
if(fs.existsSync(path.join(root,'dist/world.html'))){
  const check=spawnSync(process.execPath,['scripts/check-world-models.mjs'],{cwd:root,encoding:'utf8'});
  if(check.status!==0)throw new Error(check.stderr||check.error?.message||'World model delivery is incomplete');
  worldAssetIntegrity={...JSON.parse(check.stdout.trim().split('\n').at(-1)),execution:'this-release-saved-evidence-integrity-check-no-render'};
}

function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const gitCommit = git(['rev-parse', 'HEAD']);
const gitState = git(['status', '--porcelain', '--untracked-files=normal']);
const sourceDirty = gitState === null ? null : Boolean(gitState);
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

function copyDocs() {
  const docs = path.join(root, 'docs');
  fs.mkdirSync(path.join(root, 'dist/docs'), { recursive: true });
  for (const name of fs.readdirSync(docs)) {
    if (name !== 'project-worker-validation.json' && fs.statSync(path.join(docs, name)).isFile())
      fs.copyFileSync(path.join(docs, name), path.join(root, 'dist/docs', name));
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

const build = {
  schemaVersion: 2, application: 'TensorArchitect', version, generatedAt,
  sourceRevision, gitCommit, sourceDirty, sourceContentSHA256, runtime: process.version,
  engines: { building: BUILDING_PROJECT_VERSION, facade: SCENE_ENGINE_VERSION, legacy: ENGINE_VERSION },
  sourceHashes, atlas:atlasRecord.counts, designPresetValidation, delivery: deliveryMetadata, buildingDelivery: buildingDeliveryMetadata,
  scope: 'Project-level architectural coordination: sites, buildings, storeys, clear spaces, walls and hosted openings; retained facade physics study. Shipped inputs are validation examples, not surveyed projects.',
};
json('dist/build-info.json', { ...build, verificationStatus: 'pending-tests' });
json('dist/validation.json', { schemaVersion: 2, version, status: 'pending-tests', generatedAt });
copyDocs();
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
const record = {
  schemaVersion: 2, version, engineVersion: SCENE_ENGINE_VERSION,
  legacyEngineVersion: ENGINE_VERSION, status: 'software-checks-passed',
  generatedAt, runtime: process.version, sourceRevision, gitCommit, sourceDirty,
  sourceContentSHA256, sourceHashes,
  tests: summary.tests, syntaxFiles: summary.syntaxFiles,
  testSuites: {
    facade: suites.filter(name => name.startsWith('facade-')),
    building: suites.filter(name => name.startsWith('building-')),
    designAgent: suites.filter(name => /^(design-|model-|site-)/.test(name)),
    atlas: suites.filter(name => /^(architecture-|atlas-)/.test(name)),
    world: suites.filter(name => name.startsWith('world-')),
    legacy: suites.filter(name => !/^(architecture-|atlas-|building-|facade-|design-|model-|site-|world-)/.test(name)),
    execution: 'All listed Node test suites executed by scripts/check.mjs during this release.',
    tap: 'docs/test-results.tap',
  },
  independentNumerics: { facade: numerical, radiance, legacy: legacyNumerics },
  independentFileValidation: files,
  independentBuildingValidation: {...evidence('docs/building-file-validation.json'),execution:'this-release'},
  browserQA,
  worldBrowserQA,
  worldModelValidation:evidence('docs/world-model-validation.json'),
  worldAssetIntegrity,
  worldVisualReview:evidence('docs/world-visual-review.json'),
  worldGeometryFixValidation:evidence('docs/world-geometry-fixes-validation.json'),
  worldRemoteAssetValidation:evidence('docs/world-remote-assets-validation.json'),
  buildingEngineeringQA,
  buildingEngineeringDeliveryQA,
  atlasValidation:atlasRecord,
  designPresetValidation,
  previousTypeBrowserQA:evidence('docs/browser-qa-v05.json'),
  previousV06BrowserQA:evidence('docs/browser-qa-v06.json'),
  previousBuildingBrowserQA:evidence('docs/browser-qa-v04.json'),
  previousFacadeBrowserQA: evidence('docs/browser-qa-v02.json'),
  previousDesignBrowserQA: evidence('docs/browser-qa-v03.json'),
  legacyBrowserQA: evidence('docs/browser-qa.json'),
  designAgentQA: evidence('docs/design-agent-live-validation.json'),
  buildingAgentQA: evidence('docs/building-agent-live-validation.json'),
  typeAgentQA: evidence('docs/building-type-agent-live-validation.json'),
  delivery: deliveryMetadata, buildingDelivery:buildingDeliveryMetadata,
  acceptance: {
    softwareChecks: 'passed',
    browserSession: browserQA.status,
    buildingEngineeringSession: buildingEngineeringQA.status,
    buildingEngineeringDeliverySession: buildingEngineeringDeliveryQA.status,
    realProject: 'pending-user-data',
    professionalCadReceipt: 'pending',
    fieldMeasurement: 'not-performed',
  },
  scope: 'This release executes every shipped default type project and original research-study conversion against complete project checks and measured programme/target-area quality. Explicitly reviewed research conflicts remain failed design checks; acceptance of their software fixtures is not design approval. Source-linked type briefs, rectangular spatial planning, actual wall openings, derived stair geometry, model views and independently parsed IFC4 delivery are checked within their recorded scope. Specialized typology engines, statutory area, fire, accessibility, structural and MEP design, complete construction documents and receiving-software approval remain unverified. Synthetic site sizing and massing translation are explicitly disclosed. Existing facade methods retain their documented physical limits. No design-code approval or professional sign-off is implied.',
};
json('dist/validation.json', record);
json('docs/release-validation.json', record);
json('dist/build-info.json', { ...build, verificationStatus: 'software-checks-passed',
  tests: summary.tests, browserQA: browserQA.status });
copyDocs();
sourceArchive();
const workerBuild = spawnSync(process.execPath, ['scripts/build-worker.mjs'], { cwd: root, encoding: 'utf8' });
if (workerBuild.status !== 0) throw new Error(workerBuild.stderr || 'Worker build failed');
// Keep this report outside the embedded assets: it hashes this exact bundle.
const workerCheck = spawnSync(process.execPath, ['scripts/validate-project-worker.mjs'], { cwd: root, encoding: 'utf8' });
if (workerCheck.status !== 0) throw new Error(workerCheck.stdout + workerCheck.stderr || 'Compiled Worker validation failed');
const workerValidation = JSON.parse(workerCheck.stdout.trim().split('\n').at(-1));
console.log(JSON.stringify({ status: 'software-release-verified', version,
  tests: summary.tests, runtimeFiles: Object.keys(sourceHashes).length,
  workerValidation,
  sourceRevision, sourceDirty, facadeWindows: DEFAULT_SCENE.windows.length,
  building:analyzeBuildingProject(buildingProject).summary,buildingDelivery:buildingDeliveryName,
  facadeCandidates: facadeSearch.candidates.length, delivery: deliveryName,
  designPresets:designPresetValidation.summary,
  browserQA: browserQA.status, realProject: 'pending-user-data' }));
