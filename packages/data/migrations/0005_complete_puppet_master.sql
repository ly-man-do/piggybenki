ALTER TABLE `income_source` ADD `kind` text DEFAULT 'paycheck' NOT NULL;--> statement-breakpoint
ALTER TABLE `paycheck` ADD `extra` integer DEFAULT false NOT NULL;