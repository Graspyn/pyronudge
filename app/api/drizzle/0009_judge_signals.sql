CREATE TABLE "judge_renders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"effect_id" uuid,
	"effect_version_id" uuid,
	"agent_run_id" uuid,
	"bench_key" text,
	"style_pack" text NOT NULL,
	"got_style" text NOT NULL,
	"asked_style" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"sheet_key" text,
	"embed_model" text,
	"dim" integer,
	"frames" double precision[],
	"prompt_vec" double precision[],
	"refs_vec" double precision[],
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "judge_signals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_hash" text NOT NULL,
	"kind" text NOT NULL,
	"weight" double precision NOT NULL,
	"render_id" uuid NOT NULL,
	"other_id" uuid,
	"outcome" double precision NOT NULL,
	"not_asked" boolean DEFAULT false NOT NULL,
	"asked_style" text,
	"got_style" text,
	"other_style" text,
	"by_owner" boolean NOT NULL,
	"source" text NOT NULL,
	"held_out" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generation_jobs" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "asked_style" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "asked_style_from" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "judge_contribute" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD CONSTRAINT "judge_renders_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD CONSTRAINT "judge_renders_effect_id_effects_id_fk" FOREIGN KEY ("effect_id") REFERENCES "public"."effects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD CONSTRAINT "judge_renders_effect_version_id_effect_versions_id_fk" FOREIGN KEY ("effect_version_id") REFERENCES "public"."effect_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_renders" ADD CONSTRAINT "judge_renders_agent_run_id_agent_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_signals" ADD CONSTRAINT "judge_signals_render_id_judge_renders_id_fk" FOREIGN KEY ("render_id") REFERENCES "public"."judge_renders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_signals" ADD CONSTRAINT "judge_signals_other_id_judge_renders_id_fk" FOREIGN KEY ("other_id") REFERENCES "public"."judge_renders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "judge_renders_version_idx" ON "judge_renders" USING btree ("effect_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "judge_renders_bench_idx" ON "judge_renders" USING btree ("bench_key");--> statement-breakpoint
CREATE INDEX "judge_renders_state_idx" ON "judge_renders" USING btree ("state");--> statement-breakpoint
CREATE INDEX "judge_renders_owner_idx" ON "judge_renders" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "judge_signals_user_idx" ON "judge_signals" USING btree ("user_hash");--> statement-breakpoint
CREATE INDEX "judge_signals_render_idx" ON "judge_signals" USING btree ("render_id");--> statement-breakpoint
CREATE INDEX "judge_signals_other_idx" ON "judge_signals" USING btree ("other_id");