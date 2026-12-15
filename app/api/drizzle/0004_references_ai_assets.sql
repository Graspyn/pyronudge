CREATE TYPE "public"."asset_origin" AS ENUM('user', 'ai');--> statement-breakpoint
CREATE TYPE "public"."reference_role" AS ENUM('style', 'motion', 'keyframe');--> statement-breakpoint
CREATE TABLE "effect_references" (
	"id" uuid PRIMARY KEY NOT NULL,
	"effect_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"role" "reference_role" NOT NULL,
	"position" integer NOT NULL,
	"time" double precision,
	"note" text DEFAULT '' NOT NULL,
	"start_s" double precision,
	"end_s" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "assets_project_sha_live_idx";--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "origin" "asset_origin" DEFAULT 'user' NOT NULL;--> statement-breakpoint
-- backfill (spec 13): textures, flipbooks and sounds are made by the AI, everything else is a reference.
-- kind is compared as text: on a fresh database 0003 adds "flipbook" in the same transaction, and a new enum value
-- cannot be used before that transaction commits
UPDATE "assets" SET "origin" = 'ai' WHERE "kind"::text IN ('texture', 'flipbook', 'sound');--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "effect_id" uuid;--> statement-breakpoint
ALTER TABLE "effects" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "effect_references" ADD CONSTRAINT "effect_references_effect_id_effects_id_fk" FOREIGN KEY ("effect_id") REFERENCES "public"."effects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "effect_references" ADD CONSTRAINT "effect_references_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "effect_references_effect_idx" ON "effect_references" USING btree ("effect_id");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_effect_id_effects_id_fk" FOREIGN KEY ("effect_id") REFERENCES "public"."effects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_effect_idx" ON "assets" USING btree ("effect_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_project_origin_sha_live_idx" ON "assets" USING btree ("project_id","origin","sha256") WHERE "assets"."deleted_at" is null;