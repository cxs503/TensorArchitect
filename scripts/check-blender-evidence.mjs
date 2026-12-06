/**
 * Verify stored Blender artifacts and their independently executed final report.
 * Only the deterministic project export runs here: no model request, Blender
 * rendering, or independent Blender validation is executed by this command.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const views = ['exterior', 'courtyard', 'cutaway', 'interior'];
const presentationStem = 'artifacts/blender-source/courtyard-learning-centre.presentation';
const blendPath = 'examples/blender/courtyard-learning-centre.blend';
const renderPath = 'docs/blender-render-manifest.json';
const validationPath = 'docs/blender-model-validation.json';
const builderPath = 'scripts/blender/build_architectural_scene.py';
const assetsPath = 'scripts/blender/scene_assets.py';
const validatorPath = 'scripts/blender/validate_architectural_scene.py';

function bytes(relative) {
  const filename = path.join(root, relative);
  assert.ok(fs.existsSync(filename), 'Required stored Blender evidence is missing: ' + relative);
  return fs.readFileSync(filename);
}

function digest(content) {
  return createHash('sha256').update(content).digest('hex');
}

function matchesHash(actual, expected, label) {
  assert.equal(typeof expected, 'string', label + ' must record a SHA-256');
  assert.match(expected, /^[a-f0-9]{64}$/, label + ' must record a lowercase SHA-256');
  assert.equal(actual, expected, label + ' does not match the current file');
}

function matchesFile(content, record, label) {
  assert.ok(record && typeof record === 'object', label + ' is missing its file record');
  assert.ok(Number.isSafeInteger(record.bytes) && record.bytes > 0, label + ' must record a positive byte length');
  assert.equal(content.length, record.bytes, label + ' byte length does not match');
  matchesHash(digest(content), record.sha256, label + ' SHA-256');
}

function verify() {
  const renderBytes = bytes(renderPath), validationBytes = bytes(validationPath);
  const render = JSON.parse(renderBytes.toString('utf8'));
  const validation = JSON.parse(validationBytes.toString('utf8'));

  assert.equal(render.status, 'rendered', 'The stored render manifest must record completed rendering');
  assert.equal(render.engine, 'CYCLES', 'The stored render engine must be CYCLES');
  assert.equal(render.engineeringApproved, false, 'Rendering does not establish engineering approval');
  assert.equal(validation.format, 'tensorarchitect-blender-model-validation', 'Unexpected independent model report format');
  assert.equal(validation.schemaVersion, 1, 'Unsupported independent model report version');
  assert.equal(validation.phase, 'final', 'A preview report cannot serve as final model evidence');
  assert.equal(validation.finalEvidence, true, 'The independent report must explicitly identify final evidence');
  assert.equal(validation.status, 'pass', 'The stored independent validation must have passed');
  assert.equal(validation.technicalValidationPassed, true, 'The stored technical validation must have passed');
  assert.equal(validation.engineeringApproved, false, 'Technical validation does not establish engineering approval');
  assert.ok(Array.isArray(validation.checks) && validation.checks.length > 0, 'The independent report must retain its executed checks');
  assert.ok(validation.checks.every(check => check?.status === 'pass'), 'The independent report contains an unsuccessful or unrecognized check');
  assert.equal(validation.summary?.failedChecks, 0, 'The independent report contains failed checks');
  assert.equal(validation.summary?.passedChecks, validation.checks.length, 'The independent check summary does not match its retained checks');
  assert.deepEqual(validation.summary?.failureCodes, {}, 'The independent report retains failure codes');

  // Publication renames the original artifact. Read only fixed repository paths,
  // never historical absolute paths or filenames supplied by the saved reports.
  const blend = bytes(blendPath);
  matchesFile(blend, render.blend, renderPath + ' / blend');
  matchesFile(blend, validation.input?.blend, validationPath + ' / input.blend');

  assert.ok(Array.isArray(render.renders), 'The render manifest must retain its view records');
  assert.deepEqual(render.renders.map(record => record.view).sort(), [...views].sort(),
    'The render manifest must contain exactly one record for each of the four published views');
  const images = views.map(view => {
    const record = render.renders.find(item => item.view === view);
    const relative = 'docs/blender-courtyard-' + view + '.jpg';
    const content = bytes(relative);
    matchesFile(content, record.jpeg, renderPath + ' / ' + view + '.jpeg');
    return {view, path: relative, bytes: content.length, sha256: digest(content)};
  });

  // This local export uses the committed project and current geometry modules.
  // Its source files are deterministic; generated timestamps are not hashed here.
  execFileSync(process.execPath, ['scripts/export-blender-project.mjs'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const project = bytes(presentationStem + '.tensorarchitect-building.json');
  const sourceSHA256 = digest(project);
  matchesHash(sourceSHA256, render.sourceSHA256, renderPath + ' / sourceSHA256');
  matchesHash(sourceSHA256, validation.input?.project?.sha256, validationPath + ' / input.project');
  matchesHash(digest(bytes(presentationStem + '.mesh.json')), validation.input?.mesh?.sha256, validationPath + ' / input.mesh');
  matchesHash(digest(bytes(presentationStem + '.stairs.json')), validation.input?.stairs?.sha256, validationPath + ' / input.stairs');
  matchesHash(digest(bytes(validatorPath)), validation.input?.validatorSha256, validationPath + ' / input.validatorSha256');

  const sceneDefinitionSHA256 = createHash('sha256')
    .update(project)
    .update(bytes(builderPath))
    .update(bytes(assetsPath))
    .digest('hex');
  matchesHash(sceneDefinitionSHA256, render.sceneDefinitionSHA256, renderPath + ' / sceneDefinitionSHA256');

  return {
    status: 'passed',
    execution: 'stored-evidence-verified-not-rerendered',
    sourceExport: 'executed-locally-without-model-request',
    blenderRendering: 'not-run',
    independentModelValidation: 'stored-final-report-not-rerun',
    engineeringApproved: false,
    sourceSHA256,
    sceneDefinitionSHA256,
    blend: {path: blendPath, bytes: blend.length, sha256: digest(blend)},
    images,
    storedReports: {
      render: {path: renderPath, sha256: digest(renderBytes)},
      independentModelValidation: {
        path: validationPath,
        sha256: digest(validationBytes),
        passedChecks: validation.summary.passedChecks,
        failedChecks: 0,
      },
    },
  };
}

try {
  console.log(JSON.stringify(verify(), null, 2));
} catch (error) {
  console.error('Stored Blender evidence verification failed: ' + error.message);
  process.exitCode = 1;
}
