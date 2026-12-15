import rawLayerSchema from '../../../../effects/schema/layers.json' with { type: 'json' };

/**
 * The layer schema in a compact form: layer type -> parameter -> [type, default]. The MCP tool get_layer_schema and the
 * effect agent's tool of the same name answer it.
 */
export const LAYER_SCHEMA: Record<string, Record<string, [string, unknown]>> = Object.fromEntries(
  Object.entries((rawLayerSchema as { layers: Record<string, { name: string; type: string; default: unknown }[]> }).layers).map(
    ([type, params]) => [type, Object.fromEntries(params.map((p) => [p.name, [p.type, p.default]]))],
  ),
);

/**
 * What get_layer_schema answers (the effect agent's and the MCP tool's): without a type, the layer types only, so a
 * look-up does not put all 34 types (about 14k tokens) into the conversation; with one type or several (comma
 * separated), their parameters. The whole schema stays readable as the MCP resource fx://layer-schema.
 */
export function layerSchemaAnswer(layerType?: string | null): { ok: true; answer: Record<string, unknown> } | { ok: false; error: string } {
  const asked = [...new Set((layerType ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (!asked.length) {
    return {
      ok: true,
      answer: {
        types: Object.keys(LAYER_SCHEMA),
        note: 'Pass layerType for the parameters of one type, or several comma separated ("sprite,sparks"): parameter -> [value type, default].',
      },
    };
  }
  const unknown = asked.filter((t) => !LAYER_SCHEMA[t]);
  if (unknown.length) return { ok: false, error: `Unknown layer type${unknown.length > 1 ? 's' : ''} "${unknown.join('", "')}". Known: ${Object.keys(LAYER_SCHEMA).join(', ')}.` };
  return { ok: true, answer: Object.fromEntries(asked.map((t) => [t, LAYER_SCHEMA[t]])) };
}
