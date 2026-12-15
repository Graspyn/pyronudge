CREATE TABLE "studio_tabs" (
	"user_id" uuid NOT NULL,
	"tab_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"effect_id" uuid NOT NULL,
	"state" jsonb NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_tabs_user_id_tab_id_pk" PRIMARY KEY("user_id","tab_id")
);
--> statement-breakpoint
ALTER TABLE "effect_versions" ADD COLUMN "studio_tab" text;--> statement-breakpoint
ALTER TABLE "studio_tabs" ADD CONSTRAINT "studio_tabs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;