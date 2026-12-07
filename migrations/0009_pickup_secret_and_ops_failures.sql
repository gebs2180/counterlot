CREATE TABLE `ops_failure` (
	`id` text PRIMARY KEY NOT NULL,
	`step` text NOT NULL,
	`drawing_id` text,
	`error_class` text NOT NULL,
	`alerted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ops_failure_created_at_idx` ON `ops_failure` (`created_at`);--> statement-breakpoint
ALTER TABLE `drawing` ADD `pickup_code_version` integer DEFAULT 1 NOT NULL;