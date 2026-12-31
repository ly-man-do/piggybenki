ALTER TABLE `bill_instance` ADD `reminder_dismissed` text;--> statement-breakpoint
ALTER TABLE `user` ADD `remind_days` integer DEFAULT 3;--> statement-breakpoint
ALTER TABLE `user` ADD `remind_autopay` integer DEFAULT true NOT NULL;