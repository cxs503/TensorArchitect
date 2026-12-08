/** Bind a completed local release to its exact sources and publishable files.
 * This is an integrity record, not a production or engineering acceptance claim.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const receiptPath = root => path.join(root, 'build/release-receipt.json');
const excluded = new Set(['server', 'artifacts', 'node_modules']);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};

function filesIn(directory, {staticFiles = false} = {}) {
  const result = [];
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    // Python validators create bytecode while running. Match source-archive.py's
    // generated-cache exclusion; the corresponding .py sources remain bound.
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || (!staticFiles && entry.name === '__pycache__')
      || (staticFiles && excluded.has(entry.name))) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...filesIn(file, {staticFiles}));
    else if (entry.isFile()) result.push(file);
  }
  return result;
}

export function releaseRuntimeHashes(root) {
  return Object.fromEntries([...filesIn(path.join(root, 'dist')), ...filesIn(path.join(root, 'server'))]
    .filter(file => /\.(?:js|html|css|wasm)$/.test(file) && !/[/\\](?:downloads|docs)[/\\]/.test(file)
      && !file.includes(path.join('dist', 'server') + path.sep))
    .sort().map(file => [path.relative(root, file).split(path.sep).join('/'), hash(fs.readFileSync(file))]));
}

export function releaseInputHashes(root) {
  const files = ['package.json', 'package-lock.json', 'docs/ci-geometry-requirements.txt',
    'docs/CLOUDFLARE_DEPLOYMENT.md', 'docs/SOURCE_REBUILD.md'].map(name => path.join(root, name));
  for (const folder of ['scripts', 'tests', 'server', 'db', 'drizzle', 'native']) files.push(...filesIn(path.join(root, folder)));
  return Object.fromEntries(files.filter(file => fs.statSync(file, {throwIfNoEntry: false})?.isFile()).sort()
    .map(file => [path.relative(root, file).split(path.sep).join('/'), hash(fs.readFileSync(file))]));
}

function releaseOutputs(root) {
  return Object.fromEntries(filesIn(path.join(root, 'dist'), {staticFiles: true}).map(file => {
    const bytes = fs.readFileSync(file);
    return [path.relative(root, file).split(path.sep).join('/'), {bytes: bytes.byteLength, sha256: hash(bytes)}];
  }));
}

export function beginRelease(root, version) {
  fs.rmSync(receiptPath(root), {force: true});
  const session = {version, releaseId: randomUUID(), generatedAt: new Date().toISOString(), inputHashes: releaseInputHashes(root)};
  const pending = {schemaVersion: 2, application: 'TensorArchitect', version, releaseId: session.releaseId,
    generatedAt: session.generatedAt, status: 'release-in-progress', verificationStatus: 'release-in-progress',
    note: 'This release has not completed its current checks. Previous passed records are not reusable.'};
  for (const relative of ['dist/build-info.json', 'dist/validation.json', 'docs/release-validation.json']) write(path.join(root, relative), pending);
  return session;
}

export function failRelease(root, session) {
  fs.rmSync(receiptPath(root), {force: true});
  for (const relative of ['dist/build-info.json', 'dist/validation.json', 'docs/release-validation.json']) {
    const file = path.join(root, relative);
    let previous = {};
    try { previous = read(file); } catch {}
    write(file, {...previous, releaseId: session.releaseId, status: 'release-failed', verificationStatus: 'release-failed',
      note: 'The current release command did not complete every required gate. Rebuild before publishing.'});
  }
}

/** Import the actual native modules before replacing generated downloads. */
export function checkReleaseDependencies(root, {python = process.env.PYTHON || 'python', run = spawnSync} = {}) {
  const modules = ['ifcopenshell', 'ifcopenshell.geom', 'ifcopenshell.validate', 'shapely', 'ezdxf', 'lxml.etree', 'numpy', 'pytest'];
  const program = `import importlib,json,sys\nmodules=${JSON.stringify(modules)}\nloaded={}\nmissing=[]\nfor name in modules:\n try:\n  m=importlib.import_module(name)\n  loaded[name]=str(getattr(m,'__version__',getattr(m,'version','imported')))\n except Exception as error:\n  missing.append({'module':name,'error':str(error)})\nprint(json.dumps({'status':'failed' if missing else 'passed','python':sys.version.split()[0],'modules':loaded,'missing':missing}))\nsys.exit(1 if missing else 0)\n`;
  const result = run(python, ['-c', program], {cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024});
  let report;
  try { report = JSON.parse(result.stdout?.trim()); } catch {}
  if (result.status !== 0 || report?.status !== 'passed') {
    const missing = report?.missing?.map(item => item.module).join(', ') || result.error?.message || 'Python/native module import failed';
    throw new Error('Release dependency gate failed: ' + missing + '. Install with the same Python interpreter: python -m pip install -r docs/ci-geometry-requirements.txt. No release was approved.');
  }
  return report;
}

