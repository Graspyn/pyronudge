CREATE TABLE "judge_models" (
	"version" integer PRIMARY KEY NOT NULL,
	"embed_model" text NOT NULL,
	"dim" integer NOT NULL,
	"promoted" boolean NOT NULL,
	"current" boolean DEFAULT false NOT NULL,
	"held_out_accuracy" double precision,
	"per_style" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"against_current" jsonb,
	"signals" integer NOT NULL,
	"open_to_all" boolean DEFAULT false NOT NULL,
	"note" text NOT NULL,
	"report" jsonb,
	"weights" jsonb NOT NULL,
	"seconds" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "asked_style_from" text;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD COLUMN "rule_score" jsonb;