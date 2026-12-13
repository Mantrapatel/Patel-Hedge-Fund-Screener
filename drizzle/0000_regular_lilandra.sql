CREATE TABLE `research_observations` (
	`id` text PRIMARY KEY NOT NULL,
	`symbol` text NOT NULL,
	`captured_at` text NOT NULL,
	`rules_version` text NOT NULL,
	`status` text NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `research_symbol_status` ON `research_observations` (`symbol`,`status`);--> statement-breakpoint
CREATE INDEX `research_capture` ON `research_observations` (`captured_at`);