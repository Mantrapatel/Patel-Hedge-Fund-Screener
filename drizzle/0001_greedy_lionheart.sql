CREATE TABLE `scan_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`session` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`session`) REFERENCES `scan_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `scan_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`session` text NOT NULL,
	`position` integer NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`session`) REFERENCES `scan_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scan_row_position` ON `scan_rows` (`session`,`position`);--> statement-breakpoint
CREATE TABLE `scan_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL,
	`used` integer NOT NULL,
	`read_count` integer NOT NULL,
	`total` integer NOT NULL,
	`lease` text,
	`locked_until` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scan_expiry` ON `scan_sessions` (`expires`);