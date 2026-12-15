// The contribution queue (spec 94c): with the user's yes (and only then), what they keep, pick and undo is turned into
// small scrubbed items, queued on disk and sent in bundles to the upload API (CONTRIBUTE_ENDPOINT). No endpoint, no
// yes or no CC0 checkbox: nothing is recorded and nothing is sent. The state is a file per install, not a database
// table, so it needs no migration and survives a database reset.
//
// DATA_DIR/contribute/state.json  consent, install id and key, counters
// DATA_DIR/contribute/outbox.jsonl one item per line, waiting to be sent

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  canonicalJson,
  checkBundle,
  contribItem,
  CONTRIB_FORMAT,
  CONTRIB_LICENCE,
  CONTRIB_LIMITS,
  CONTRIB_TEXT,
  CONTRIB_VERSION,
  contributeSettingsInput,
  dayOf,
  scrubGraph,
  scrubPrompt,
  type ContribBar,
  type ContribBundle,
  type ContribFeedback,
  type ContribItem,
  type ContribItemKind,
  type ContribPickSide,
  type ContribTexture,
  type ContributeDeleteResult,
  type ContributePreview,
  type ContributeStatus,
  type FxGraph,
  type FeedbackNote,
  type StudioFeedback,
} from '@fx/shared';
import { lookOf, scoreBar, type BarReport } from '../agent/bar';
import { recentBar } from '../agent/check-bar';
import { exemplarOfKey } from '../judge/bar';
import type { JudgeSignalEvent } from '../judge';
import { agentRuns, effects, effectVersions, globalAssets, studioRequests } from '../db/schema';
import { ApiError } from '../errors';
import { libraryHash } from '../library';
import type { CurrentUser, ToolDeps } from '../tools/context';
import { parseInput } from '../tools/input';

/** The content hash of a scrubbed graph: 32 hex characters (the aggregator dedupes by it). */
export const contentHash = (v: unknown): string => createHash('sha256').update(canonicalJson(v)).digest('hex').slice(0, 32);

const ROOT = resolve(import.meta.dirname, '../../../..');
/** The app's version, sent with every bundle so the aggregator can tell old clients apart. */
export const APP_VERSION: string = (() => {
  try {
    const v = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version?: string }).version;
    return typeof v === 'string' && v ? v : 'dev';
  } catch {
    return 'dev';
  }
})();

export type ContributeOptions = {
  /** DATA_DIR/contribute. */
  dir: string;
  /** The upload API's base URL (CONTRIBUTE_ENDPOINT); empty: nothing is collected or sent. */
  endpoint: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Seconds a request to the endpoint may take. Default 20. */
  timeoutS?: number;
};

type State = {
  format: 'fx-contrib-state';
  consent: 'unasked' | 'yes' | 'no';
  cc0: boolean;
  answeredAt: string | null;
  installId: string;
  /** Proves to the upload API that this install may add to and delete its own data; never shown or sent elsewhere. */
  installKey: string;
  sent: { bundles: number; items: number; lastAt: string | null };
  lastError: string | null;
  /** Global library entries already sent (or decided against), by id. */
  textures: string[];
};

const freshState = (): State => ({
  format: 'fx-contrib-state',
  consent: 'unasked',
  cc0: false,
  answeredAt: null,
  installId: randomUUID(),
  installKey: randomBytes(32).toString('hex'),
  sent: { bundles: 0, items: 0, lastAt: null },
  lastError: null,
  textures: [],
});

/** The rubric in short, as a contribution carries it: the measured report when the critic saw this graph, else the graph's own. */
export function barSummary(graph: unknown): ContribBar | null {
  try {
    const measured = recentBar(graph);
    const r: BarReport = measured ?? scoreBar({ graph: graph as FxGraph });
    return {
      score: r.score,
      measured: measured ? 'full' : 'graph',
      criteria: Object.fromEntries(r.criteria.map((c) => [c.criterion, c.score])),
    };
  } catch {
    return null;
  }
}

