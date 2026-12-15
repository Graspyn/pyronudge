import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FeedbackChip, KnowledgePack, ReviewDecisions } from '@fx/shared';
import { buildFeedback, feedbackFix, feedbackHints, type FeedbackOutcome } from '../src/knowledge/feedback';
import { readBarOverride, readExemplarBars, readNorthStarFile } from '../src/agent/north-star';
import { globalAssets } from '../src/db/schema';
import { aggregate, candidateExemplar, packNumber } from '../src/knowledge/aggregate';
import { createKnowledge } from '../src/knowledge';
import { buildStats, graphChanges, recipeIn, summariseLessons } from '../src/knowledge/learn';
import { decodePack, encodePack, loadTrustedKeys, newSigningKey, sha256Hex, signPack, verifyPack } from '../src/knowledge/pack';
import { readFolder } from '../src/knowledge/source';
import { lessonsText, readLessons } from '../src/knowledge/read';
import { recipeTools } from '../src/tools/recipes';
import { loadExemplars } from '../src/tools/exemplars';
import { loadRecipes } from '../src/tools/recipes';
import { call, fixtures, makeApp, type TestApp } from './helpers';

// The knowledge pack (spec 94c): the aggregator on a fixture set, its signature, and an install applying it.

const NO_DECISIONS: ReviewDecisions = { format: 'fx-knowledge-decisions', version: 1, decisions: {} };
const AT = new Date('2026-12-02T03:00:00Z');

async function build(decisions = NO_DECISIONS) {
  const data = await readFolder(join(fixtures, 'knowledge'));
  return {
    data,
    ...(await aggregate(data.bundles, {
      at: AT,
      exemplars: loadExemplars(),
      exemplarBars: readExemplarBars(),
      northStars: readNorthStarFile(),
      recipes: loadRecipes(),
      decisions,
      deleted: data.deleted,
    })),
  };
}

describe('what the aggregator learns', () => {
  it('describes a change as atomic steps and finds recipes in a graph', () => {
    const a = { layers: [{ type: 'flare', streak: 9, size: 1 }, { type: 'sprite' }] };
    const b = { layers: [{ type: 'flare', streak: 2, size: 1 }, { type: 'smoke' }], length: 1 };
    expect(graphChanges(a, b)).toEqual(['+layer smoke', '-layer sprite', 'flare.streak down']);
    expect(recipeIn({ layers: [{ type: 'trail' }, { type: 'sprite' }] }, { layers: [{ type: 'trail' }] } as never)).toBe(true);
    expect(recipeIn({ layers: [{ type: 'sprite', texture: 'x' }] }, { layers: [{ type: 'sprite', texture: 'y' }] } as never)).toBe(false);
  });

  it('needs fixes from several installs for a lesson, and counts one vote per graph', () => {
    const before = { format: 'fxgraph', style_pack: 'stylized-mobile', layers: [{ type: 'flare', size: 1, streak: 9 }] };
    const after = { ...before, layers: [{ type: 'flare', size: 1, streak: 2 }] };
    expect(summariseLessons([1, 2, 3].map(() => ({ before, after, install: 'one' })))).toEqual([]);
    const lessons = summariseLessons(['a', 'b', 'c'].map((install) => ({ before, after, install })));
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({ look: 'stylized', change: 'flare.streak down', fixes: 3, installs: 3 });
    const stats = buildStats(
      [
        { hash: 'h1', graph: after, kept: true, install: 'a' },
        { hash: 'h1', graph: after, kept: false, install: 'b' },
        { hash: 'h2', graph: before, kept: false, install: 'b' },
      ],
      [],
      AT,
    );
    expect(stats.effects).toEqual({ kept: 1, undone: 1, installs: 2 });
    expect(stats.looks.stylized!.layers.flare).toEqual({ kept: 1, undone: 1, rate: 0.5 });
    expect(stats.looks.stylized!.params['flare.streak']!.keptMedian).toBe(2);
  });
});

