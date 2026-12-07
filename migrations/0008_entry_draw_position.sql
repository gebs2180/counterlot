ALTER TABLE `entry` ADD `draw_position` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `entry_drawing_id_draw_position_idx` ON `entry` (`drawing_id`,`draw_position`);