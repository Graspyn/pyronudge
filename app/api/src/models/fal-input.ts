import type { GenerateRequest } from './types';

// Builds the input of a fal.ai model from its OpenAPI schema, so each model gets the fields it really has (fal
// models differ: `image_size` or `aspect_ratio`, `duration` as "5" or 5, `image_url` or `start_image_url`).

type Schema = {
  $ref?: string;
  type?: string;
  enum?: unknown[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  properties?: Record<string, Schema>;
  default?: unknown;
};
export type OpenApi = {
  paths?: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: Schema }> } } }>;
  components?: { schemas?: Record<string, Schema> };
};

const IMAGE_FIELDS = ['image_url', 'start_image_url', 'first_frame_url', 'first_frame_image_url', 'start_frame_url'];
const DURATION_FIELDS = ['duration', 'duration_seconds', 'duration_secs', 'seconds'];

function deref(api: OpenApi, s: Schema | undefined, depth = 0): Schema | undefined {
  if (!s || depth > 8) return s;
  if (s.$ref) {
    const name = s.$ref.split('/').pop() ?? '';
    return deref(api, api.components?.schemas?.[name], depth + 1);
  }
  return s;
}

/** Every enum value a property allows, through $ref, anyOf, oneOf and allOf. */
function enumOf(api: OpenApi, s: Schema | undefined, depth = 0): unknown[] {
  const r = deref(api, s);
  if (!r || depth > 8) return [];
  const own = r.enum ?? [];
  const nested = [...(r.anyOf ?? []), ...(r.oneOf ?? []), ...(r.allOf ?? [])].flatMap((x) => enumOf(api, x, depth + 1));
  return [...own, ...nested];
}

function typesOf(api: OpenApi, s: Schema | undefined, depth = 0): string[] {
  const r = deref(api, s);
  if (!r || depth > 8) return [];
  return [...(r.type ? [r.type] : []), ...[...(r.anyOf ?? []), ...(r.oneOf ?? []), ...(r.allOf ?? [])].flatMap((x) => typesOf(api, x, depth + 1))];
}

/** The input properties of the model's POST endpoint (or of the first `...Input` schema). */
export function inputProperties(api: OpenApi | null, modelId: string): Record<string, Schema> | null {
  if (!api) return null;
  const path = api.paths?.[`/${modelId}`]?.post?.requestBody?.content?.['application/json']?.schema;
  let input = deref(api, path);
  if (!input?.properties) {
    const name = Object.keys(api.components?.schemas ?? {}).find((k) => k.endsWith('Input'));
    input = name ? deref(api, api.components!.schemas![name]) : undefined;
  }
  return input?.properties ? input.properties : null;
}

/** The allowed value nearest to `want`, in the type the model expects. */
function nearestNumber(values: unknown[], want: number): { value: unknown; n: number } | null {
  let best: { value: unknown; n: number } | null = null;
  for (const v of values) {
    const n = Number(String(v).replace(/s$/, ''));
    if (!Number.isFinite(n)) continue;
    if (!best || Math.abs(n - want) < Math.abs(best.n - want) || (Math.abs(n - want) === Math.abs(best.n - want) && n < best.n)) {
      best = { value: v, n };
    }
  }
  return best;
}

/** fal.ai's picture size presets, as sizes and as aspect ratios for the models that take those instead. */
const SIZES: Record<string, { width: number; height: number }> = {
  square_hd: { width: 1024, height: 1024 },
  landscape_16_9: { width: 1344, height: 768 },
  landscape_4_3: { width: 1152, height: 864 },
};
const ASPECTS: Record<string, string> = { square_hd: '1:1', square: '1:1', landscape_16_9: '16:9', landscape_4_3: '4:3' };

export type BuiltInput = { body: Record<string, unknown>; seconds?: number | undefined };

/**
 * The request body for one generation. Without a schema (it could not be read) the common fields are sent, which
 * the fal models of the shortlist all accept.
 */
export function buildFalInput(api: OpenApi | null, modelId: string, req: GenerateRequest, opts: { sync: boolean }): BuiltInput {
  const props = inputProperties(api, modelId);
  const body: Record<string, unknown> = { prompt: req.prompt };
  const has = (k: string) => (props ? k in props : false);
  const allowed = (k: string) => enumOf(api!, props?.[k]);

  if (!props) {
    if (req.kind === 'image') Object.assign(body, { image_size: req.imageSize ?? 'square_hd', num_images: 1 });
    // image edit models (edit_texture) take the picture as a list
    if (req.kind === 'image' && req.image) body.image_urls = [dataUri(req.image)];
    if (opts.sync) body.sync_mode = true;
    if (req.kind === 'video') {
      body.duration = String(Math.round(req.seconds ?? 5));
      if (req.image) body.image_url = dataUri(req.image);
    }
    return { body, seconds: req.kind === 'video' ? Math.round(req.seconds ?? 5) : undefined };
  }

  if (opts.sync && has('sync_mode')) body.sync_mode = true;
  if (has('num_images')) body.num_images = 1;
  if (has('image_size')) {
    const values = allowed('image_size');
    const want = req.imageSize ?? 'square_hd';
    body.image_size = values.includes(want) ? want : (SIZES[want] ?? { width: 1024, height: 1024 });
  }
  if (has('aspect_ratio')) {
    const values = allowed('aspect_ratio');
    const want = ASPECTS[req.imageSize ?? 'square_hd'] ?? '1:1';
    if (values.length === 0 || values.includes(want)) body.aspect_ratio = want;
    else if (values.includes('1:1')) body.aspect_ratio = '1:1';
  }
  if (req.kind === 'image' && req.seed !== undefined && has('seed')) body.seed = req.seed;
  if (req.kind === 'image' && has('resolution')) {
    const values = allowed('resolution');
    if (values.includes('1K')) body.resolution = '1K';
  }
  if (req.kind === 'image' && has('output_format') && allowed('output_format').includes('png')) body.output_format = 'png';
  if (req.kind === 'image' && req.image) {
    if (has('image_urls')) body.image_urls = [dataUri(req.image)];
    else if (has('image_url')) body.image_url = dataUri(req.image);
  }
  // effects have their own sound; a silent clip is also cheaper on the models that price audio extra
  if (has('generate_audio')) body.generate_audio = false;

  let seconds: number | undefined;
  if (req.kind === 'video') {
    const want = req.seconds ?? 5;
    const field = DURATION_FIELDS.find(has);
    if (field) {
      const values = allowed(field);
      const pick = values.length ? nearestNumber(values, want) : null;
      if (pick) {
        body[field] = pick.value;
        seconds = pick.n;
      } else {
        const types = typesOf(api!, props[field]);
        seconds = Math.round(want);
        body[field] = types.includes('string') && !types.includes('integer') && !types.includes('number') ? String(seconds) : seconds;
      }
    }
    if (req.image) {
      const field = IMAGE_FIELDS.find(has) ?? (has('image_urls') ? 'image_urls' : null);
      if (field === 'image_urls') body.image_urls = [dataUri(req.image)];
      else if (field) body[field] = dataUri(req.image);
    }
  }
  return { body, seconds };
}

const dataUri = (img: { bytes: Buffer; mime: string }) => `data:${img.mime};base64,${img.bytes.toString('base64')}`;
