#!/usr/bin/env node
/**
 * Verify the platform planning contract and a PR's declared scope.
 * This checks references, files and declarations. File existence is not proof
 * of a successful experiment, engineering acceptance, or production deployment.
 */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export class PlatformPlanError extends Error {
  constructor(errors) {
    super(`Platform plan verification failed:\n${errors.map(message => `- ${message}`).join('\n')}`);
    this.name = 'PlatformPlanError';
    this.errors = errors;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonblank = value => typeof value === 'string' && value.trim().length > 0;
const list = value => Array.isArray(value) ? value : [];

/** Repository paths use POSIX separators; directory scopes alone may end in /. */
export function isRepositoryPath(value, {scope = false} = {}) {
  if (!nonblank(value) || value !== value.trim() || value.includes('\\') || /[\x00-\x1f]/.test(value)) return false;
  if (path.posix.isAbsolute(value) || /^[A-Za-z]:/.test(value) || value.includes('://')) return false;
  const candidate = scope && value.endsWith('/') ? value.slice(0, -1) : value;
  return candidate.length > 0 && candidate.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

function parseDeclarations(body, errors) {
  // Examples and template comments cannot satisfy an actual PR declaration.
  const visible = String(body ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const lines = [];
  let fence = null;
  for (const line of visible.split(/\r?\n/)) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line);
    if (match) {
      if (!fence) fence = {character: match[1][0], length: match[1].length};
      else if (match[1][0] === fence.character && match[1].length >= fence.length) fence = null;
      continue;
    }
    if (!fence) lines.push(line);
  }
  const fields = {};
  for (const name of ['Work-Package', 'Requirements', 'Scenarios', 'Evidence', 'Integration-Impact']) {
    const values = lines.filter(line => line.startsWith(`${name}:`)).map(line => line.slice(name.length + 1).trim());
    if (values.length !== 1 || !values[0]) errors.push(`PR body must contain exactly one nonempty ${name}: declaration outside comments/code fences`);
    fields[name] = values.length === 1 ? values[0] : '';
  }
  return fields;
}

export function verifyPlatformPlan(manifest, {root = process.cwd(), prEvent, changedFiles} = {}) {
  const errors = [];
  if (!isObject(manifest)) throw new PlatformPlanError(['manifest must be an object']);
  const repositoryRoot = fs.realpathSync(root);
  function requireText(value, label) {
    if (!nonblank(value)) errors.push(`${label} must be a nonempty string`);
  }
  function strings(value, label, {empty = false} = {}) {
    if (!Array.isArray(value) || (!empty && value.length === 0) || list(value).some(item => !nonblank(item))) {
      errors.push(`${label} must be ${empty ? 'an' : 'a nonempty'} array of nonempty strings`);
    }
    const values = list(value).filter(nonblank);
    if (new Set(values).size !== values.length) errors.push(`${label} contains duplicates`);
    return values;
  }
  function repositoryFile(value, label) {
    if (!isRepositoryPath(value)) { errors.push(`${label} is not a safe repository file path: ${JSON.stringify(value)}`); return; }
    const resolved = path.resolve(repositoryRoot, value);
    try {
      const real = fs.realpathSync(resolved);
      if (!real.startsWith(repositoryRoot + path.sep) || !fs.statSync(real).isFile()) errors.push(`${label} must resolve to a file inside the repository: ${value}`);
    } catch { errors.push(`${label} file does not exist: ${value}`); }
  }
  function fileList(value, label, {empty = false} = {}) {
    for (const item of strings(value, label, {empty})) repositoryFile(item, label);
  }
  function indexed(name, pattern) {
    if (!Array.isArray(manifest[name]) || manifest[name].length === 0) errors.push(`${name} must be a nonempty array`);
    const map = new Map();
    for (const item of list(manifest[name])) {
      if (!isObject(item)) { errors.push(`${name} entries must be objects`); continue; }
      if (!pattern.test(item.id ?? '')) errors.push(`${name} has invalid id ${JSON.stringify(item.id)}`);
      if (map.has(item.id)) errors.push(`${name} has duplicate id ${item.id}`);
      map.set(item.id, item);
    }
    return map;
  }
  function references(values, target, label, {empty = false} = {}) {
    for (const value of strings(values, label, {empty})) if (!target.has(value)) errors.push(`${label} references unknown id ${value}`);
  }
  if (manifest.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  requireText(manifest.planId, 'planId');
  if (!isObject(manifest.baseline)) errors.push('baseline must be an object');
  const baseline = manifest.baseline ?? {};
  if (!/^[0-9a-f]{40}$/.test(baseline.sourceCommit ?? '')) errors.push('baseline.sourceCommit must be a full 40-character lowercase Git SHA');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(baseline.sourceVersion ?? '')) errors.push('baseline.sourceVersion must be an explicit semantic version');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(baseline.inspectedOn ?? '') || !Number.isFinite(Date.parse(baseline.inspectedOn)) || new Date(baseline.inspectedOn).toISOString().slice(0, 10) !== baseline.inspectedOn) errors.push('baseline.inspectedOn must be a valid YYYY-MM-DD date');
  repositoryFile(manifest.authority, 'authority');
  const areas = indexed('areas', /^[a-z][a-z0-9-]*$/);
  const requirements = indexed('requirements', /^REQ-\d{3}$/);
  const scenarios = indexed('scenarios', /^SCN-\d{3}$/);
  const capabilities = indexed('capabilities', /^CAP-\d{3}$/);
  const packages = indexed('workPackages', /^WP-\d{3}$/);
  const rules = indexed('rules', /^RULE-\d{3}$/);
  for (const area of areas.values()) requireText(area.title, `${area.id}.title`);
  for (const requirement of requirements.values()) {
    requireText(requirement.title, `${requirement.id}.title`);
    strings(requirement.acceptance, `${requirement.id}.acceptance`);
  }
  for (const scenario of scenarios.values()) {
    requireText(scenario.title, `${scenario.id}.title`);
    if (!['planned', 'verified'].includes(scenario.status)) errors.push(`${scenario.id}.status must be planned or verified`);
    references(scenario.requirements, requirements, `${scenario.id}.requirements`);
    strings(scenario.acceptance, `${scenario.id}.acceptance`);
    fileList(scenario.evidencePaths, `${scenario.id}.evidencePaths`, {empty: scenario.status !== 'verified'});
  }
  for (const capability of capabilities.values()) {
    requireText(capability.title, `${capability.id}.title`);
    requireText(capability.disposition, `${capability.id}.disposition`);
    if (!areas.has(capability.area)) errors.push(`${capability.id}.area references unknown area ${capability.area}`);
    if (!['implemented-subset', 'planned'].includes(capability.implementation)) errors.push(`${capability.id}.implementation must be implemented-subset or planned`);
    if (!['shared-subset', 'isolated', 'planned'].includes(capability.integration)) errors.push(`${capability.id}.integration must be shared-subset, isolated or planned`);
    references(capability.requirements, requirements, `${capability.id}.requirements`);
    references(capability.workPackages, packages, `${capability.id}.workPackages`);
    fileList(capability.codePaths, `${capability.id}.codePaths`, {empty: capability.implementation === 'planned'});
    fileList(capability.evidencePaths, `${capability.id}.evidencePaths`, {empty: capability.implementation === 'planned'});
    strings(capability.limitations, `${capability.id}.limitations`);
  }
  for (const workPackage of packages.values()) {
    requireText(workPackage.title, `${workPackage.id}.title`);
    if (!/^P[0-3]$/.test(workPackage.priority ?? '')) errors.push(`${workPackage.id}.priority must be P0, P1, P2 or P3`);
    if (!['planned', 'in-progress', 'verified'].includes(workPackage.status)) errors.push(`${workPackage.id}.status must be planned, in-progress or verified`);
    references(workPackage.dependsOn, packages, `${workPackage.id}.dependsOn`, {empty: true});
    references(workPackage.requirements, requirements, `${workPackage.id}.requirements`);
    references(workPackage.capabilities, capabilities, `${workPackage.id}.capabilities`);
    references(workPackage.scenarios, scenarios, `${workPackage.id}.scenarios`);
    strings(workPackage.deliverables, `${workPackage.id}.deliverables`);
    strings(workPackage.acceptance, `${workPackage.id}.acceptance`);
    for (const scope of strings(workPackage.changeScopes, `${workPackage.id}.changeScopes`)) {
      if (!isRepositoryPath(scope, {scope: true})) errors.push(`${workPackage.id}.changeScopes has unsafe path ${JSON.stringify(scope)}`);
    }
    if (workPackage.evidencePaths !== undefined || workPackage.status === 'verified') fileList(workPackage.evidencePaths, `${workPackage.id}.evidencePaths`, {empty: workPackage.status !== 'verified'});
  }
  for (const rule of rules.values()) requireText(rule.text, `${rule.id}.text`);
  for (const requirement of requirements.keys()) {
    if (![...packages.values()].some(item => list(item.requirements).includes(requirement))) errors.push(`${requirement} is not covered by any work package`);
    if (![...scenarios.values()].some(item => list(item.requirements).includes(requirement))) errors.push(`${requirement} is not covered by any acceptance scenario`);
  }
  for (const capability of capabilities.keys()) if (![...packages.values()].some(item => list(item.capabilities).includes(capability))) errors.push(`${capability} is not assigned to any work package`);
  const visited = new Set(), active = new Set();
  function visit(id, trail = []) {
    if (active.has(id)) { errors.push(`work package dependency cycle: ${[...trail, id].join(' -> ')}`); return; }
    if (visited.has(id) || !packages.has(id)) return;
    active.add(id);
    for (const dependency of list(packages.get(id).dependsOn)) visit(dependency, [...trail, id]);
    active.delete(id); visited.add(id);
  }
  for (const id of packages.keys()) visit(id);
  const registeredRoutes = new Set();
  if (!Array.isArray(manifest.routes) || manifest.routes.length === 0) errors.push('routes must be a nonempty array');
  for (const route of list(manifest.routes)) {
    if (!isObject(route)) { errors.push('routes entries must be objects'); continue; }
    if (registeredRoutes.has(route.path)) errors.push(`duplicate route ${route.path}`);
    registeredRoutes.add(route.path);
    if (!/^dist\/[^/]+\.html$/.test(route.path ?? '')) errors.push(`route must identify a dist root HTML page: ${route.path}`);
    repositoryFile(route.path, 'route');
    if (!areas.has(route.targetArea)) errors.push(`${route.path} references unknown targetArea ${route.targetArea}`);
    if (!packages.has(route.workPackage)) errors.push(`${route.path} references unknown workPackage ${route.workPackage}`);
    requireText(route.migration, `${route.path}.migration`);
  }
  try {
    for (const entry of fs.readdirSync(path.join(repositoryRoot, 'dist'), {withFileTypes: true})) {
      if (entry.name.endsWith('.html') && (entry.isFile() || entry.isSymbolicLink()) && !registeredRoutes.has(`dist/${entry.name}`)) errors.push(`unregistered product route dist/${entry.name}; assign it to a project area and migration work package`);
    }
  } catch { errors.push('dist directory is missing or unreadable'); }

  let declaration = null;
  if (prEvent !== undefined) {
    if (!isObject(prEvent?.pull_request)) errors.push('--pr-event must contain a pull_request object');
    declaration = parseDeclarations(prEvent?.pull_request?.body, errors);
    const declared = name => declaration[name].split(',').map(value => value.trim()).filter(Boolean);
    const chosenPackages = declared('Work-Package'), chosenRequirements = declared('Requirements'), chosenScenarios = declared('Scenarios');
    references(chosenPackages, packages, 'PR Work-Package');
    references(chosenRequirements, requirements, 'PR Requirements');
    references(chosenScenarios, scenarios, 'PR Scenarios');
    const assignedPackages = chosenPackages.map(id => packages.get(id)).filter(Boolean);
    for (const workPackage of assignedPackages) {
      if (!list(workPackage.requirements).some(id => chosenRequirements.includes(id))) errors.push(`PR work package ${workPackage.id} has no associated requirement in the Requirements declaration`);
      if (!list(workPackage.scenarios).some(id => chosenScenarios.includes(id))) errors.push(`PR work package ${workPackage.id} has no associated scenario in the Scenarios declaration`);
    }
    for (const id of chosenRequirements) if (!assignedPackages.some(item => list(item.requirements).includes(id))) errors.push(`PR requirement ${id} does not belong to the declared work packages`);
    for (const id of chosenScenarios) if (!assignedPackages.some(item => list(item.scenarios).includes(id))) errors.push(`PR scenario ${id} does not belong to the declared work packages`);
    fileList(declared('Evidence'), 'PR Evidence');
    const impact = declaration['Integration-Impact'];
    if ([...impact].length < 20 || /^(?:n\/?a|none|tbd|todo|<[^>]+>)$/i.test(impact)) errors.push('PR Integration-Impact must describe the concrete project/data/workflow impact in at least 20 characters');
    if (changedFiles !== undefined) {
      for (const file of strings(changedFiles, 'changedFiles', {empty: true})) {
        if (!isRepositoryPath(file)) { errors.push(`unsafe changed file path ${JSON.stringify(file)}`); continue; }
        if (!assignedPackages.some(item => list(item.changeScopes).some(scope => scope.endsWith('/') ? file.startsWith(scope) : file === scope))) errors.push(`changed file ${file} is outside the declared work-package changeScopes`);
      }
    }
  } else if (changedFiles !== undefined) errors.push('changedFiles requires a PR declaration; scope cannot be checked without declared work packages');
  if (errors.length) throw new PlatformPlanError(errors);
  return {
    planId: manifest.planId,
    baseline: manifest.baseline.sourceCommit,
    requirements: requirements.size, capabilities: capabilities.size,
    scenarios: scenarios.size, workPackages: packages.size, routes: registeredRoutes.size,
    prChecked: prEvent !== undefined,
    changedFilesChecked: changedFiles === undefined ? null : changedFiles.length,
    boundary: 'Planning contract verified; evidence contents, scientific correctness, engineering acceptance and deployment are not certified by this check.'
  };
}

export function runPlatformPlanCLI(argv, {cwd = process.cwd()} = {}) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!['--manifest', '--pr-event', '--base-ref'].includes(key) || Object.hasOwn(options, key)) throw new Error(`Unknown or repeated option: ${key}`);
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
    options[key] = value;
  }
  if (options['--base-ref'] && !options['--pr-event']) throw new Error('--base-ref requires --pr-event');
  const manifestPath = path.resolve(cwd, options['--manifest'] ?? 'docs/planning/platform-plan.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const prEvent = options['--pr-event'] ? JSON.parse(fs.readFileSync(path.resolve(cwd, options['--pr-event']), 'utf8')) : undefined;
  let changedFiles;
  if (options['--base-ref']) {
    const base = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${options['--base-ref']}^{commit}`], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
    if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('The base reference did not resolve to one commit');
    changedFiles = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`, '--'], {cwd, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024}).split('\0').filter(Boolean);
  }
  return verifyPlatformPlan(manifest, {root: cwd, prEvent, changedFiles});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(runPlatformPlanCLI(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
