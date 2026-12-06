CREATE TABLE `building_project_revisions` (
	`project_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`revision` integer NOT NULL,
	`project_json` text NOT NULL,
	`bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `revision`),
	FOREIGN KEY (`project_id`,`owner_id`) REFERENCES `building_projects`(`id`,`owner_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "building_revisions_revision_positive" CHECK("building_project_revisions"."revision" >= 1),
	CONSTRAINT "building_revisions_json_valid" CHECK(json_valid("building_project_revisions"."project_json")),
	CONSTRAINT "building_revisions_bytes_match" CHECK("building_project_revisions"."bytes" = length(CAST("building_project_revisions"."project_json" AS BLOB)) AND "building_project_revisions"."bytes" <= 1900000),
	CONSTRAINT "building_revisions_sha_length" CHECK(length("building_project_revisions"."sha256") = 64)
);
--> statement-breakpoint
CREATE INDEX `building_revisions_owner_project` ON `building_project_revisions` (`owner_id`,`project_id`);--> statement-breakpoint
CREATE TABLE `building_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`revision` integer NOT NULL,
	`project_json` text NOT NULL,
	`bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "building_projects_revision_positive" CHECK("building_projects"."revision" >= 1),
	CONSTRAINT "building_projects_json_valid" CHECK(json_valid("building_projects"."project_json")),
	CONSTRAINT "building_projects_bytes_match" CHECK("building_projects"."bytes" = length(CAST("building_projects"."project_json" AS BLOB)) AND "building_projects"."bytes" <= 1900000),
	CONSTRAINT "building_projects_sha_length" CHECK(length("building_projects"."sha256") = 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `building_projects_id_owner` ON `building_projects` (`id`,`owner_id`);--> statement-breakpoint
CREATE INDEX `building_projects_owner_updated` ON `building_projects` (`owner_id`,`updated_at`);