describe('the aggregator on the fixture set', () => {
  it('dedupes, re-checks, and builds every part of the pack', async () => {
    const { pack, report, data, training } = await build();
    // one invalid file and one deleted install are left out
    expect(data.deleted.has('44444444-4444-4444-8444-444444444444')).toBe(true);
    expect(report.bundles).toEqual({ read: 11, invalid: 1, deleted: 1 });
    expect(pack.source).toEqual({ bundles: 9, installs: 3, items: 46 });
    expect(pack.pack).toBe(packNumber(AT));
    // safety: the texture whose words say "logo" is dropped; the same picture from three installs joins once
    expect(report.items.dropped).toEqual({ 'texture: safety flag': 1, 'feedback: personal data in the text': 1 });
    expect(pack.library).toHaveLength(1);
    expect(pack.library[0]!.prompt).toBe('a soft round orange glow');
    // stats: kept vs undone, the recipe the sample holds
    expect(pack.stats.effects).toMatchObject({ kept: 3, undone: 1, installs: 3 });
    expect(pack.stats.looks.stylized!.layers.smoke).toMatchObject({ kept: 0, undone: 1 });
    expect(pack.stats.recipes.impact_flash).toMatchObject({ kept: 2, undone: 1 });
    // lessons: three installs lowered the flare streak to fix the same bar part
    expect(pack.lessons.map((l) => l.change)).toEqual(['flare.streak down', 'sparks.size up']);
    // feedback (spec 97a): "too small" on sparks layers; a bigger size was kept on 3 installs, more sparks undone once
    expect(pack.stats.feedback?.['too_small|sparks']).toEqual({
      kept: 3,
      undone: 1,
      rate: 0.667,
      fixes: { 'sparks.size up': { kept: 3, undone: 0, rate: 0.8 }, 'sparks.count up': { kept: 0, undone: 1, rate: 0.333 } },
    });
    expect(pack.stats.feedback?.['great|effect']).toBeUndefined();
    expect(pack.lessons[1]).toMatchObject({ id: 'feedback|too_small|sparks|sparks.size up', part: 'Feedback: too small', fixes: 3, installs: 3 });
    // training readiness: the kept fix from three installs is one example; the counts are in the report
    expect(training.fixes).toHaveLength(1);
    expect(training.fixes[0]).toMatchObject({ target: { scope: 'layer', layer_index: 4, layer_kind: 'sparks' }, chips: ['too_small'], changes: ['sparks.size up'], installs: 3 });
    expect(training.fixes[0]!.critique).toContain('Feedback on layer 5 (sparks): too small.');
    expect(report.training).toEqual({ generator: 1, fixes: 1 });
    expect(training.generator[0]).toMatchObject({ look: 'stylized', installs: 3 });
    expect(report.lines.some((l) => l.startsWith('Feedback: 5 notes (1 praise), 3 of 4 fixes kept'))).toBe(true);
    // calibration: 24 picks between stylized exemplars from 3 installs; the order the picks follow comes out
    expect(pack.bar?.picks.stylized).toBe(24);
    expect(pack.bar?.northStars?.stylized?.map((n) => n.name)).toEqual(['stylized__light_hit', 'stylized__heavy_slam', 'stylized__beam']);
    expect(pack.bar?.weights?.stylized).toBeTruthy();
    expect(pack.bar?.weights?.anime).toBeUndefined();
    // exemplar candidate: a pixel beam fills a gap and waits for review (nothing is promoted without a measured score)
    expect(pack.exemplars).toEqual([]);
    expect(pack.review.candidates.map((c) => c.name)).toEqual(['pixel__beam']);
    expect(pack.review.candidates[0]).toMatchObject({ installs: 3, kind: 'beam', style: 'pixel' });
  });

  it('gives the same pack whatever order the bundles come in', async () => {
    const data = await readFolder(join(fixtures, 'knowledge'));
    const o = { at: AT, exemplars: loadExemplars(), exemplarBars: readExemplarBars(), northStars: readNorthStarFile(), recipes: loadRecipes(), decisions: NO_DECISIONS, deleted: data.deleted };
    const a = await aggregate(data.bundles, o);
    const b = await aggregate([...data.bundles].reverse(), o);
    expect(encodePack(b.pack).equals(encodePack(a.pack))).toBe(true);
  });

  it('ships approved candidates as exemplars and never offers rejected ones again', async () => {
    const first = await build();
    const c = first.pack.review.candidates[0]!;
    const approved = await build({ ...NO_DECISIONS, decisions: { [c.id]: { decision: 'approve', at: AT.toISOString(), exemplar: candidateExemplar(c) } } });
    expect(approved.pack.exemplars.map((e) => e.name)).toEqual(['pixel__beam']);
    expect(approved.pack.review.candidates).toEqual([]);
    const rejected = await build({ ...NO_DECISIONS, decisions: { [c.id]: { decision: 'reject', at: AT.toISOString() } } });
    expect(rejected.pack.exemplars).toEqual([]);
    expect(rejected.pack.review.candidates).toEqual([]);
  });
});

