-- migration-guard: applied to preview before this guard existed (marked 2026-12-16); left as it ran
-- Destructive: removes the waitlist question's answers for good. Deploy the code that no longer reads the column
-- first, then apply this, so the running version never queries a missing column. After it is applied, a rollback to
-- a version before this one fails on the waitlist table.
ALTER TABLE `waitlist` DROP COLUMN `last_release`;