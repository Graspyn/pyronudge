CREATE TABLE "library_savings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"global_asset_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"effect_id" uuid,
	"asset_id" uuid,
	"via" text NOT NULL,
	"saved_usd" double precision DEFAULT 0 NOT NULL,
	"similarity" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "library_savings" ADD CONSTRAINT "library_savings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_savings" ADD CONSTRAINT "library_savings_global_asset_id_global_assets_id_fk" FOREIGN KEY ("global_asset_id") REFERENCES "public"."global_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_savings_user_idx" ON "library_savings" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "library_savings_global_idx" ON "library_savings" USING btree ("global_asset_id");