describe('what feedback taught (spec 97a)', () => {
  it('gives the AI the fixes people kept, and the ones they undid, for the same chip on the same layer kind', async () => {
    const { pack } = await build();
    const note = (type: string, chips: FeedbackChip[]) => ({ target: { scope: 'layer' as const, index: 4, type, name: '' }, chips, text: '' });
    // the fixture set: three installs kept a bigger size; more sparks was undone once (too few to warn about)
    expect(feedbackHints(pack.stats, [note('sparks', ['too_small', 'great'])])).toEqual(['"Too small" on sparks layers: people kept raising sparks.size (3 of 3).']);
    expect(feedbackHints(pack.stats, [note('sparks', ['great']), note('trail', ['too_small'])])).toEqual([]);
    const outcomes: FeedbackOutcome[] = [
      ...[1, 2, 3].map((i) => ({ chips: ['too_small'], layerKind: 'sparks', before: { layers: [{ type: 'sparks', size: 0.2 }] }, after: { layers: [{ type: 'sparks', size: 0.4 }] }, kept: true, install: `i${i}` })),
      ...[1, 2].map((i) => ({ chips: ['too_small'], layerKind: 'sparks', before: { layers: [{ type: 'sparks', count: 6 }] }, after: { layers: [{ type: 'sparks', count: 30 }] }, kept: false, install: `u${i}` })),
    ];
    const more = buildFeedback(outcomes);
    expect(more.lessons.map((l) => l.change)).toEqual(['sparks.size up']);
    const hints = feedbackHints({ feedback: more.stats }, [note('sparks', ['too_small']), note('trail', ['too_small'])]);
    expect(hints).toEqual(['"Too small" on sparks layers: people kept raising sparks.size (3 of 3); they undid raising sparks.count (2 of 2).']);
  });

  it('aims a fix at the layer kind, or at the whole graph for the whole effect', () => {
    const before = { layers: [{ type: 'sparks', size: 0.2 }, { type: 'smoke', count: 4 }] };
    const after = { layers: [{ type: 'sparks', size: 0.5 }, { type: 'smoke', count: 12 }] };
    expect(feedbackFix(before, after, 'sparks')).toEqual(['sparks.size up']);
    expect(feedbackFix(before, after, null)).toEqual(['smoke.count up', 'sparks.size up']);
    // fixed elsewhere: every change counts
    expect(feedbackFix(before, after, 'trail')).toEqual(['smoke.count up', 'sparks.size up']);
  });
});

