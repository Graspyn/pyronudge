import Anthropic from '@anthropic-ai/sdk';
import { createAnthropic } from '../anthropic';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { ApiError } from '../errors';
import { FITS, type Catalogue, type Plan } from './catalogue';

const planSchema = z.object({
  name: z.string().describe('Short name for the effect, 2 to 5 words, in the language of the description'),
  archetype: z.string(),
  element: z.string(),
  weight: z.number(),
  power: z.number(),
  weapon: z.string(),
  size: z.number(),
  seed: z.number().describe('Any whole number from 1 to 99999; a different seed gives a different variation'),
  fit: z.enum(FITS),
  note: z.string(),
});

function systemPrompt(cat: Catalogue): string {
  const list = (o: Record<string, string>) =>
    Object.entries(o)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n');
  return `You plan game visual effects for an effects tool. A user describes the effect they want. The tool's engine cannot build arbitrary effects yet: it has a composer that builds an effect from one archetype, one element (the colour and material family) and a few numbers. Your job is to pick the inputs that come closest to the description, and to be straight with the user about how close that is.

The effects are stylized, painted-looking, real-time game effects (style pack "${cat.style_pack}"), seen from a raised gameplay camera.

Archetypes:
${list(cat.archetypes)}

Elements:
${list(cat.elements)}

Numbers:
- weight: whole number ${cat.profile.weight.min} to ${cat.profile.weight.max}. 0 is light and fast, 1 normal, 2 heavy and slower.
- power: whole number ${cat.profile.power.min} to ${cat.profile.power.max}. How strong it reads: more and bigger pieces.
- weapon: one of ${cat.profile.weapon.choices.join(', ')}. What causes the hit. It matters most for melee_hit; use magic when nothing fits.
- size: ${cat.profile.size.min} to ${cat.profile.size.max}. Overall scale. 1.0 suits an effect about one character wide.

Choose archetype and element only from the lists, spelled exactly. Pick by what the effect does and how it moves first, and by colour second: a "green fire explosion" is aoe_blast with the element whose colours are closest (toxic), not a poison cloud. When a colour is asked for that no element has, take the nearest and say so.

fit tells the user how well the plan covers the description:
- close: archetype, element and scale all match what was asked.
- partial: the main idea is there, but something they asked for is missing or approximated (a colour, a shape, a second phase, a specific motion).
- poor: nothing in the catalogue really does this; you picked the nearest thing.

note is one or two plain sentences for the user: what will be built, and precisely what from their description it does not cover. If the description is in German, write name and note in German. Do not mention archetype or element identifiers in the note; describe the effect in ordinary words.`;
}

export type ModelPlannerOptions = { model: string; client?: Anthropic };

export function createModelPlanner(cat: Catalogue, opts: ModelPlannerOptions) {
  // credentials from the environment: FX_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY, never ANTHROPIC_AUTH_TOKEN
  const client = opts.client ?? createAnthropic();
  const system = systemPrompt(cat);

  return async function planWithModel(text: string): Promise<Plan> {
    let response;
    try {
      response = await client.messages.parse({
        model: opts.model,
        max_tokens: 4000,
        output_config: { effort: 'low', format: zodOutputFormat(planSchema) },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: `Effect description:\n\n${text}` }],
      });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        throw new ApiError(502, 'model_auth', 'The model key was rejected. Check ANTHROPIC_API_KEY.');
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new ApiError(503, 'model_busy', 'The model is rate limited right now. Try again in a moment.');
      }
      if (err instanceof Anthropic.APIError) {
        throw new ApiError(502, 'model_error', `The model call failed (${err.status ?? 'network'}).`);
      }
      throw err;
    }
    if (response.stop_reason === 'refusal') {
      throw new ApiError(422, 'model_declined', 'The model declined this description. Try describing the effect differently.');
    }
    const out = response.parsed_output;
    if (!out) throw new ApiError(502, 'model_error', 'The model did not return a usable plan.');
    return { ...out, planner: 'model' };
  };
}
