import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkBundle, contribItem, CONTRIB_TEXT, scrubGraph, scrubPrompt, type ContribBundle, type ContribFeedback } from '@fx/shared';
import { eq } from 'drizzle-orm';
import { handle, type Bucket, type Env } from '../../../infra/collect/src/handler';
import { agentRuns, studioRequests } from '../src/db/schema';
import { newId } from '../src/ids';
import { call, effectsDir, makeApp, type TestApp } from './helpers';

// Contributions (spec 94c): opt-in, scrubbed, sent to the upload API, deletable.

const sample = async () => JSON.parse(await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));

function memoryBucket(): Bucket & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    put: async (k, v) => void data.set(k, v),
    get: async (k) => (data.has(k) ? { text: async () => data.get(k)! } : null),
    delete: async (keys) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
    list: async ({ prefix }) => ({ objects: [...data.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false }),
  };
}

/** The real upload API (infra/collect) behind a fetch, counting what reaches it. */
function endpoint() {
  const bucket = memoryBucket();
  const env: Env = { BUCKET: bucket, OPERATOR_CONTACT: 'privacy@example.org', RETENTION_DAYS: '365', REGION: 'EU' };
  const calls: { method: string; path: string }[] = [];
  const doFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    calls.push({ method: req.method, path: new URL(req.url).pathname });
    return handle(req, env);
  }) as typeof fetch;
  const uploads = () => calls.filter((c) => c.method === 'POST' && c.path === '/v1/bundles').length;
  const stored = () => [...bucket.data.entries()].filter(([k]) => k.startsWith('bundles/')).map(([, v]) => JSON.parse(v) as ContribBundle);
  return { bucket, calls, doFetch, uploads, stored };
}

describe('privacy notice', () => {
  it('docs/privacy.md says the same as the app, word for word', async () => {
    const doc = await readFile(join(import.meta.dirname, '../../../docs/privacy.md'), 'utf8');
    for (const line of [CONTRIB_TEXT.why, ...CONTRIB_TEXT.collects, ...CONTRIB_TEXT.never, CONTRIB_TEXT.licence, CONTRIB_TEXT.deletion]) {
      expect(doc, line).toContain(line);
    }
  });
});

describe('scrubbing', () => {
  it('takes personal bits out of prompts and graphs', () => {
    expect(scrubPrompt('a blue slash for /home/anna/game, ask anna@example.com or https://x.test/a')).toBe('a blue slash for [removed] ask [removed] or [removed]');
    const g = scrubGraph({
      format: 'fxgraph',
      version: '0.2',
      id: 'x',
      name: 'Anna secret boss',
      tags: ['heavy_slam', 'My Project!'],
      layers: [{ type: 'sprite', texture: 'asset:0b6f8a8e-55a0-4bb7-9d1c-4fd3e2f5a001', note: 'for the boss' }],
      stage: { performer: { character: '0b6f8a8e-55a0-4bb7-9d1c-4fd3e2f5a002', move: 'strike' } },
    }) as Record<string, unknown>;
    expect(g.name).toBeUndefined();
    expect(g.id).toBeUndefined();
    expect(g.tags).toEqual(['heavy_slam']);
    expect(JSON.stringify(g)).not.toMatch(/0b6f8a8e|boss|Anna/);
    expect((g.layers as Record<string, unknown>[])[0]).toEqual({ type: 'sprite', texture: 'asset:private' });
  });
});

