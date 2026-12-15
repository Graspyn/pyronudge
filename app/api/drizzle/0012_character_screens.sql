ALTER TABLE "characters" ADD COLUMN "turntable_key" text;--> statement-breakpoint
ALTER TABLE "moves" ADD COLUMN "corrections" jsonb DEFAULT '{}'::jsonb NOT NULL;