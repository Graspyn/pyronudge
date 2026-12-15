CREATE TABLE "global_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "asset_kind" NOT NULL,
	"owner_hash" text NOT NULL,
	"source_asset_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"width" integer,
	"height" integer,
	"sha256" text NOT NULL,
	"storage_key" text,
	"thumb_key" text,
	"preview_key" text,
	"prompt" text,
	"description" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"made_from" jsonb,
	"meta" jsonb,
	"model" text,
	"embed_model" text,
	"dim" integer,
	"embedding" double precision[],
	"status" text NOT NULL,
	"safety" jsonb DEFAULT '{"text":false,"logo":false,"face":false,"notes":[]}'::jsonb NOT NULL,
	"quality_via" text,
	"quality_score" double precision,
	"reuse_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"withdrawn_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "keep_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "good_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "good_via" text;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "judge_score" double precision;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "judged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "library_outcome" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "library_contribute" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "library_terms_version" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "library_terms_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "global_assets_source_idx" ON "global_assets" USING btree ("source_asset_id");--> statement-breakpoint
CREATE INDEX "global_assets_status_idx" ON "global_assets" USING btree ("status");--> statement-breakpoint
CREATE INDEX "global_assets_owner_idx" ON "global_assets" USING btree ("owner_hash");