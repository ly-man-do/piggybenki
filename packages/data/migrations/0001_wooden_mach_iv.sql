CREATE TABLE `account` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_user_name` ON `account` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `bill` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`expected_cents` integer,
	`interval_months` integer NOT NULL,
	`first_due` text NOT NULL,
	`due_day` integer NOT NULL,
	`end_date` text,
	`autopay` integer DEFAULT false NOT NULL,
	`auto_mark` integer DEFAULT false NOT NULL,
	`account_id` integer,
	`expense_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `account`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`expense_id`) REFERENCES `expense`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `bill_user` ON `bill` (`user_id`);--> statement-breakpoint
CREATE TABLE `bill_instance` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`bill_id` integer NOT NULL,
	`cycle` text NOT NULL,
	`due_date` text NOT NULL,
	`due_edited` integer DEFAULT false NOT NULL,
	`expected_cents` integer,
	`actual_cents` integer,
	`paid_date` text,
	`not_applicable` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bill_id`) REFERENCES `bill`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instance_bill_cycle` ON `bill_instance` (`bill_id`,`cycle`);--> statement-breakpoint
CREATE INDEX `instance_user_due` ON `bill_instance` (`user_id`,`due_date`);--> statement-breakpoint
CREATE TABLE `one_time_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `one_time_user` ON `one_time_item` (`user_id`);--> statement-breakpoint
CREATE TABLE `provider` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`bill_id` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bill_id`) REFERENCES `bill`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_user_name` ON `provider` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `scenario` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scenario_user` ON `scenario` (`user_id`);--> statement-breakpoint
CREATE TABLE `scenario_change` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`scenario_id` integer NOT NULL,
	`change` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scenario_change_scenario` ON `scenario_change` (`scenario_id`);--> statement-breakpoint
CREATE INDEX `scenario_change_user` ON `scenario_change` (`user_id`);--> statement-breakpoint
CREATE TABLE `statement` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`provider_id` integer NOT NULL,
	`statement_date` text,
	`period_start` text,
	`period_end` text,
	`due_date` text,
	`total_cents` integer NOT NULL,
	`bill_instance_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `provider`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bill_instance_id`) REFERENCES `bill_instance`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `statement_user` ON `statement` (`user_id`);--> statement-breakpoint
CREATE INDEX `statement_provider` ON `statement` (`provider_id`);--> statement-breakpoint
CREATE TABLE `statement_line` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`statement_id` integer NOT NULL,
	`service` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`cost_cents` integer,
	`usage` real,
	`unit` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`statement_id`) REFERENCES `statement`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `statement_line_statement` ON `statement_line` (`statement_id`);--> statement-breakpoint
CREATE INDEX `statement_line_user` ON `statement_line` (`user_id`);--> statement-breakpoint
CREATE TABLE `weather_hour` (
	`address_id` integer NOT NULL,
	`hour` integer NOT NULL,
	`user_id` integer NOT NULL,
	`temperature_c` real NOT NULL,
	`humidity` real,
	`precipitation_mm` real,
	`wind_kmh` real,
	`cloud_cover` real,
	`solar_wm2` real,
	`final` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`address_id`, `hour`),
	FOREIGN KEY (`address_id`) REFERENCES `profile_address`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `weather_user` ON `weather_hour` (`user_id`);--> statement-breakpoint
ALTER TABLE `profile_address` ADD `latitude` real;--> statement-breakpoint
ALTER TABLE `profile_address` ADD `longitude` real;