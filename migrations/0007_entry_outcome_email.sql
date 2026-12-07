ALTER TABLE `entry` ADD `outcome_emailed_at` integer;--> statement-breakpoint
-- Drawings drawn before outcome emails existed don't send them now: only draws from here on do.
UPDATE `entry` SET `outcome_emailed_at` = `updated_at` WHERE `drawing_id` IN (SELECT `id` FROM `drawing` WHERE `drawn_at` IS NOT NULL);
