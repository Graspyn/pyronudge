CREATE TABLE "asset_uses" (
	"asset_id" uuid NOT NULL,
	"effect_id" uuid NOT NULL,
	"first_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_uses_asset_id_effect_id_pk" PRIMARY KEY("asset_id","effect_id")
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "made_from" jsonb;--> statement-breakpoint
ALTER TABLE "asset_uses" ADD CONSTRAINT "asset_uses_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_uses" ADD CONSTRAINT "asset_uses_effect_id_effects_id_fk" FOREIGN KEY ("effect_id") REFERENCES "public"."effects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_uses_effect_idx" ON "asset_uses" USING btree ("effect_id");--> statement-breakpoint
-- Existing AI assets: made_from, a first description and tags from what the row already knows (a texture's prompt is
-- on the picture it was made from). The AI that made them did not write a description, so it is the prompt.
UPDATE "assets" a SET
	"made_from" = jsonb_strip_nulls(jsonb_build_object(
		'tool', CASE a."kind" WHEN 'texture' THEN 'make_texture' WHEN 'flipbook' THEN 'make_flipbook' ELSE 'make_sound' END,
		'source', CASE WHEN a."kind" = 'flipbook' THEN coalesce(a."meta"->'flipbook'->>'source', 'paint') END,
		'prompt', coalesce(a."prompt", s."prompt"),
		'model', coalesce(a."model", s."model"),
		'kind', coalesce(a."meta"->'texture'->>'kind', a."meta"->'flipbook'->>'kind'),
		'seed', a."meta"->'flipbook'->'seed',
		'params', a."meta"->'flipbook'->'params',
		'sourceAssetId', a."source_asset_id"
	)),
	"description" = left(coalesce(a."prompt", s."prompt", ''), 300),
	"tags" = ARRAY(
		SELECT DISTINCT lower(t) FROM unnest(ARRAY[
			a."kind"::text,
			a."meta"->'texture'->>'kind',
			a."meta"->'flipbook'->>'kind',
			CASE WHEN a."kind" = 'flipbook' THEN coalesce(a."meta"->'flipbook'->>'source', 'paint') END
		]) AS t WHERE t IS NOT NULL
	)
FROM "assets" a2
LEFT JOIN "assets" s ON s."id" = a2."source_asset_id"
WHERE a."id" = a2."id" AND a."origin" = 'ai' AND a."kind" IN ('texture', 'flipbook', 'sound');
--> statement-breakpoint
-- Existing effects: the AI assets any saved version already points at.
INSERT INTO "asset_uses" ("asset_id", "effect_id", "first_used_at")
SELECT a."id", v."effect_id", min(v."created_at")
FROM "effect_versions" v
JOIN "effects" e ON e."id" = v."effect_id"
JOIN "assets" a ON a."project_id" = e."project_id" AND a."origin" = 'ai' AND a."kind" IN ('texture', 'flipbook')
WHERE position('asset:' || a."id"::text IN v."graph"::text) > 0
GROUP BY a."id", v."effect_id"
ON CONFLICT DO NOTHING;
