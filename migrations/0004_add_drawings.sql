CREATE TABLE `drawing` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`slug` text NOT NULL,
	`product_name` text NOT NULL,
	`quantity` integer NOT NULL,
	`opens_at` integer NOT NULL,
	`closes_at` integer NOT NULL,
	`pickup_starts_at` integer NOT NULL,
	`pickup_ends_at` integer NOT NULL,
	`excluded_states` text NOT NULL,
	`rules_version` integer NOT NULL,
	`sponsor_name` text NOT NULL,
	`sponsor_address` text NOT NULL,
	`sponsor_email` text NOT NULL,
	`time_zone` text NOT NULL,
	`seed` text NOT NULL,
	`seed_hash` text NOT NULL,
	`drawn_at` integer,
	`draw_run_id` text,
	`entry_count` integer,
	`purged_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shop`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drawing_slug_unique` ON `drawing` (`slug`);--> statement-breakpoint
CREATE INDEX `drawing_shop_id_idx` ON `drawing` (`shop_id`);--> statement-breakpoint
CREATE INDEX `drawing_pickup_ends_at_idx` ON `drawing` (`pickup_ends_at`);--> statement-breakpoint
CREATE TABLE `entry` (
	`id` text PRIMARY KEY NOT NULL,
	`drawing_id` text NOT NULL,
	`email` text,
	`name` text,
	`state` text,
	`confirm_token_hash` text,
	`confirm_token_expires_at` integer,
	`confirmed_at` integer,
	`win_status` text,
	`pickup_code_hash` text,
	`pickup_deadline` integer,
	`notified_at` integer,
	`picked_up_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`drawing_id`) REFERENCES `drawing`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_drawing_id_email_idx` ON `entry` (`drawing_id`,`email`);--> statement-breakpoint
CREATE INDEX `entry_drawing_id_confirmed_at_idx` ON `entry` (`drawing_id`,`confirmed_at`);--> statement-breakpoint
CREATE INDEX `entry_confirm_token_hash_idx` ON `entry` (`confirm_token_hash`);--> statement-breakpoint
CREATE INDEX `entry_drawing_id_pickup_code_hash_idx` ON `entry` (`drawing_id`,`pickup_code_hash`);--> statement-breakpoint
CREATE TABLE `shop` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`city` text NOT NULL,
	`state` text NOT NULL,
	`pickup_address` text NOT NULL,
	`contact_email` text NOT NULL,
	`time_zone` text NOT NULL,
	`terms_accepted_at` integer,
	`terms_version` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_user_id_unique` ON `shop` (`user_id`);