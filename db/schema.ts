import {sql} from 'drizzle-orm';
import {check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core';

export const buildingProjects = sqliteTable('building_projects', {
  id: text('id').primaryKey().notNull(),
  ownerId: text('owner_id').notNull(),
  name: text('name').notNull(),
  revision: integer('revision').notNull(),
  projectJson: text('project_json').notNull(),
  bytes: integer('bytes').notNull(),
  sha256: text('sha256').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  uniqueIndex('building_projects_id_owner').on(table.id, table.ownerId),
  index('building_projects_owner_updated').on(table.ownerId, table.updatedAt),
  check('building_projects_revision_positive', sql`${table.revision} >= 1`),
  check('building_projects_json_valid', sql`json_valid(${table.projectJson})`),
  check('building_projects_bytes_match', sql`${table.bytes} = length(CAST(${table.projectJson} AS BLOB)) AND ${table.bytes} <= 1900000`),
  check('building_projects_sha_length', sql`length(${table.sha256}) = 64`),
]);

export const buildingProjectRevisions = sqliteTable('building_project_revisions', {
  projectId: text('project_id').notNull(),
  ownerId: text('owner_id').notNull(),
  name: text('name').notNull(),
  revision: integer('revision').notNull(),
  projectJson: text('project_json').notNull(),
  bytes: integer('bytes').notNull(),
  sha256: text('sha256').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [
  primaryKey({columns: [table.projectId, table.revision]}),
  foreignKey({columns: [table.projectId, table.ownerId], foreignColumns: [buildingProjects.id, buildingProjects.ownerId], name: 'building_revisions_owned_project'}).onDelete('restrict'),
  index('building_revisions_owner_project').on(table.ownerId, table.projectId),
  check('building_revisions_revision_positive', sql`${table.revision} >= 1`),
  check('building_revisions_json_valid', sql`json_valid(${table.projectJson})`),
  check('building_revisions_bytes_match', sql`${table.bytes} = length(CAST(${table.projectJson} AS BLOB)) AND ${table.bytes} <= 1900000`),
  check('building_revisions_sha_length', sql`length(${table.sha256}) = 64`),
]);