describe('lessons written by hand', () => {
  it('reword a counted lesson and keep its counts, or add a new one', async () => {
    const data = await readFolder(join(fixtures, 'knowledge'));
    const o = { at: AT, exemplars: loadExemplars(), exemplarBars: readExemplarBars(), northStars: readNorthStarFile(), recipes: loadRecipes(), decisions: NO_DECISIONS, deleted: data.deleted };
    const counted = (await aggregate(data.bundles, o)).pack.lessons[0]!;
    const extra = { id: 'hand:anime-smear', look: 'anime', part: 'motion', change: '+layer smear', text: 'Anime hits read faster with a one-frame smear.', fixes: 1, installs: 1 };
    const { pack } = await aggregate(data.bundles, { ...o, curatedLessons: [{ ...counted, text: 'Keep stylized flare streaks short.', fixes: 99 }, extra] });
    const rest = (await aggregate(data.bundles, o)).pack.lessons.slice(1);
    expect(pack.lessons).toEqual([{ ...counted, text: 'Keep stylized flare streaks short.' }, ...rest, extra]);
  });
});

describe('signing the pack', () => {
  it('verifies with a trusted key only, and fails on any changed byte', async () => {
    const { pack } = await build();
    const bytes = encodePack(pack);
    const k = newSigningKey();
    const other = newSigningKey();
    const { signature, keyId } = signPack(bytes, k.privateKeyPem);
    expect(keyId).toBe(k.keyId);
    const dir = await mkdtemp(join(tmpdir(), 'fx-keys-'));
    await writeFile(join(dir, 'trusted-keys.json'), JSON.stringify({ keys: [{ publicKey: k.publicKey }, { publicKey: 'not a key' }] }));
    const trusted = loadTrustedKeys(dir);
    expect(trusted.map((t) => t.id)).toEqual([k.keyId]);
    expect(verifyPack(bytes, signature, trusted)?.id).toBe(k.keyId);
    const tampered = Buffer.from(bytes);
    tampered[tampered.length - 9]! ^= 1;
    expect(verifyPack(tampered, signature, trusted)).toBeNull();
    expect(verifyPack(bytes, signature, loadTrustedKeys(join(dir, 'none'), [other.publicKey]))).toBeNull();
    expect(decodePack(bytes)).toEqual(pack);
    await rm(dir, { recursive: true, force: true });
  });
});

