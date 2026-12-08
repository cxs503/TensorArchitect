/** Build a small Worker and an independently uploaded, verified asset set. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build as bundle} from 'esbuild';
import {verifyReleaseReceipt} from './release-receipt.mjs';
import {CLOUDFLARE_ASSET_HEADERS} from '../server/asset-security-headers.js';

const root = path.resolve(import.meta.dirname, '..');
const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.tap': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.dxf': 'application/dxf', '.obj': 'text/plain; charset=utf-8',
  '.license':'text/plain; charset=utf-8', '.pdf':'application/pdf', '.py':'text/plain; charset=utf-8', '.bcfzip':'application/zip', '.ids':'application/xml', '.xml':'application/xml',
  '.ifc': 'application/x-step', '.gz': 'application/gzip', '.wasm': 'application/wasm',
  '.bcmap':'application/octet-stream', '.pfb':'application/octet-stream', '.ttf':'font/ttf', '.icc':'application/vnd.iccprofile',
});
const EXCLUDED = new Set(['server', 'artifacts', 'node_modules']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** Only binding names and non-secret settings belong in deployable artifacts. */
export function cloudflareDeploymentProfile(profile = 'private') {
  if (!['private', 'public'].includes(profile)) throw new Error('Cloudflare profile must be private or public');
  const isPublic = profile === 'public';
  const missionToken = isPublic ? 'MISSION_PUBLIC_GATEWAY_TOKEN' : 'MISSION_GATEWAY_TOKEN';
  return {
    deploymentProfile: profile,
    authentication: {mode: isPublic ? 'public-visitor-sessions' : 'cloudflare-access', requiresAccess: !isPublic},
    profileBindings: [{name: 'PUBLIC_ACCESS_ENABLED', type: 'plain_text', text: String(isPublic)}],
    requiredBindings: ['DB', 'MISSION_GATEWAY', missionToken, ...(isPublic
      ? ['PUBLIC_ACCESS_ENABLED', 'PUBLIC_SESSION_SECRET']
      : ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'ACCESS_ALLOWED_EMAIL'])],
    bindingAlternatives: {MISSION_GATEWAY: ['MISSION_GATEWAY_URL']},
    requiredSecrets: [
      {name: missionToken, type: 'secret_text', minimumBytes: 32, maximumBytes: 512},
      ...(isPublic ? [{name: 'PUBLIC_SESSION_SECRET', type: 'secret_text', minimumBytes: 32, maximumBytes: 512}] : []),
    ],
    requiredMigrations: ['drizzle/0000_building_projects.sql', 'drizzle/0001_bim_cde.sql', 'drizzle/0002_bim_d1_blobs.sql', 'server/production-workspace-migrations.sql',
      ...(isPublic ? ['server/public-visitor-migrations.sql'] : [])],
    missionBindings: {
      service: {name: 'MISSION_GATEWAY', type: 'service'},
      httpsAlternative: {name: 'MISSION_GATEWAY_URL', type: 'plain_text', requiresHTTPSOrigin: true},
      token: {name: missionToken, type: 'secret_text'},
      backendToken: {name: isPublic ? 'MISSION_PUBLIC_SERVICE_TOKEN' : 'MISSION_SERVICE_TOKEN', type: 'secret_text', matchingGatewayToken: true},
    },
  };
}

export function parseCloudflareBuildArguments(args) {
  if (args.length === 0) return {profile: 'private'};
  let profile;
  if (args.length === 2 && args[0] === '--profile') profile = args[1];
  else if (args.length === 1 && args[0].startsWith('--profile=')) profile = args[0].slice('--profile='.length);
  else throw new Error('Usage: npm run build:cloudflare -- --profile private|public');
  cloudflareDeploymentProfile(profile);
  return {profile};
}

