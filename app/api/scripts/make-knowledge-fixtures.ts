// Writes app/fixtures/knowledge (spec 94c): a small, deterministic set of contribution bundles for the aggregator
// tests. Run again after changing the bundle format: npx tsx app/api/scripts/make-knowledge-fixtures.ts
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { canonicalJson, scrubGraph } from '@fx/shared';

const root = join(import.meta.dirname, '../../..');
const out = join(root, 'app/fixtures/knowledge');
rmSync(join(out, 'bundles'), { recursive: true, force: true });
rmSync(join(out, 'deleted'), { recursive: true, force: true });
const hash = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex').slice(0, 32);
const sample = scrubGraph(JSON.parse(readFileSync(join(root, 'effects/samples/knight__melee_hit__team_blue.fx.json'), 'utf8')));
const beam = scrubGraph(JSON.parse(readFileSync(join(root, 'effects/exemplars/stylized/stylized__beam.fx.json'), 'utf8')));
const installs = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const gone = '44444444-4444-4444-8444-444444444444';
const day = '2026-12-01';
const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 180, b: 40, alpha: 1 } } }).png().toBuffer();
const png2 = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 40, g: 120, b: 255, alpha: 1 } } }).png().toBuffer();
const tex = (b: Buffer, prompt: string, score: number) => ({
  kind: 'texture', assetKind: 'texture', sha256: createHash('sha256').update(b).digest('hex'), mime: 'image/png', width: 64, height: 64, bytes: b.length,
  data: b.toString('base64'), prompt, description: prompt, tags: ['glow'], meta: { textureKind: 'shape' }, model: 'fal-ai/flux/schnell',
  embedModel: null, embedding: null, quality: { via: 'kept', score }, safety: { text: false, logo: false, face: false }, day,
});
const effect = (g: Record<string, unknown>, prompt: string) => ({ kind: 'effect', via: 'kept', hash: hash(g), graph: g, prompt, look: 'stylized', stylePack: String(g.style_pack), ai: true, bar: null, day });
const withFlare = (streak: number) => ({ ...sample, layers: [...(sample.layers as unknown[]), { type: 'flare', size: 1, streak }] });
const undone = { ...sample, layers: [...(sample.layers as unknown[]), { type: 'smoke', count: 40 }] };
const pixelBeam = { ...beam, style_pack: 'pixel', tags: ['beam'] };
const stylized = ['stylized__light_hit', 'stylized__heavy_slam', 'stylized__beam', 'stylized__projectile', 'stylized__dash'];
const pick = (a: string, b: string, outcome: number) => ({ kind: 'pick', source: 'judge_page', a: { exemplar: a }, b: { exemplar: b }, outcome, day });

const write = (install: string, n: number, items: unknown[]) => {
  const id = `${install.slice(0, 8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const b = { format: 'fx-contrib', version: 1, id, installId: install, app: { version: 'fixture' }, licence: 'CC0-1.0', createdAt: `${day}T1${n}:00:00.000Z`, items };
  mkdirSync(join(out, 'bundles', install), { recursive: true });
  writeFileSync(join(out, 'bundles', install, `${day}-${id}.json`), JSON.stringify(b, null, 1) + '\n');
};
installs.forEach((install, i) => {
  const picks = [];
  for (let k = 0; k < 8; k++) {
    const a = stylized[(k + i) % 5]!;
    const b = stylized[(k + i + 1 + (k % 2)) % 5]!;
    // everyone prefers the earlier name in the list: a clear order to find
    picks.push(pick(a, b, stylized.indexOf(a) < stylized.indexOf(b) ? 1 : 0));
  }
  write(install, 1, [
    effect(sample, 'a quick blue sword hit'),
    { kind: 'change', actor: 'user', kept: true, request: null, before: withFlare(9 + i), beforeHash: hash(withFlare(9 + i)), after: withFlare(2), afterHash: hash(withFlare(2)), look: 'stylized', day },
    { kind: 'change', actor: 'ai', kept: false, request: 'add smoke', before: sample, beforeHash: hash(sample), after: undone, afterHash: hash(undone), look: 'stylized', day },
    ...picks,
  ]);
  write(install, 2, [
    effect(pixelBeam, 'a pixel art laser beam'),
    tex(png, 'a soft round orange glow', 0.8 + i / 100),
    ...(i === 0 ? [tex(png2, 'a blue company logo on black', 0.9)] : []),
  ]);
});
// feedback (spec 97a): "too small" on the sparks layer; three installs kept a bigger size, one undid more sparks
const sparksAt = (sample.layers as { type: string }[]).findIndex((l) => l.type === 'sparks');
const withSparks = (patch: Record<string, unknown>) => ({ ...sample, layers: (sample.layers as Record<string, unknown>[]).map((l, k) => (k === sparksAt ? { ...l, ...patch } : l)) });
const bigger = withSparks({ size: 0.35 });
const more = withSparks({ count: 20 });
const note = (after: Record<string, unknown> | null, kept: boolean | null, chips: string[], text: string | null = null, target: 'layer' | 'effect' = 'layer') => ({
  kind: 'feedback', target, layerKind: target === 'layer' ? 'sparks' : null, layerIndex: target === 'layer' ? sparksAt : null, chips, text,
  before: sample, beforeHash: hash(sample), after, afterHash: after ? hash(after) : null, kept, via: 'app', look: 'stylized', day,
});
installs.forEach((install, i) => {
  write(install, 3, [
    note(bigger, true, ['too_small'], 'the sparks get lost'),
    ...(i === 0 ? [note(more, false, ['too_small'])] : []),
    ...(i === 1 ? [note(null, null, ['great'], null, 'effect')] : []),
    ...(i === 2 ? [note(bigger, true, ['too_small'], 'see /home/someone/ref.png')] : []),
  ]);
});
write(gone, 1, [effect(sample, 'deleted install')]);
mkdirSync(join(out, 'deleted'), { recursive: true });
writeFileSync(join(out, 'deleted', gone), '');
mkdirSync(join(out, 'bundles', 'broken'), { recursive: true });
writeFileSync(join(out, 'bundles', 'broken', 'not-a-bundle.json'), JSON.stringify({ format: 'something else' }) + '\n');
console.log('ok');
