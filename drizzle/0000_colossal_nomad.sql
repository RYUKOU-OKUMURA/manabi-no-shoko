CREATE TABLE `ai_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_email` text NOT NULL,
	`resource_id` text NOT NULL,
	`resource_title` text NOT NULL,
	`quote` text DEFAULT '' NOT NULL,
	`question` text NOT NULL,
	`answer` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_questions_owner_updated_idx` ON `ai_questions` (`owner_email`,`updated_at`);--> statement-breakpoint
CREATE INDEX `ai_questions_owner_resource_idx` ON `ai_questions` (`owner_email`,`resource_id`);--> statement-breakpoint
CREATE TABLE `study_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_email` text NOT NULL,
	`resource_id` text NOT NULL,
	`resource_title` text NOT NULL,
	`quote` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `study_notes_owner_updated_idx` ON `study_notes` (`owner_email`,`updated_at`);--> statement-breakpoint
CREATE INDEX `study_notes_owner_resource_idx` ON `study_notes` (`owner_email`,`resource_id`);--> statement-breakpoint
CREATE TABLE `study_states` (
	`owner_email` text NOT NULL,
	`resource_id` text NOT NULL,
	`progress` text,
	`favorite` integer DEFAULT false NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_email`, `resource_id`)
);
--> statement-breakpoint
CREATE INDEX `study_states_owner_idx` ON `study_states` (`owner_email`);