/** Build an exact file allowlist; hidden files, links and server output cannot ship. */
export function collectCloudflareAssets(dist) {
  if (!fs.lstatSync(dist).isDirectory()) throw new Error('Static root must be a real directory');
  const assets = [];
  const walk = dir => {
    for (const item of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.isSymbolicLink() || item.name.startsWith('.') || EXCLUDED.has(item.name)) continue;
      const file = path.join(dir, item.name);
      if (item.isDirectory()) { walk(file); continue; }
      if (!item.isFile()) continue;
      const ext = path.extname(file).toLowerCase();
      if (!Object.hasOwn(MIME, ext)) throw new Error('Unsupported static file type: ' + path.relative(dist, file));
      const data = fs.readFileSync(file);
      if (data.byteLength > 25 * 1024 * 1024) throw new Error('Static asset exceeds 25 MiB: ' + path.relative(dist, file));
      const route = '/' + path.relative(dist, file).split(path.sep).join('/');
      // Same content-hash convention documented for the Workers direct-upload API.
      const hash = sha256(data.toString('base64') + ext.slice(1)).slice(0, 32);
      assets.push({route, file, mime: MIME[ext], bytes: data.byteLength, hash, sha256: sha256(data)});
    }
  };
  walk(dist);
  if (!assets.some(asset => asset.route === '/index.html')) throw new Error('Static application is missing index.html');
  return assets;
}

/** Keep large model binaries pinned to the same immutable, hash-checked delivery. */
export function cloudflareWorldAssets(world) {
  if (world.format !== 'tensorarchitect-world-catalogue' || world.models?.length !== 24 || new Set(world.models.map(model => model.id)).size !== 24) throw new Error('World catalogue must contain 24 distinct cases');
  if (!/^[a-f0-9]{40}$/.test(world.assetRevision)) throw new Error('World assets require an immutable Git revision');
  const result = {};
  for (const model of world.models) {
    if (!/^[a-z0-9-]+$/.test(model.id) || model.status !== 'verified-rendered' || Object.keys(model.files || {}).length !== 8) throw new Error('World case delivery is incomplete');
    for (const [key, record] of Object.entries(model.files)) {
      if (!/^[a-z0-9.-]+$/.test(record.filename) || !/^[a-f0-9]{64}$/.test(record.sha256)
        || !Number.isSafeInteger(record.bytes) || record.bytes <= 0 || record.bytes > 64 * 1024 * 1024
        || !['application/octet-stream', 'application/gzip', 'application/json', 'image/jpeg', 'image/png'].includes(record.mime)) throw new Error('Invalid world asset record');
      const route = '/world-assets/' + model.id + '/' + record.filename;
      if (Object.hasOwn(result, route)) throw new Error('Duplicate world asset route');
      result[route] = {
        url: 'https://raw.githubusercontent.com/cxs503/TensorArchitect/' + world.assetRevision + '/examples/world-buildings/' + model.id + '/' + record.filename,
        bytes: record.bytes, sha256: record.sha256, mime: record.mime,
        ...(key === 'blend' ? {download: record.filename} : {}),
      };
    }
  }
  return result;
}