/** Bundles of at most CONTRIB_LIMITS.bundleBytes and .items, in queue order. */
export function packBundles(items: ContribItem[], head: Omit<ContribBundle, 'items' | 'id'>): ContribBundle[] {
  const out: ContribBundle[] = [];
  const room = CONTRIB_LIMITS.bundleBytes - 2048;
  let cur: ContribItem[] = [];
  let bytes = 0;
  for (const item of items) {
    const n = JSON.stringify(item).length + 1;
    if (cur.length && (bytes + n > room || cur.length >= CONTRIB_LIMITS.items)) {
      out.push({ ...head, id: randomUUID(), items: cur });
      cur = [];
      bytes = 0;
    }
    if (n > room) continue;
    cur.push(item);
    bytes += n;
  }
  if (cur.length) out.push({ ...head, id: randomUUID(), items: cur });
  return out;
}

export function createContributor(deps: Pick<ToolDeps, 'db' | 'storage'>, opts: ContributeOptions) {
  const { db, storage } = deps;
  const endpoint = opts.endpoint.trim().replace(/\/+$/, '') || null;
  const doFetch = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? Date.now;
  const timeout = (opts.timeoutS ?? 20) * 1000;
  const stateFile = join(opts.dir, 'state.json');
  const outboxFile = join(opts.dir, 'outbox.jsonl');
  let operator: { at: number; value: ContributeStatus['operator']; error: string | null } | null = null;

  // one writer at a time: the queue, the state and the sender share the files
  let chain: Promise<unknown> = Promise.resolve();
  const locked = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work, work);
    chain = run.catch(() => undefined);
    return run;
  };

  async function writeAtomic(file: string, text: string) {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, file);
  }

  async function readState(): Promise<State> {
    if (existsSync(stateFile)) {
      try {
        const s = JSON.parse(await readFile(stateFile, 'utf8')) as Partial<State>;
        if (s.format === 'fx-contrib-state' && typeof s.installId === 'string' && typeof s.installKey === 'string') return { ...freshState(), ...s } as State;
      } catch {
        // a broken file starts over: unasked, so the question comes again
      }
    }
    const s = freshState();
    await writeAtomic(stateFile, JSON.stringify(s, null, 2));
    return s;
  }
  const saveState = (s: State) => writeAtomic(stateFile, JSON.stringify(s, null, 2));

  async function readOutbox(): Promise<ContribItem[]> {
    if (!existsSync(outboxFile)) return [];
    const out: ContribItem[] = [];
    for (const line of (await readFile(outboxFile, 'utf8')).split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = contribItem.safeParse(JSON.parse(line));
        if (r.success) out.push(r.data);
      } catch {
        // a torn line is dropped
      }
    }
    return out;
  }
  const writeOutbox = (items: ContribItem[]) =>
    items.length ? writeAtomic(outboxFile, items.map((i) => JSON.stringify(i)).join('\n') + '\n') : rm(outboxFile, { force: true });

  /** Whether anything may be recorded: an endpoint, the user's yes and the CC0 checkbox. */
  const active = (s: State) => endpoint !== null && s.consent === 'yes' && s.cc0;

  /** Adds items to the queue when collection is on; returns how many were queued (0 when it is off). */
  async function enqueue(items: ContribItem[]): Promise<number> {
    return locked(async () => {
      const s = await readState();
      if (!active(s) || !items.length) return 0;
      const ok = items.filter((i) => contribItem.safeParse(i).success);
      if (!ok.length) return 0;
      let all = [...(await readOutbox()), ...ok];
      // the queue has a ceiling: the oldest go first
      let bytes = all.reduce((a, i) => a + JSON.stringify(i).length + 1, 0);
      while (bytes > CONTRIB_LIMITS.queueBytes && all.length) {
        bytes -= JSON.stringify(all[0]).length + 1;
        all = all.slice(1);
      }
      await writeOutbox(all);
      return ok.length;
    });
  }

  // ------------------------------------------------------------------------------------------ from signals to items

  type RenderRow = JudgeSignalEvent['render'];

  async function versionOf(id: string | null) {
    if (!id) return null;
    const [v] = await db.select().from(effectVersions).where(eq(effectVersions.id, id));
    return v ?? null;
  }
  async function versionByNumber(effectId: string, number: number) {
    const [v] = await db.select().from(effectVersions).where(and(eq(effectVersions.effectId, effectId), eq(effectVersions.number, number)));
    return v ?? null;
  }
  /** What the effect is meant to be: its description, else the request that made this version. */
  async function promptOf(r: RenderRow): Promise<string | null> {
    if (r.effectId) {
      const [e] = await db.select({ description: effects.description }).from(effects).where(eq(effects.id, r.effectId));
      const d = scrubPrompt(e?.description ?? null);
      if (d) return d;
    }
    return requestOf(r);
  }
  async function requestOf(r: RenderRow): Promise<string | null> {
    if (!r.agentRunId) return null;
    const [run] = await db.select({ task: agentRuns.task }).from(agentRuns).where(eq(agentRuns.id, r.agentRunId));
    return scrubPrompt(run?.task ?? null);
  }
  const clean = (graph: unknown) => {
    const g = scrubGraph(graph) as Record<string, unknown>;
    return { graph: g, hash: contentHash(g), look: lookOf(g.style_pack) as string, stylePack: typeof g.style_pack === 'string' ? g.style_pack.slice(0, 40) : '' };
  };
  async function side(r: RenderRow): Promise<ContribPickSide | null> {
    const ex = exemplarOfKey(r.benchKey);
    if (ex) return { exemplar: ex };
    const v = await versionOf(r.effectVersionId);
    if (!v) return null;
    const c = clean(v.graph);
    return { hash: c.hash, graph: c.graph, look: c.look, bar: barSummary(v.graph) };
  }

  async function itemsFor(s: JudgeSignalEvent): Promise<ContribItem[]> {
    const day = dayOf(new Date(now()));
    const r = s.render;
    if (s.kind === 'pick') {
      if (!s.other) return [];
      const [a, b] = await Promise.all([side(r), side(s.other)]);
      if (!a || !b) return [];
      const outcome = s.outcome >= 0.75 ? 1 : s.outcome <= 0.25 ? 0 : 0.5;
      return [{ kind: 'pick', source: s.source === 'judge_page' ? 'judge_page' : 'studio', a, b, outcome, day }];
    }
    const v = await versionOf(r.effectVersionId);
    if (!v) return [];
    const after = clean(v.graph);
    if (s.kind === 'exported' || s.kind === 'kept') {
      const out: ContribItem[] = [
        {
          kind: 'effect',
          via: s.kind,
          hash: after.hash,
          graph: after.graph,
          prompt: await promptOf(r),
          look: after.look,
          stylePack: after.stylePack,
          ai: r.agentRunId !== null,
          bar: barSummary(v.graph),
          day,
        },
      ];
      // kept: the user's save right after the AI's version; when they changed something, that is their fix of it
      if (s.kind === 'kept') {
        const saved = await versionByNumber(v.effectId, v.number + 1);
        if (saved) {
          const fixed = clean(saved.graph);
          if (fixed.hash !== after.hash) {
            out.push({ kind: 'change', actor: 'user', kept: true, request: null, before: after.graph, beforeHash: after.hash, after: fixed.graph, afterHash: fixed.hash, look: fixed.look, day });
          }
        }
      }
      return out;
    }
    if (s.kind === 'applied' || s.kind === 'undone') {
      const beforeRow = s.kind === 'applied' ? (s.other ? await versionOf(s.other.effectVersionId) : null) : v.number > 1 ? await versionByNumber(v.effectId, v.number - 1) : null;
      const before = beforeRow ? clean(beforeRow.graph) : null;
      return [
        {
          kind: 'change',
          actor: 'ai',
          kept: s.kind === 'applied',
          request: await requestOf(r),
          before: before?.graph ?? null,
          beforeHash: before?.hash ?? null,
          after: after.graph,
          afterHash: after.hash,
          look: after.look,
          day,
        },
      ];
    }
    return [];
  }

  // ------------------------------------------------------------------------------------------ feedback (spec 97a)

  /** One item per note: the graph before, the AI's version made for it (null for praise) and the outcome. */
  function feedbackItems(
    notes: FeedbackNote[],
    beforeGraph: unknown,
    afterGraph: unknown | null,
    kept: boolean | null,
    via: ContribFeedback['via'],
  ): ContribFeedback[] {
    const before = clean(beforeGraph);
    const after = afterGraph === null ? null : clean(afterGraph);
    const layers = (before.graph.layers as { type?: unknown }[] | undefined) ?? [];
    const day = dayOf(new Date(now()));
    const out: ContribFeedback[] = [];
    for (const n of notes) {
      // a layer note names a layer of the graph before, by its number and kind; one that does not match is left out
      if (n.target.scope === 'layer' && layers[n.target.index]?.type !== n.target.type) continue;
      out.push({
        kind: 'feedback',
        target: n.target.scope,
        layerKind: n.target.scope === 'layer' ? n.target.type : null,
        layerIndex: n.target.scope === 'layer' ? n.target.index : null,
        chips: [...new Set(n.chips)],
        text: scrubPrompt(n.text),
        before: before.graph,
        beforeHash: before.hash,
        after: after?.graph ?? null,
        afterHash: after?.hash ?? null,
        kept: after ? kept : null,
        via,
        look: (after ?? before).look,
        day,
      });
    }
    return out;
  }

  /** The AI version an effect's version `n` was made by, when it carries feedback: from an agent run or a studio request. */
  async function feedbackCarrier(effectId: string, n: number): Promise<{ feedback: StudioFeedback; base: number; via: ContribFeedback['via'] } | null> {
    const [run] = await db
      .select({ id: agentRuns.id, feedback: agentRuns.feedback })
      .from(agentRuns)
      .where(and(eq(agentRuns.effectId, effectId), eq(agentRuns.versionNumber, n), isNotNull(agentRuns.feedback)))
      .limit(1);
    if (run?.feedback) {
      // a request run hands-free on the MCP client's model (sampling) is the MCP client's change
      const [req] = await db.select({ id: studioRequests.id }).from(studioRequests).where(eq(studioRequests.runId, run.id)).limit(1);
      return { feedback: run.feedback as StudioFeedback, base: n - 1, via: req ? 'mcp' : 'app' };
    }
    const [req] = await db
      .select({ feedback: studioRequests.feedback, base: studioRequests.baseVersion })
      .from(studioRequests)
      .where(and(eq(studioRequests.effectId, effectId), eq(studioRequests.versionNumber, n), eq(studioRequests.state, 'done'), isNotNull(studioRequests.feedback)))
      .limit(1);
    if (req?.feedback) return { feedback: req.feedback as StudioFeedback, base: req.base, via: 'mcp' };
    return null;
  }

  // ------------------------------------------------------------------------------------------ textures

  async function bytesOf(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await storage.get(key)) chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  /** The user's approved global library entries not sent yet, as items with their files. */
  async function textureItems(user: CurrentUser, s: State, withData: boolean): Promise<{ items: ContribTexture[]; ids: string[]; skipped: string[] }> {
    const rows = await db
      .select()
      .from(globalAssets)
      .where(and(eq(globalAssets.ownerHash, libraryHash(user.id)), inArray(globalAssets.status, ['approved'])));
    const items: ContribTexture[] = [];
    const ids: string[] = [];
    const skipped: string[] = [];
    const day = dayOf(new Date(now()));
    for (const row of rows) {
      if (s.textures.includes(row.id) || !row.storageKey) continue;
      const safety = row.safety as { text?: boolean; logo?: boolean; face?: boolean } | null;
      const mime = row.mime as ContribTexture['mime'];
      if (!['image/png', 'image/webp', 'image/jpeg'].includes(mime) || row.bytes > CONTRIB_LIMITS.textureBytes || safety?.text || safety?.logo || safety?.face) {
        skipped.push(row.id);
        continue;
      }
      if (row.kind !== 'texture' && row.kind !== 'flipbook') {
        skipped.push(row.id);
        continue;
      }
      const data = withData ? (await bytesOf(row.storageKey)).toString('base64') : '';
      items.push({
        kind: 'texture',
        assetKind: row.kind,
        sha256: row.sha256,
        mime,
        width: row.width,
        height: row.height,
        bytes: row.bytes || 1,
        data,
        prompt: scrubPrompt(row.prompt),
        description: scrubPrompt(row.description) ?? '',
        tags: (row.tags ?? []).map((t) => t.toLowerCase()).filter((t) => /^[a-z0-9_:-]{1,40}$/.test(t)).slice(0, 20),
        meta: (row.meta as Record<string, unknown> | null) ?? null,
        model: row.model,
        embedModel: row.embedModel,
        embedding: row.embedding && row.embedding.length <= CONTRIB_LIMITS.embeddingDim ? row.embedding : null,
        quality: { via: row.qualityVia, score: row.qualityScore === null ? null : Math.max(0, Math.min(1, row.qualityScore)) },
        safety: { text: false, logo: false, face: false },
        day,
      });
      ids.push(row.id);
    }
    return { items, ids, skipped };
  }

  // ------------------------------------------------------------------------------------------ the endpoint

  async function call(path: string, init: RequestInit & { key?: string } = {}): Promise<Response> {
    if (!endpoint) throw new ApiError(409, 'no_endpoint', 'No upload endpoint is set (CONTRIBUTE_ENDPOINT).');
    const { key, ...rest } = init;
    return doFetch(`${endpoint}${path}`, {
      ...rest,
      headers: { ...(rest.headers as Record<string, string> | undefined), ...(key ? { 'x-install-key': key } : {}), 'user-agent': `pyronudge/${APP_VERSION}` },
      signal: AbortSignal.timeout(timeout),
    });
  }

  async function operatorInfo(): Promise<{ value: ContributeStatus['operator']; error: string | null }> {
    if (!endpoint) return { value: null, error: null };
    if (operator && now() - operator.at < 3600_000) return operator;
    try {
      const res = await call('/v1/info');
      if (!res.ok) throw new Error(`the endpoint answered ${res.status}`);
      const j = (await res.json()) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 300) : null);
      operator = {
        at: now(),
        value: {
          contact: str(j.operator),
          privacyUrl: str(j.privacyUrl),
          retentionDays: typeof j.retentionDays === 'number' ? j.retentionDays : null,
          region: str(j.region),
        },
        error: null,
      };
    } catch (err) {
      operator = { at: now() - 3300_000, value: null, error: `The upload endpoint could not be reached (${err instanceof Error ? err.message : String(err)}).` };
    }
    return operator;
  }

  const head = (s: State): Omit<ContribBundle, 'items' | 'id'> => ({
    format: CONTRIB_FORMAT,
    version: CONTRIB_VERSION,
    installId: s.installId,
    app: { version: APP_VERSION.slice(0, 40) },
    licence: CONTRIB_LICENCE,
    createdAt: new Date(now()).toISOString(),
  });

  const countByKind = (items: ContribItem[]) => {
    const by: Partial<Record<ContribItemKind, number>> = {};
    for (const i of items) by[i.kind] = (by[i.kind] ?? 0) + 1;
    return by;
  };

  return {
    endpoint,

    /** GET /api/me/contribute. */
    async status(user: CurrentUser): Promise<ContributeStatus> {
      const s = await locked(readState);
      const queued = active(s) ? await readOutbox() : [];
      const textures = active(s) ? (await textureItems(user, s, false)).items : [];
      const all = [...queued, ...textures];
      const info = await operatorInfo();
      return {
        consent: s.consent,
        cc0: s.cc0,
        answeredAt: s.answeredAt,
        endpoint,
        operator: info.value,
        operatorError: info.error,
        installId: s.installId,
        queue: {
          items: all.length,
          bytes: queued.reduce((a, i) => a + JSON.stringify(i).length + 1, 0) + textures.reduce((a, t) => a + Math.ceil((t.bytes * 4) / 3), 0),
          byKind: countByKind(all),
        },
        sent: s.sent,
        lastError: s.lastError,
        text: CONTRIB_TEXT,
      };
    },

    /** PATCH /api/me/contribute: the answer to the question, the switch and the CC0 checkbox. No drops the queue. */
    async setSettings(user: CurrentUser, input: unknown): Promise<ContributeStatus> {
      const p = parseInput(contributeSettingsInput, input);
      await locked(async () => {
        const s = await readState();
        const cc0 = p.cc0 ?? s.cc0;
        if (p.consent === true && !cc0) {
          throw new ApiError(400, 'cc0_required', 'Tick the CC0 box first: what you send is dedicated to the public domain.');
        }
        // a yes without an endpoint is kept: nothing is collected or sent until one is set
        const next: State = {
          ...s,
          cc0,
          ...(p.consent !== undefined ? { consent: p.consent ? 'yes' : 'no', answeredAt: new Date(now()).toISOString() } : {}),
        };
        // without a yes and the CC0 box nothing may wait to be sent
        if (next.consent !== 'yes' || !next.cc0) {
          next.consent = next.consent === 'yes' ? 'no' : next.consent;
          await writeOutbox([]);
        }
        await saveState(next);
      });
      return this.status(user);
    },

    /** The judge's listener: turns a signal into queued items (nothing when collection is off). */
    async onSignal(_user: CurrentUser, s: JudgeSignalEvent): Promise<number> {
      const st = await locked(readState);
      if (!active(st)) return 0;
      if (!['pick', 'exported', 'kept', 'applied', 'undone'].includes(s.kind)) return 0;
      return enqueue(await itemsFor(s));
    },

    /** Queues ready-made items (tests, and other code paths that learn something). */
    record: enqueue,

    /**
     * After the user saved a version (spec 97a): when the version before it was the AI's answer to feedback, each note
     * of that feedback is settled: undone when the save went back to the graph before, kept otherwise. Nothing is
     * recorded when collection is off. Returns how many items were queued.
     */
    async afterUserVersion(_user: CurrentUser, effectId: string, saved: { number: number; graph: unknown }): Promise<number> {
      const st = await locked(readState);
      if (!active(st) || saved.number < 2) return 0;
      const carrier = await feedbackCarrier(effectId, saved.number - 1);
      if (!carrier || carrier.base < 1) return 0;
      const [before, ai] = await Promise.all([versionByNumber(effectId, carrier.base), versionByNumber(effectId, saved.number - 1)]);
      if (!before || !ai) return 0;
      const kept = clean(saved.graph).hash !== clean(before.graph).hash;
      return enqueue(feedbackItems(carrier.feedback.notes, before.graph, ai.graph, kept, carrier.via));
    },

    /**
     * Praise left in the studio (every chip "great", spec 97a): there is nothing for the AI to change, so it is recorded
     * at once against the version the user sees. Returns how many items were queued (0 when collection is off).
     */
    async recordPraise(_user: CurrentUser, input: { effectId: string; version: number; notes: FeedbackNote[]; via: ContribFeedback['via'] }): Promise<number> {
      const st = await locked(readState);
      if (!active(st)) return 0;
      const v = await versionByNumber(input.effectId, input.version);
      if (!v) return 0;
      return enqueue(feedbackItems(input.notes, v.graph, null, null, input.via));
    },

    /** GET /api/me/contribute/preview: what the next upload would send, files shortened. */
    async preview(user: CurrentUser): Promise<ContributePreview> {
      const s = await locked(readState);
      if (!active(s)) return { endpoint, bundles: [], sample: null };
      const textures = (await textureItems(user, s, false)).items.map((t) => ({ ...t, data: `<${t.bytes} bytes of ${t.mime}, base64>` }));
      const bundles = packBundles([...(await readOutbox()), ...textures], head(s));
      return {
        endpoint,
        bundles: bundles.map((b) => ({ items: b.items.length, bytes: JSON.stringify(b).length })),
        sample: bundles[0] ? { ...bundles[0], installId: s.installId } : null,
      };
    },

    /**
     * Sends the queue (the timer and POST /api/me/contribute/send). Stops at the first bundle the endpoint does not
     * take for a passing reason (network, rate limit); drops one it refuses as malformed, so the queue cannot jam.
     */
    async flush(user: CurrentUser): Promise<{ sent: number; bundles: number; error: string | null }> {
      return locked(async () => {
        const s = await readState();
        if (!active(s)) {
          await writeOutbox([]);
          return { sent: 0, bundles: 0, error: null };
        }
        const queued = await readOutbox();
        const tex = await textureItems(user, s, true);
        if (tex.skipped.length) s.textures = [...s.textures, ...tex.skipped];
        const bundles = packBundles([...queued, ...tex.items], head(s));
        let sent = 0;
        let nBundles = 0;
        let error: string | null = null;
        const done = new Set<ContribItem>();
        for (const b of bundles) {
          const check = checkBundle(b);
          if (!check.ok) {
            for (const i of b.items) done.add(i);
            error = `A bundle did not fit the format and was dropped: ${check.issues[0]}`;
            continue;
          }
          let res: Response;
          try {
            res = await call('/v1/bundles', { method: 'POST', key: s.installKey, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
          } catch (err) {
            error = `Could not reach the upload endpoint (${err instanceof Error ? err.message : String(err)}); it is tried again later.`;
            break;
          }
          if (res.status === 201 || res.status === 200) {
            for (const i of b.items) done.add(i);
            sent += b.items.length;
            nBundles += 1;
            continue;
          }
          const why = await res.text().catch(() => '');
          if (res.status === 400 || res.status === 413 || res.status === 422) {
            for (const i of b.items) done.add(i);
            error = `The endpoint refused a bundle (${res.status}${why ? `: ${why.slice(0, 200)}` : ''}); it was dropped.`;
            continue;
          }
          error = `The endpoint answered ${res.status}${why ? ` (${why.slice(0, 200)})` : ''}; it is tried again later.`;
          break;
        }
        // textures are remembered by id once handled, the rest leaves the queue
        const sentTex = tex.items.filter((t) => done.has(t)).map((t) => tex.ids[tex.items.indexOf(t)]!);
        await writeOutbox(queued.filter((i) => !done.has(i)));
        await saveState({
          ...s,
          textures: [...new Set([...s.textures, ...sentTex])],
          sent: { bundles: s.sent.bundles + nBundles, items: s.sent.items + sent, lastAt: nBundles ? new Date(now()).toISOString() : s.sent.lastAt },
          lastError: error,
        });
        return { sent, bundles: nBundles, error };
      });
    },

    /**
     * DELETE /api/me/contribute/data: asks the endpoint to delete everything stored under this install id, empties the
     * queue, turns collection off and starts a new install id (so new data, if the user says yes again, is not linked).
     */
    async deleteMyData(_user: CurrentUser): Promise<ContributeDeleteResult> {
      return locked(async () => {
        const s = await readState();
        let removed: number | null = null;
        let deleted = false;
        let note: string;
        if (!endpoint) {
          note = 'Data collection is not enabled yet, so nothing was ever sent from here.';
          deleted = true;
        } else {
          try {
            const res = await call(`/v1/installs/${s.installId}`, { method: 'DELETE', key: s.installKey });
            if (res.ok || res.status === 404) {
              const j = (await res.json().catch(() => ({}))) as { removed?: number };
              removed = typeof j.removed === 'number' ? j.removed : 0;
              deleted = true;
              note = res.status === 404 ? 'The endpoint holds nothing under this install id.' : `The endpoint deleted ${removed} upload${removed === 1 ? '' : 's'}.`;
            } else {
              note = `The endpoint answered ${res.status}; nothing was deleted there. Try again, or ask its operator with your install id.`;
            }
          } catch (err) {
            note = `The endpoint could not be reached (${err instanceof Error ? err.message : String(err)}); nothing was deleted there. Try again, or ask its operator with your install id.`;
          }
        }
        if (!deleted) {
          await saveState({ ...s, lastError: note });
          return { deleted, installId: s.installId, newInstallId: s.installId, removed, note };
        }
        await writeOutbox([]);
        const fresh = freshState();
        await saveState({ ...fresh, consent: 'no', cc0: false, answeredAt: new Date(now()).toISOString(), textures: s.textures });
        return { deleted, installId: s.installId, newInstallId: fresh.installId, removed, note: `${note} Sharing is now off.` };
      });
    },
  };
}

export type Contributor = ReturnType<typeof createContributor>;
