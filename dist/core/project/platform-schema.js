/** WP-002: additive stores in the existing building library; no separate project database. */
export const PLATFORM_PROJECT_STORES = Object.freeze({
  projects: 'platformProjects',
  projectRevisions: 'platformProjectRevisions',
  aliases: 'platformAliases',
  workspaces: 'platformWorkspaces',
  workspaceRevisions: 'platformWorkspaceRevisions',
  migrations: 'platformWorkspaceMigrations',
});

export function upgradePlatformProjectStores(database) {
  const create = (name, options, indexes = []) => {
    if (database.objectStoreNames.contains(name)) return;
    const store = database.createObjectStore(name, options);
    for (const [index, path] of indexes) store.createIndex(index, path);
  };
  const s = PLATFORM_PROJECT_STORES;
  create(s.projects, {keyPath: 'id'}, [['updatedAt', 'updatedAt']]);
  create(s.projectRevisions, {keyPath: ['id', 'revision']}, [['projectId', 'id']]);
  create(s.aliases, {keyPath: ['kind', 'scope', 'id']}, [['projectId', 'projectId']]);
  create(s.workspaces, {keyPath: ['projectId', 'kind']}, [['projectId', 'projectId']]);
  create(s.workspaceRevisions, {keyPath: ['projectId', 'kind', 'revision']}, [['workspaceKey', ['projectId', 'kind']]]);
  create(s.migrations, {keyPath: ['projectId', 'kind', 'migrationKey']}, [['projectId', 'projectId']]);
}
