ALTER TABLE "users" ALTER COLUMN "judge_pairs" SET DEFAULT false;--> statement-breakpoint
UPDATE "users" SET "judge_pairs" = false;