describe('contributions (spec 94c)', () => {
  let t: TestApp;
  let off: TestApp;
  let projectId: string;
  const ep = endpoint();

  beforeAll(async () => {
    t = await makeApp({ contribute: { endpoint: 'https://collect.test', fetch: ep.doFetch } });
    off = await makeApp();
    projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Contrib' } })).json.id;
  });
  afterAll(async () => {
    await t.close();
    await off.close();
  });

  async function keptAiChange(app: TestApp, project: string) {
    const graph = await sample();
    const e = await call(app.app, { method: 'POST', url: `/api/projects/${project}/effects`, payload: { name: 'Anna boss slam', graph, description: 'a heavy blue slam, mail anna@example.com' } });
    const id = e.json.effect.id as string;
    const changed = { ...graph, length: 0.9 };
    const v = await call(app.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: changed, note: 'Effect agent: made it' } });
    await app.database.db.insert(agentRuns).values({ id: newId(), ownerId: app.user.id, projectId: project, effectId: id, task: 'make it longer', state: 'done', limitUsd: 1, versionNumber: v.json.number });
    // the user keeps it and changes one more thing: kept, applied and their own fix
    const saved = await call(app.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: { ...changed, length: 1.1 } } });
    expect(saved.status).toBe(201);
    await call(app.app, { method: 'GET', url: `/api/effects/${id}/export` });
    return id;
  }

  it('starts unasked, with an install id, and collects nothing before a yes', async () => {
    const s = await call(t.app, { method: 'GET', url: '/api/me/contribute' });
    expect(s.json).toMatchObject({ consent: 'unasked', cc0: false, endpoint: 'https://collect.test', queue: { items: 0 } });
    expect(s.json.installId).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.json.operator).toMatchObject({ contact: 'privacy@example.org', retentionDays: 365, region: 'EU' });
    await keptAiChange(t, projectId);
    const sent = await call(t.app, { method: 'POST', url: '/api/me/contribute/send' });
    expect(sent.json).toMatchObject({ sent: 0, bundles: 0 });
    expect(ep.uploads()).toBe(0);
    expect(existsSync(join(t.dir, 'contribute', 'outbox.jsonl'))).toBe(false);
  });

  it('needs the CC0 box for a yes; without an endpoint the yes is kept and nothing is collected', async () => {
    const no = await call(t.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: true } });
    expect(no.status).toBe(400);
    expect(no.json.error.code).toBe('cc0_required');
    const none = await call(off.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: true, cc0: true } });
    expect(none.status).toBe(200);
    expect((await call(off.app, { method: 'GET', url: '/api/me/contribute' })).json).toMatchObject({ endpoint: null, consent: 'yes', cc0: true, queue: { items: 0 } });
    const offProject = (await call(off.app, { method: 'POST', url: '/api/projects', payload: { name: 'Off yes' } })).json.id;
    await keptAiChange(off, offProject);
    expect(existsSync(join(off.dir, 'contribute', 'outbox.jsonl'))).toBe(false);
    await call(off.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: false } });
  });

  it('with consent off nothing is sent, ever', async () => {
    await call(t.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: false } });
    await keptAiChange(t, projectId);
    await call(t.app, { method: 'POST', url: '/api/me/contribute/send' });
    expect(ep.uploads()).toBe(0);
    expect((await call(t.app, { method: 'GET', url: '/api/me/contribute/preview' })).json).toMatchObject({ bundles: [], sample: null });
    // an install without an endpoint never even tries
    const offProject = (await call(off.app, { method: 'POST', url: '/api/projects', payload: { name: 'Off' } })).json.id;
    await keptAiChange(off, offProject);
    expect(existsSync(join(off.dir, 'contribute', 'outbox.jsonl'))).toBe(false);
  });

  it('after a yes, queues scrubbed items, previews them and sends them to the upload API', async () => {
    const yes = await call(t.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: true, cc0: true } });
    expect(yes.json).toMatchObject({ consent: 'yes', cc0: true });
    await keptAiChange(t, projectId);
    const s = await call(t.app, { method: 'GET', url: '/api/me/contribute' });
    // kept and exported effects, the AI's change and the user's own fix
    expect(s.json.queue.byKind).toEqual({ effect: 2, change: 2 });
    const preview = await call(t.app, { method: 'GET', url: '/api/me/contribute/preview' });
    expect(preview.json.bundles).toHaveLength(1);
    const text = JSON.stringify(preview.json.sample);
    expect(text).not.toMatch(/Anna|anna@example\.com|Contrib/);
    expect(checkBundle(preview.json.sample).ok).toBe(true);
    const items = preview.json.sample.items as ContribBundle['items'];
    expect(items.find((i) => i.kind === 'change' && i.actor === 'ai')).toMatchObject({ kept: true, request: 'make it longer' });
    expect(items.find((i) => i.kind === 'change' && i.actor === 'user')).toBeTruthy();
    expect(items.find((i) => i.kind === 'effect')).toMatchObject({ prompt: 'a heavy blue slam, mail [removed]', ai: true, look: 'stylized', bar: { measured: 'graph' } });

    const sent = await call(t.app, { method: 'POST', url: '/api/me/contribute/send' });
    expect(sent.json).toMatchObject({ sent: 4, bundles: 1, error: null });
    expect(ep.uploads()).toBe(1);
    expect(ep.stored()[0]!.installId).toBe(s.json.installId);
    expect(sent.json.status).toMatchObject({ queue: { items: 0 }, sent: { bundles: 1, items: 4 } });
  });

  it('deletes everything stored under the install id, turns sharing off and starts a new id', async () => {
    const before = (await call(t.app, { method: 'GET', url: '/api/me/contribute' })).json.installId;
    const del = await call(t.app, { method: 'DELETE', url: '/api/me/contribute/data' });
    expect(del.json).toMatchObject({ deleted: true, installId: before, removed: 1 });
    expect(del.json.newInstallId).not.toBe(before);
    expect(ep.stored()).toHaveLength(0);
    expect(ep.bucket.data.has(`deleted/${before}`)).toBe(true);
    const after = (await call(t.app, { method: 'GET', url: '/api/me/contribute' })).json;
    expect(after).toMatchObject({ consent: 'no', cc0: false, installId: del.json.newInstallId });
  });
});

