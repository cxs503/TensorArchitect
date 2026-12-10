import {parseFacadeProject, serializeFacadeProject, validateFacadeProject} from '../facade-io.js';

export const legacyFacadeSlot = 'tensorarchitect.facade.project.v2';

/** One revision belongs to one explicit platform project for the lifetime of this editor. */
export async function openFacadeDraft(library, projectId) {
  const owner = await library.get(projectId);
  if (!owner) throw new Error('所选工程项目不存在，请从项目列表重新进入。');
  const saved = await library.getWorkspace(projectId, 'facade');
  let revision = saved?.revision ?? 0;
  let legacyOriginal = saved?.payload.legacyOriginal ?? null;
  if (legacyOriginal !== null && typeof legacyOriginal !== 'string') throw new Error('旧立面草稿来源记录损坏。');
  const initial = saved ? validateFacadeProject(saved.payload.project) : null;
  let tail = Promise.resolve(), generation = 0, written = 0, lastError;

  function save(project, original) {
    const copy = validateFacadeProject(project), ticket = ++generation;
    const write = tail.then(async () => {
      const raw = original === undefined ? legacyOriginal : original;
      const record = await library.saveWorkspace(projectId, 'facade', {project: copy, legacyOriginal: raw}, {
        expectedRevision: revision, source: {page: 'facade', facadeDocumentId: copy.id}
      });
      revision = record.revision;
      legacyOriginal = raw;
      written = ticket;
      lastError = null;
      return revision;
    });
    tail = write.catch(error => { lastError = error; });
    return write;
  }

  async function flush() {
    const ticket = generation;
    await tail;
    if (ticket !== generation) throw new Error('保存期间立面草稿已变化，请再试一次。');
    if (written !== generation) throw lastError ?? new Error('立面草稿尚未保存。');
  }

  return {
    initial, owner, save, flush,
    get generation() { return generation; },
    get unsaved() { return generation !== written; },
    get legacyOriginal() { return legacyOriginal; },
    preview(raw) {
      if (typeof raw !== 'string' || !raw.length) throw new Error('未找到此浏览器的旧立面草稿。');
      return {raw, project: parseFacadeProject(raw), generation, alreadyMigrated: raw === legacyOriginal};
    },
    async restore(preview, readOriginal) {
      await flush();
      const currentRaw = readOriginal();
      if (currentRaw !== preview.raw || preview.generation !== generation) throw new Error('预览后旧稿或当前工作已变化，请重新预览。');
      if (currentRaw === legacyOriginal) throw new Error('该旧稿已导入此项目，已保留之后的编辑。');
      const verified = parseFacadeProject(currentRaw);
      if (serializeFacadeProject(verified) !== serializeFacadeProject(preview.project)) throw new Error('预览数据已变化，请重新预览。');
      return save(verified, currentRaw);
    }
  };
}