describe('an install applies a pack (end to end)', () => {
  let t: TestApp;
  let dir: string;
  let pack: KnowledgePack;
  const key = newSigningKey();

  async function publish(p: KnowledgePack, o: { signWith?: string; tamper?: boolean } = {}) {
    const bytes = encodePack(p);
    const file = `fx-knowledge-${p.pack}.json.gz`;
    const signed = signPack(bytes, o.signWith ?? key.privateKeyPem);
    const onDisk = Buffer.from(bytes);
    if (o.tamper) onDisk[onDisk.length - 9]! ^= 1;
    await writeFile(join(dir, file), onDisk);
    await writeFile(join(dir, 'latest.json'), JSON.stringify({ format: 'fx-knowledge-latest', pack: p.pack, url: file, sha256: sha256Hex(o.tamper ? onDisk : bytes), signature: signed.signature, keyId: signed.keyId }));
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fx-pack-'));
    const repo = join(dir, 'repo');
    await mkdir(join(repo, 'review'), { recursive: true });
    await writeFile(join(repo, 'trusted-keys.json'), JSON.stringify({ keys: [{ publicKey: key.publicKey }] }));
    const first = await build();
    const c = first.pack.review.candidates[0]!;
    pack = (await build({ ...NO_DECISIONS, decisions: { [c.id]: { decision: 'approve', at: AT.toISOString(), exemplar: candidateExemplar(c) } } })).pack;
    // a second candidate stays for the review page
    pack = { ...pack, review: first.pack.review };
    t = await makeApp({ knowledge: { url: join(dir, 'latest.json'), repoDir: repo } });
  });
  afterAll(async () => {
    await t.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a pack signed by an unknown key or changed on the way', async () => {
    await publish(pack, { signWith: newSigningKey().privateKeyPem });
    expect((await call(t.app, { method: 'POST', url: '/api/knowledge/check' })).json).toMatchObject({ lastResult: 'bad_signature', current: null });
    await publish(pack, { tamper: true });
    expect((await call(t.app, { method: 'POST', url: '/api/knowledge/check' })).json).toMatchObject({ lastResult: 'bad_signature', current: null });
  });

  it('applies a signed pack: exemplars, library, bar, recipe order and lessons', async () => {
    const before = (await call(t.app, { method: 'GET', url: '/api/exemplars' })).json.items.length;
    await publish(pack);
    const s = await call(t.app, { method: 'POST', url: '/api/knowledge/check' });
    expect(s.json).toMatchObject({ lastResult: 'applied', trustedKeys: 1, current: { pack: pack.pack, counts: { exemplars: 1, lessons: 2, candidates: 1 } } });
    // the approved exemplar plays in the gallery like a shipped one
    const after = (await call(t.app, { method: 'GET', url: '/api/exemplars' })).json.items as { name: string }[];
    expect(after.length).toBe(before + 1);
    expect(after.map((e) => e.name)).toContain('pixel__beam');
    // the shared texture is in the global library, approved
    const rows = await t.database.db.select().from(globalAssets);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'approved', ownerHash: 'knowledge-pack', sha256: pack.library[0]!.sha256 });
    // the bar's calibration from everyone's picks, under the owner's own (there is none here)
    expect(readBarOverride(join(t.dir, 'judge', 'bar.json'))?.northStars?.stylized?.[0]?.name).toBe('stylized__light_hit');
    // retrieval prefers what people keep: the recipe kept most comes first, with its numbers; the agent gets the lessons
    const recipes = recipeTools(null as never, undefined, join(t.dir, 'knowledge')).listRecipes(t.user);
    expect(recipes[0]).toMatchObject({ name: 'impact_flash', kept: '60 % kept (2 kept, 1 undone)' });
    expect(lessonsText(readLessons(join(t.dir, 'knowledge')))).toContain('lowering flare.streak fixed it in 3 of 3 kept fixes');
    // the same pack again is not applied twice
    expect((await call(t.app, { method: 'POST', url: '/api/knowledge/check' })).json.lastResult).toBe('up_to_date');
    expect(await t.database.db.select().from(globalAssets)).toHaveLength(1);
  });

  it('lets the owner review candidates and writes the decision for the next pack', async () => {
    // the local user is the admin until accounts exist
    const list = await call(t.app, { method: 'GET', url: '/api/knowledge/candidates' });
    expect(list.status).toBe(200);
    expect(list.json.items).toHaveLength(1);
    const id = list.json.items[0].id as string;
    const open = await call(t.app, { method: 'POST', url: `/api/knowledge/candidates/${id}/open` });
    expect(open.status).toBe(201);
    const effect = await call(t.app, { method: 'GET', url: `/api/effects/${open.json.effectId}` });
    expect(effect.json.name).toBe('pixel__beam (candidate)');
    const d = await call(t.app, { method: 'POST', url: `/api/knowledge/candidates/${id}`, payload: { decision: 'reject' } });
    expect(d.json.decision).toBe('reject');
    const file = JSON.parse(await readFile(join(dir, 'repo', 'review', 'decisions.json'), 'utf8')) as ReviewDecisions;
    expect(file.decisions[id]).toMatchObject({ decision: 'reject' });
  });

  it('can be switched off, and then looks for nothing', async () => {
    await call(t.app, { method: 'PATCH', url: '/api/knowledge', payload: { check: false } });
    const s = await t.app.knowledge.check();
    expect(s).toMatchObject({ check: false, lastResult: 'off' });
  });

  it('keeps only a switch the user moved, so the server default still applies otherwise', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-know-'));
    const deps = { db: t.database.db, storage: t.storage };
    await createKnowledge(deps, { dir, url: 'x', check: false }).check();
    expect((await createKnowledge(deps, { dir, url: 'x', check: true }).status()).check).toBe(true);
    await createKnowledge(deps, { dir, url: 'x', check: true }).setSettings({ check: false });
    expect((await createKnowledge(deps, { dir, url: 'x', check: true }).status()).check).toBe(false);
  });
});