export async function buildCloudflare({projectRoot = root, outputDirectory = path.join(projectRoot, 'build/cloudflare'), profile = 'private'} = {}) {
  const deployment = cloudflareDeploymentProfile(profile);
  const receipt = verifyReleaseReceipt(projectRoot);
  const dist = path.join(projectRoot, 'dist');
  const files = collectCloudflareAssets(dist);
  const catalogueFile = path.join(dist, 'world-models.json');
  if (fs.existsSync(path.join(dist, 'world.html')) && !fs.existsSync(catalogueFile)) throw new Error('World page requires a complete catalogue');
  const remoteWorldAssets = fs.existsSync(catalogueFile) ? cloudflareWorldAssets(JSON.parse(fs.readFileSync(catalogueFile, 'utf8'))) : {};
  const staticAssets = Object.fromEntries(files.map(file => [file.route, {mime: file.mime, bytes: file.bytes, sha256: file.sha256}]));
  const entry = `import {createCloudflareWorker} from './cloudflare-worker.js';\nexport default createCloudflareWorker(${JSON.stringify({staticAssets, remoteWorldAssets})});\n`;
  const compiled = await bundle({
    stdin: {contents: entry, resolveDir: path.join(projectRoot, 'server'), sourcefile: 'cloudflare-entry.js', loader: 'js'},
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, legalComments: 'none',
  });
  const worker = compiled.outputFiles[0].contents;
  // Clear only this target's generated output. Never delete the source-bearing dist.
  const output = path.resolve(outputDirectory);
  if (output === projectRoot || output === dist || path.relative(output, projectRoot).startsWith('..') === false) throw new Error('Unsafe build output path');
  for (let current = output; ; current = path.dirname(current)) {
    const stat = fs.lstatSync(current, {throwIfNoEntry: false});
    if (stat && !stat.isDirectory()) throw new Error('Build output ancestors must be real directories');
    if (current === path.dirname(current)) break;
  }
  fs.rmSync(output, {recursive: true, force: true});
  fs.mkdirSync(path.join(output, 'assets'), {recursive: true});
  fs.writeFileSync(path.join(output, 'index.js'), worker);
  for (const file of files) {
    const target = path.join(output, 'assets', file.route.slice(1));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(file.file, target);
  }
  const manifest = Object.fromEntries(files.map(file => [file.route, {hash: file.hash, size: file.bytes}]));
  fs.writeFileSync(path.join(output, 'asset-manifest.json'), JSON.stringify({manifest}, null, 2) + '\n');
  const report = {
    format: 'tensorarchitect-cloudflare-deployment', version: 1,
    deploymentProfile: deployment.deploymentProfile,
    authentication: deployment.authentication,
    release: {receiptSHA256: receipt.receiptSHA256, releaseId: receipt.releaseId,
      applicationVersion: receipt.applicationVersion, generatedAt: receipt.generatedAt,
      sourceRevision: receipt.sourceRevision, sourceContentSHA256: receipt.sourceContentSHA256,
      tests: receipt.gates.tests, savedBlenderRendering: 'not-rerun'},
    worker: {path: 'index.js', bytes: worker.byteLength, sha256: sha256(worker)},
    assets: files.map(({file, ...record}) => ({...record, path: 'assets' + record.route})),
    assetBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    remoteWorldAssets: Object.keys(remoteWorldAssets).length,
    requiredMetadata: {
      main_module: 'index.js', compatibility_date: '2026-12-06',
      assets: {config: {run_worker_first: true, html_handling: 'none', not_found_handling: 'none', _headers: CLOUDFLARE_ASSET_HEADERS}},
      bindings: [{name: 'ASSETS', type: 'assets'}, ...deployment.profileBindings],
      observability: {enabled: true, logs: {enabled: true, invocation_logs: true}, traces: {enabled: true}},
    },
    requiredBindings: deployment.requiredBindings,
    requiredSecrets: deployment.requiredSecrets,
    requiredMigrations: deployment.requiredMigrations,
    bindingAlternatives: deployment.bindingAlternatives,
    missionBindings: deployment.missionBindings,
    modelBindings: ['AI', 'DESIGN_PROVIDER', 'DESIGN_MODEL'],
  };
  // Reject concurrent source/evidence changes instead of publishing a mixed build.
  verifyReleaseReceipt(projectRoot);
  fs.writeFileSync(path.join(output, 'deployment-manifest.json'), JSON.stringify(report, null, 2) + '\n');
  return {status: 'cloudflare-built', deploymentProfile: profile, outputDirectory: output, assets: files.length, assetBytes: report.assetBytes, remoteWorldAssets: report.remoteWorldAssets, worker: report.worker, release: report.release};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await buildCloudflare(parseCloudflareBuildArguments(process.argv.slice(2)))));
}
