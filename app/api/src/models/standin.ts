import sharp from 'sharp';
import type { ModelKind } from '@fx/shared';
import { estimateCost, priceText } from './pricing';
import type { Provider, ProviderModel } from './types';

// A provider that makes plain coloured pictures, for the end-to-end checks (GENERATION_STANDIN=true). It never
// talks to a network. Its models use real-looking ids and prices so the dropdown and the cost line can be checked.

const MODELS: { id: string; kind: ModelKind; name: string; price: { amount: number; unit: string; currency: string } }[] = [
  { id: 'fal-ai/nano-banana', kind: 'image', name: 'Nano Banana', price: { amount: 0.0398, unit: 'images', currency: 'USD' } },
  { id: 'fal-ai/flux/dev', kind: 'image', name: 'FLUX.1 [dev]', price: { amount: 0.025, unit: 'megapixels', currency: 'USD' } },
  { id: 'fal-ai/flux/schnell', kind: 'image', name: 'FLUX.1 [schnell]', price: { amount: 0.003, unit: 'megapixels', currency: 'USD' } },
  { id: 'standin/expensive', kind: 'image', name: 'Stand-in Expensive', price: { amount: 1, unit: 'images', currency: 'USD' } },
  {
    id: 'minimax/h3-max-turbo/text-to-video',
    kind: 'video',
    name: 'MiniMax H3 Max Turbo',
    price: { amount: 0.0175, unit: 'seconds', currency: 'USD' },
  },
];

export function createStandInProvider(): Provider {
  let n = 0;
  const picture = async () => {
    n += 1;
    const background = { r: (n * 53) % 256, g: (n * 97) % 256, b: 200 };
    const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background } }).png().toBuffer();
    return { bytes, mime: 'image/png', cost: null };
  };
  return {
    id: 'fal',
    label: 'Stand-in',
    async listModels(kind) {
      return MODELS.filter((m) => m.kind === kind).map((m): ProviderModel => {
        const estimate = estimateCost(m.price, kind);
        return {
          id: m.id,
          provider: 'fal',
          kind,
          name: m.name,
          description: 'Stand-in model for checks',
          price: m.price,
          priceText: priceText(m.price, estimate),
          estimate,
          licence: 'commercial',
          tags: [],
        };
      });
    },
    generate: picture,
    async submit() {
      return { ref: { standin: true } };
    },
    async poll() {
      return { state: 'done', result: await picture() };
    },
  };
}

/** A 16-bit mono WAV: `lead` seconds of silence, then a decaying tone whose pitch depends on the prompt. */
export function standInWav(prompt: string, seconds: number, lead = 0.04): Buffer {
  const rate = 44100;
  let h = 0;
  for (const ch of prompt) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const freq = 180 + (h % 600);
  const n = Math.round(Math.max(0.1, seconds) * rate);
  const pcm = Buffer.alloc(n * 2);
  const start = Math.round(lead * rate);
  for (let i = start; i < n; i++) {
    const t = (i - start) / rate;
    const v = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 12) * 0.5;
    pcm.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/**
 * A stand-in for ElevenLabs sound effects (GENERATION_STANDIN=true and the tests): a tone per prompt, priced like the
 * real model, never a network call. `prompts` records what was asked.
 */
export function createStandInSoundProvider(prompts: string[] = []): Provider {
  const price = { amount: 0.12, unit: 'minutes', currency: 'USD' };
  return {
    id: 'elevenlabs',
    label: 'Stand-in sounds',
    async listModels(kind) {
      if (kind !== 'sound') return [];
      const estimate = estimateCost(price, 'sound');
      return [
        {
          id: 'elevenlabs/eleven_text_to_sound_v3',
          provider: 'elevenlabs',
          kind,
          name: 'Stand-in sound effects',
          description: 'Stand-in model for checks',
          price,
          priceText: priceText(price, estimate, true),
          estimate,
          licence: 'commercial',
          tags: [],
        },
      ];
    },
    async generate(_model, req) {
      prompts.push(req.prompt);
      return { bytes: standInWav(req.prompt, req.seconds ?? 1), mime: 'audio/wav', cost: null };
    },
    async submit() {
      return { ref: { standin: true } };
    },
    async poll() {
      return { state: 'failed', error: 'sounds are not jobs' };
    },
  };
}
