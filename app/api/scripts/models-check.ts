// npm run models:check: the live model catalogue with the keys in the environment (FAL_KEY or FAL_AI_KEY,
// ELEVENLABS_API_KEY). Reads lists and prices only; generates nothing and costs nothing.
import { MODEL_KINDS } from '@fx/shared';
import { loadConfig } from '../src/config';
import { createCatalogue, createElevenLabsProvider, createFalProvider, type Provider } from '../src/models';

import { join } from 'node:path';

const cfg = loadConfig();
const { falKey, elevenLabsKey } = cfg.generation;
const providers: Provider[] = [];
if (falKey) providers.push(createFalProvider({ apiKey: falKey, priceFile: join(cfg.dataDir, 'cache', 'fal-prices.json') }));
else console.log('fal.ai: no FAL_KEY, left out');
if (elevenLabsKey) providers.push(createElevenLabsProvider({ apiKey: elevenLabsKey }));
else console.log('ElevenLabs: no ELEVENLABS_API_KEY, left out');
const catalogue = createCatalogue(providers);

// the first run fetches every price (fal allows few requests a second); later runs read them from the cache file
for (const kind of MODEL_KINDS) await catalogue.list(kind);
await Promise.all(providers.map((p) => p.pricesSettled?.()));
const fresh = createCatalogue(providers);

for (const kind of MODEL_KINDS) {
  const { items, warnings } = await fresh.list(kind);
  const per = providers.map((p) => `${p.label} ${items.filter((m) => m.provider === p.id).length}`).join(', ');
  const priced = items.filter((m) => m.price).length;
  const estimated = items.filter((m) => m.estimate).length;
  console.log(`\n${kind}: ${items.length} models (${per}), ${priced} with a price, ${estimated} with a cost per generation`);
  for (const w of warnings) console.log(`  warning: ${w}`);
  for (const m of items.slice(0, 5)) {
    console.log(`  ${m.recommended ? '*' : ' '} ${m.id.padEnd(48)} ${m.priceText}`);
  }
}
