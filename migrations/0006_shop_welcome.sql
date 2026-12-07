ALTER TABLE `shop` ADD `welcome_sent_at` integer;--> statement-breakpoint
-- Shops that exist already were invited before the welcome email: don't send them one.
UPDATE `shop` SET `welcome_sent_at` = `created_at`;