export function completeRelease(root, session, gates) {
  const currentInputs = releaseInputHashes(root);
  if (JSON.stringify(currentInputs) !== JSON.stringify(session.inputHashes)) {
    const changed = [...new Set([...Object.keys(currentInputs), ...Object.keys(session.inputHashes)])]
      .filter(name => currentInputs[name] !== session.inputHashes[name]);
    throw new Error('Release scripts, tests, configuration or server sources changed during the release; freeze the source and rebuild. Changed: ' + changed.slice(0, 12).join(', '));
  }
  if (gates?.tests?.failed !== 0 || !(gates?.tests?.passed > 0) || gates?.workerValidation?.status !== 'passed') throw new Error('Release receipt requires passing current tests and compiled Worker validation.');
  const info = read(path.join(root, 'dist/build-info.json')), validation = read(path.join(root, 'dist/validation.json'));
  const runtimeHashes = releaseRuntimeHashes(root), sourceContentSHA256 = hash(JSON.stringify(runtimeHashes));
  if (info.verificationStatus !== 'software-checks-passed' || validation.status !== 'software-checks-passed'
    || info.version !== session.version || info.generatedAt !== session.generatedAt
    || info.sourceContentSHA256 !== sourceContentSHA256 || validation.sourceContentSHA256 !== sourceContentSHA256
    || JSON.stringify(info.tests) !== JSON.stringify(gates.tests) || JSON.stringify(validation.tests) !== JSON.stringify(gates.tests)) throw new Error('Release metadata does not describe the current passing release.');
  const receipt = {format: 'tensorarchitect-release-receipt', version: 1, status: 'completed', releaseId: session.releaseId,
    applicationVersion: session.version, generatedAt: session.generatedAt, completedAt: new Date().toISOString(),
    sourceRevision: info.sourceRevision, sourceContentSHA256, sourceHashes: runtimeHashes,
    inputHashes: session.inputHashes, outputs: releaseOutputs(root), gates};
  write(receiptPath(root), receipt);
  return receipt;
}

export function verifyReleaseReceipt(root) {
  let receipt;
  try { receipt = read(receiptPath(root)); }
  catch { throw new Error('A completed current release receipt is required; run npm run build before build:cloudflare.'); }
  if (receipt.format !== 'tensorarchitect-release-receipt' || receipt.version !== 1 || receipt.status !== 'completed'
    || receipt.gates?.tests?.failed !== 0 || !(receipt.gates?.tests?.passed > 0)
    || receipt.gates?.workerValidation?.status !== 'passed') throw new Error('Release receipt is not a completed passing release; run npm run build.');
  const comparisons = [
    ['runtime sources', receipt.sourceHashes, releaseRuntimeHashes(root)],
    ['build inputs', receipt.inputHashes, releaseInputHashes(root)],
    ['static files and downloads', receipt.outputs, releaseOutputs(root)],
  ];
  for (const [label, expected, actual] of comparisons) if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Release ' + label + ' changed after verification; run npm run build before publishing.');
  const info = read(path.join(root, 'dist/build-info.json'));
  if (info.verificationStatus !== 'software-checks-passed' || info.sourceContentSHA256 !== receipt.sourceContentSHA256
    || info.generatedAt !== receipt.generatedAt || info.version !== receipt.applicationVersion) throw new Error('Release build-info is stale or incomplete; run npm run build.');
  return {...receipt, receiptSHA256: hash(fs.readFileSync(receiptPath(root)))};
}
