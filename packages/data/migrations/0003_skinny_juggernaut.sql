DROP INDEX `account_user_name`;--> statement-breakpoint
ALTER TABLE `account` ADD `last4` text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Moves the digits out of names such as Checking 1234. The label shown stays the same.
UPDATE `account` SET `last4` = substr(`name`, -4), `name` = rtrim(substr(`name`, 1, length(`name`) - 4)) WHERE `name` GLOB '?* [0-9][0-9][0-9][0-9]';--> statement-breakpoint
CREATE UNIQUE INDEX `account_user_name` ON `account` (`user_id`,`name`,`last4`);--> statement-breakpoint
ALTER TABLE `bill` ADD `percent_bp` integer;--> statement-breakpoint
ALTER TABLE `bill` ADD `income_source_id` integer REFERENCES income_source(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `bill` ADD `account_nickname` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `bill` ADD `account_last4` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `bill_instance` ADD `percent_bp` integer;