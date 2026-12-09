/** Browser adapters for the shared local project index. No cloud writes. */
import {openPlatformProjectLibrary, readPlatformProjectContext, withPlatformProjectContext} from '../platform-project.js';
import {openBuildingLibrary} from '../building-library.js';
import {openProjectIntakeStorage} from '../project-intake-storage.js';

let libraryPromise;
const guards = new Set();
const fail = (code, message) => Object.assign(new Error(message), {code});
export function getPlatformLibrary() {
  return libraryPromise ??= openPlatformProjectLibrary().catch(error => { libraryPromise = null; throw error; });
}
export function currentProjectId() { return readPlatformProjectContext().projectId; }
export function projectBuildingId(project, requested = null) {
  const aliases = project.aliases.filter(a => a.kind === 'building' && a.scope === 'local');
  if (requested) {
    if (!aliases.some(a => a.id === requested)) throw fail('PROJECT_MODEL_MISMATCH', '此模型不属于当前项目，请从项目列表重新进入。');
    return requested;
  }
  if (aliases.length > 1) throw fail('AMBIGUOUS_MODEL', '此项目关联多个模型，请明确选择本次使用的模型。');
  return aliases[0]?.id ?? null;
}
export function setProjectContext(project, {buildingDocumentId, replace = true} = {}) {
  if (buildingDocumentId === undefined) {
    const current = readPlatformProjectContext();
    buildingDocumentId = projectBuildingId(project, current.projectId === project.id ? current.buildingDocumentId : null);
  }
  if (buildingDocumentId !== null) projectBuildingId(project, buildingDocumentId);
  const url = withPlatformProjectContext(location.href, {projectId: project.id, buildingDocumentId});
  if (replace) history.replaceState(history.state, '', url);
  try { localStorage.setItem('tensorarchitect-active-platform-project', project.id); } catch { /* Preferences are optional. */ }
  document.dispatchEvent(new CustomEvent('tensorarchitect:project-context', {detail: {project, projectId: project.id, buildingDocumentId}}));
  return project;
}
export async function ensureProjectContext({name = '新工程项目', stage = 'S0'} = {}) {
  const library = await getPlatformLibrary(), id = currentProjectId();
  const project = id ? await library.get(id) : await library.create({name, stage});
  if (!project) throw fail('PROJECT_NOT_FOUND', '当前工程项目不存在，未载入其他项目。请从项目列表重新选择。');
  return setProjectContext(project);
}
/** A known source identity wins. A fresh source can join an explicitly selected empty slot. */
export async function adoptLocalWorkspace(kind, id, {name = '工程项目', stage = 'S0', preferCurrent = true, activate = true} = {}) {
  const library = await getPlatformLibrary(), alias = {kind, id, scope: 'local'};
  let project = await library.findByAlias(alias);
  if (!project && preferCurrent && currentProjectId()) {
    project = await library.get(currentProjectId());
    if (!project) throw fail('PROJECT_NOT_FOUND', '当前工程项目不存在，原工作区仍保留。');
    const sameKind = project.aliases.filter(a => a.kind === kind && a.scope === 'local');
    if (!sameKind.length) project = await library.linkAlias(project.id, alias, {expectedRevision: project.revision});
    else project = null; // An unrelated existing source starts its own project, never a name-based merge.
  }
  project ??= await library.ensureProjectForAlias(alias, {name, stage});
  return activate ? setProjectContext(project, kind === 'building' ? {buildingDocumentId: id} : {}) : project;
}
export async function loadProjectModel(projectId = currentProjectId()) {
  const context = readPlatformProjectContext();
  let id = context.buildingDocumentId;
  if (projectId) {
    const project = await (await getPlatformLibrary()).get(projectId);
    if (!project) throw fail('PROJECT_NOT_FOUND', '所选工程项目不存在，未载入其他模型。');
    id = projectBuildingId(project, context.projectId === projectId ? id : null);
  }
  if (!id) return null;
  const library = await openBuildingLibrary();
  try {
    const record = await library.get(id);
    if (!record) throw fail('MODEL_NOT_FOUND', '关联的本机模型不存在，请恢复原模型文件；没有替换成其他项目。');
    return record;
  } finally { library.close(); }
}
export async function loadProjectIntake(projectId = currentProjectId()) {
  if (!projectId) return null;
  const project = await (await getPlatformLibrary()).get(projectId);
  if (!project) throw fail('PROJECT_NOT_FOUND', '所选工程项目不存在。');
  const aliases = project.aliases.filter(a => a.kind === 'intake' && a.scope === 'local');
  if (aliases.length > 1) throw fail('AMBIGUOUS_INTAKE', '此项目有多份资料档案，请在资料区明确选择。');
  if (!aliases.length) return null;
  const store = await openProjectIntakeStorage();
  try {
    const record = await store.load(aliases[0].id);
    if (!record) throw fail('INTAKE_NOT_FOUND', '关联的原始资料不在当前浏览器，请恢复完整资料包。');
    return record;
  } finally { store.close?.(); }
}
export function registerProjectNavigationGuard(guard) { guards.add(guard); return () => guards.delete(guard); }
export async function prepareProjectNavigation(href) {
  for (const guard of guards) await guard(href);
  const event = new CustomEvent('tensorarchitect:project-before-navigate', {cancelable: true, detail: {href}});
  if (!document.dispatchEvent(event)) throw fail('UNSAVED_PROJECT_WORK', '当前工作有未保存的修改，请先保存或完成当前操作。');
}
export function projectHref(href, project, {buildingDocumentId} = {}) {
  if (buildingDocumentId === undefined) {
    const context = readPlatformProjectContext();
    buildingDocumentId = project ? projectBuildingId(project, context.projectId === project.id ? context.buildingDocumentId : null) : null;
  }
  if (project && buildingDocumentId !== null) projectBuildingId(project, buildingDocumentId);
  return withPlatformProjectContext(href, {projectId: project?.id ?? null, buildingDocumentId});
}
export function announceProjectSave(kind, revision) {
  document.dispatchEvent(new CustomEvent('tensorarchitect:project-workspace-saved', {detail: {projectId: currentProjectId(), kind, revision}}));
}
export function requireModelConnection() {
  document.documentElement.classList.add('project-model-missing');
  document.dispatchEvent(new CustomEvent('tensorarchitect:project-model-required'));
}