describe('feedback on layers (spec 97a)', () => {
  let t: TestApp;
  let projectId: string;
  const ep = endpoint();

  beforeAll(async () => {
    t = await makeApp({ contribute: { endpoint: 'https://collect.test', fetch: ep.doFetch } });
    projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Feedback' } })).json.id;
  });
  afterAll(async () => {
    await t.close();
  });

  const sparksNote = (graph: { layers: { type: string }[] }, text = 'the sparks get lost, see /home/anna/ref.png') => {
    const index = graph.layers.findIndex((l) => l.type === 'sparks');
    return { target: { scope: 'layer', index, type: 'sparks', name: 'sparks' }, chips: ['too_small'], text };
  };

  /**
   * The user leaves feedback on the sparks layer; the MCP client answers it with a version; the user then keeps it (a
   * further save) or undoes it (saves the version before again). Returns the effect.
   */
  async function feedbackRound(outcome: 'keep' | 'undo') {
    const graph = await sample();
    const e = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Anna hit', graph, description: 'a blue hit' } });
    const id = e.json.effect.id as string;
    const note = sparksNote(graph);
    const r = await call(t.app, { method: 'POST', url: `/api/effects/${id}/requests`, payload: { baseVersion: 1, feedback: { notes: [note] } } });
    expect(r.status).toBe(201);
    // the text is made from the notes; the notes travel with the request, aimed at the layer
    expect(r.json.text).toContain(`Feedback on layer ${note.target.index + 1} (sparks): too small.`);
    expect(r.json.feedback).toMatchObject({ notes: [{ target: { scope: 'layer', type: 'sparks' }, chips: ['too_small'] }], hints: [] });
    const bigger = { ...graph, layers: graph.layers.map((l: Record<string, unknown>) => (l.type === 'sparks' ? { ...l, size: 0.4 } : l)) };
    const ai = await call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: bigger, note: 'MCP: bigger sparks' } });
    await t.database.db.update(studioRequests).set({ state: 'done', versionNumber: ai.json.number }).where(eq(studioRequests.id, r.json.id));
    const next = outcome === 'keep' ? { ...bigger, length: 1.2 } : graph;
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: next } })).status).toBe(201);
    return id;
  }

  const queued = async () =>
    ((await call(t.app, { method: 'GET', url: '/api/me/contribute/preview' })).json.sample?.items ?? []).filter((i: { kind: string }) => i.kind === 'feedback') as ContribFeedback[];

  it('with consent off, feedback still goes to the AI but nothing is recorded or sent', async () => {
    await feedbackRound('keep');
    const id = await feedbackRound('undo');
    const praise = await call(t.app, { method: 'POST', url: `/api/effects/${id}/feedback`, payload: { version: 1, notes: [{ target: { scope: 'effect' }, chips: ['great'] }] } });
    expect(praise.json).toEqual({ queued: 0 });
    await call(t.app, { method: 'POST', url: '/api/me/contribute/send' });
    expect(ep.uploads()).toBe(0);
    expect(existsSync(join(t.dir, 'contribute', 'outbox.jsonl'))).toBe(false);
  });

  it('with consent, records kept and undone fixes and praise, scrubbed, in the bundle schema', async () => {
    await call(t.app, { method: 'PATCH', url: '/api/me/contribute', payload: { consent: true, cc0: true } });
    await feedbackRound('keep');
    const id = await feedbackRound('undo');
    const praise = await call(t.app, { method: 'POST', url: `/api/effects/${id}/feedback`, payload: { version: 1, notes: [{ target: { scope: 'effect' }, chips: ['great'] }] } });
    expect(praise.json).toEqual({ queued: 1 });
    const items = await queued();
    expect(items).toHaveLength(3);
    const [kept, undone, great] = items;
    expect(kept).toMatchObject({ target: 'layer', layerKind: 'sparks', chips: ['too_small'], kept: true, via: 'mcp', look: 'stylized' });
    expect(kept!.text).toBe('the sparks get lost, see [removed]');
    expect(kept!.afterHash).not.toBe(kept!.beforeHash);
    expect(undone).toMatchObject({ kept: false, layerKind: 'sparks' });
    expect(great).toMatchObject({ target: 'effect', layerKind: null, layerIndex: null, chips: ['great'], after: null, afterHash: null, kept: null });
    expect(JSON.stringify(items)).not.toMatch(/Anna|anna|Feedback/);
    for (const i of items) expect(contribItem.safeParse(i).success).toBe(true);
    // the real upload API takes them
    const sent = await call(t.app, { method: 'POST', url: '/api/me/contribute/send' });
    expect(sent.json).toMatchObject({ error: null });
    expect(ep.stored().flatMap((b) => b.items).filter((i) => i.kind === 'feedback')).toHaveLength(3);
  });

  it('refuses feedback that does not fit: praise with a fix, a layer note without its kind, an empty note', async () => {
    const graph = await sample();
    const e = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'x', graph } });
    const id = e.json.effect.id as string;
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${id}/feedback`, payload: { version: 1, notes: [sparksNote(graph)] } })).status).toBe(400);
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${id}/requests`, payload: { feedback: { notes: [{ target: { scope: 'effect' }, chips: [] }] } } })).status).toBe(400);
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${id}/requests`, payload: { feedback: { notes: [{ target: { scope: 'layer', index: 0 }, chips: ['too_big'] }] } } })).status).toBe(400);
    const bad = { kind: 'feedback', target: 'layer', layerKind: null, layerIndex: null, chips: ['too_big'], text: null, before: scrubGraph(graph), beforeHash: '0'.repeat(32), after: null, afterHash: null, kept: null, via: 'app', look: 'stylized', day: '2026-12-09' };
    expect(contribItem.safeParse(bad).success).toBe(false);
    expect(contribItem.safeParse({ ...bad, target: 'effect', kept: true }).success).toBe(false);
    expect(contribItem.safeParse({ ...bad, target: 'effect' }).success).toBe(true);
  });
});
