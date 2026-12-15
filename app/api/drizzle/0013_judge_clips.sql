ALTER TABLE "judge_renders" ADD COLUMN "clip_key" text;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "motion" double precision[];--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "temporal" double precision[];--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "clip_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "clip_error" text;