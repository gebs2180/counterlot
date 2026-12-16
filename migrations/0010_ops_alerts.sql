CREATE TABLE `email_send_count` (
	`day` text PRIMARY KEY NOT NULL,
	`sent` integer NOT NULL,
	`warned` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE `ops_failure` ADD `key` text;