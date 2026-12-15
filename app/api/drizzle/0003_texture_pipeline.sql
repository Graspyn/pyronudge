ALTER TYPE "public"."asset_kind" ADD VALUE 'flipbook';--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "source_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "meta" jsonb;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "preview_key" text;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_source_asset_id_assets_id_fk" FOREIGN KEY ("source_asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;