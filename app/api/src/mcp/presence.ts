// Which MCP clients are connected and what they do (spec 94a), kept in memory by the API process. The HTTP transport
// at /mcp reports its sessions (also those of `npm run mcp` passing stdio through to it); a separate stdio server
// reports by heartbeat. The studio reads GET /api/mcp/status and follows GET /api/mcp/stream.

import { EventEmitter } from 'node:events';
import type { SamplingRequest, SamplingResult } from './sampling';
import { knownImages, pictureOf, pictureRequest, probeImages, type ClientPicture, type ImageMemory, type ImageVerdict } from './images';
import {
  MCP_GONE_MS,
  MCP_HEARTBEAT_GONE_MS,
  MCP_IDLE_MS,
  MCP_STREAM_LOST_MS,
  MCP_WORKING_MS,
  type McpClient,
  type McpImageEvent,
  type McpImages,
  type McpPingResult,
  type McpSampling,
  type McpSetup,
  type McpStatus,
  type McpStreamEvent,
  type StudioRequest,
} from '@fx/shared';

/** What the server can ask of a connected client: a ping, and sampling (when the client offers it). */
export type McpControl = {
  ping(timeoutMs: number): Promise<void>;
  createMessage?: (params: SamplingRequest, opts: { signal?: AbortSignal | undefined; timeoutMs: number }) => Promise<SamplingResult>;
};

type Entry = McpClient & {
  userId: string;
  /** Any request of the client (also the ones that are not tool calls). */
  lastActivity: number;
  /** Whether its event stream was ever open (then a closed one, not reopened, means it quit). */
  hadStream: boolean;
  control: McpControl | null;
  /** The picture check (spec 95b) is running or ran for this connection. */
  probed: boolean;
};

export type ConnectInput = {
  id: string;
  userId: string;
  name: string;
  version: string;
  transport: McpClient['transport'];
  sampling: McpSampling;
  reachable: boolean;
  control?: McpControl | null;
};

/** What a stdio server that runs on its own (not through the API) sends every 15 seconds. */
export type HeartbeatInput = {
  id: string;
  name: string;
  version: string;
  lastTool?: string | null;
  lastCallAt?: string | null;
  effectId?: string | null;
  gone?: boolean;
};

const clean = (s: unknown, n = 120) => (typeof s === 'string' ? s.replace(/\p{Cc}/gu, ' ').trim().slice(0, n) : '');

/** The sampling a client offers, from its capabilities in `initialize`. */
export function samplingOf(caps: { sampling?: { tools?: unknown } | undefined } | undefined): McpSampling {
  if (!caps?.sampling) return 'none';
  return caps.sampling.tools ? 'tools' : 'basic';
}

export type McpHub = ReturnType<typeof createMcpHub>;

/** A client that can paint a picture now, for make_texture and make_flipbook (spec 95b). */
export type PictureMaker = { id: string; name: string; make(prompt: string, o?: { timeoutMs?: number }): Promise<ClientPicture> };

export function createMcpHub(opts: {
  setup: McpSetup;
  now?: () => number;
  tickMs?: number;
  /**
   * The picture check (spec 95b): clients with sampling are asked once for a tiny picture, the answer kept per client
   * name and version. Absent: no client is asked (they show "unknown" unless known by name).
   */
  images?: { memory: ImageMemory; timeoutMs?: number; delayMs?: number } | undefined;
}) {
  const now = opts.now ?? Date.now;
  const clients = new Map<string, Entry>();
  const lastSeen = new Map<string, number>();
  const bus = new EventEmitter();
  bus.setMaxListeners(100);
  const lastSent = new Map<string, string>();

  function present(e: Entry, t: number): boolean {
    if (e.transport === 'stdio') return t - e.lastActivity <= MCP_HEARTBEAT_GONE_MS;
    return e.reachable || t - e.lastActivity <= (e.hadStream ? MCP_STREAM_LOST_MS : MCP_GONE_MS);
  }

  const publicOf = (e: Entry): McpClient => ({
    id: e.id,
    name: e.name,
    version: e.version,
    transport: e.transport,
    sampling: e.sampling,
    connectedAt: e.connectedAt,
    lastCallAt: e.lastCallAt,
    lastTool: e.lastTool,
    effectId: e.effectId,
    reachable: e.reachable,
    images: e.images,
    imagesNote: e.imagesNote,
  });

  function listOf(userId: string, t = now()): Entry[] {
    const out: Entry[] = [];
    for (const e of clients.values()) {
      if (e.userId !== userId) continue;
      if (present(e, t)) out.push(e);
    }
    return out;
  }

  /** The most recently active first (last tool call, else connected). */
  const activity = (e: Entry) => Date.parse(e.lastCallAt ?? e.connectedAt);

  function status(userId: string): McpStatus {
    const t = now();
    const list = listOf(userId, t).sort((a, b) => activity(b) - activity(a));
    const primary = list[0] ?? null;
    const rank: Record<McpSampling, number> = { none: 0, basic: 1, tools: 2 };
    const sampling = list.reduce<McpSampling>((best, e) => (e.reachable && rank[e.sampling] > rank[best] ? e.sampling : best), 'none');
    const images: McpImages = list.some((e) => e.images === 'yes') ? 'yes' : list.length && list.every((e) => e.images === 'no') ? 'no' : 'unknown';
    if (!primary) {
      const seen = lastSeen.get(userId);
      return {
        state: 'not_set_up', primary: null, clients: [], lastSeenAt: seen ? new Date(seen).toISOString() : null, quietMs: null, sampling: 'none',
        images: 'unknown', setup: opts.setup,
      };
    }
    const quietMs = Math.max(0, t - activity(primary));
    const state = primary.lastCallAt && quietMs < MCP_WORKING_MS ? 'working' : quietMs >= MCP_IDLE_MS ? 'idle' : 'connected';
    return { state, primary: publicOf(primary), clients: list.map(publicOf), lastSeenAt: null, quietMs, sampling, images, setup: opts.setup };
  }

  /** The status without what changes every moment, to send it only when it changed. */
  const keyOf = (s: McpStatus) => JSON.stringify({ ...s, quietMs: null });

  function changed(userId: string) {
    const s = status(userId);
    const key = keyOf(s);
    if (lastSent.get(userId) === key) return;
    lastSent.set(userId, key);
    bus.emit(`user:${userId}`, { type: 'status', status: s } satisfies McpStreamEvent);
  }

  function forget(e: Entry) {
    clients.delete(e.id);
    lastSeen.set(e.userId, now());
    changed(e.userId);
  }

  // states move with time alone (working -> connected -> idle, a heartbeat that stops): look every few seconds
  const tick = setInterval(() => {
    const t = now();
    const users = new Set<string>();
    for (const e of clients.values()) {
      users.add(e.userId);
      // a client that is long gone is dropped (its session closes on its own timer)
      if (!present(e, t)) {
        clients.delete(e.id);
        lastSeen.set(e.userId, Math.max(lastSeen.get(e.userId) ?? 0, e.lastActivity));
      }
    }
    for (const u of users) if (bus.listenerCount(`user:${u}`) > 0) changed(u);
  }, opts.tickMs ?? 2000);
  tick.unref();

  /** What is known about a client's pictures before asking it. */
  function firstVerdict(name: string, version: string, sampling: McpSampling): ImageVerdict {
    const known = knownImages(name, sampling);
    if (known) return known;
    const remembered = opts.images?.memory.get(name, version);
    if (remembered) return remembered;
    return opts.images
      ? { images: 'unknown', note: 'The studio asks it once for a tiny test picture when it can reach it.' }
      : { images: 'unknown', note: 'Not checked.' };
  }

  /** Asks a client once for a tiny picture, when that is still open and it can be asked now. */
  function maybeProbe(e: Entry) {
    if (!opts.images || e.probed || e.images !== 'unknown' || e.sampling === 'none' || !e.reachable || !e.control?.createMessage) return;
    if (knownImages(e.name, e.sampling) || opts.images.memory.get(e.name, e.version)) return;
    e.probed = true;
    const ask = e.control.createMessage;
    // a moment after the client's event stream opens: a request sent in the same instant can be lost on the way
    void new Promise((r) => setTimeout(r, opts.images?.delayMs ?? 750)).then(() => probeImages((req, o) => ask(req, o), opts.images?.timeoutMs)).then(async (v) => {
      await opts.images?.memory.set(e.name, e.version, v);
      if (clients.get(e.id) !== e) return;
      e.images = v.images;
      e.imagesNote = v.note;
      changed(e.userId);
    });
  }

  return {
    setup: opts.setup,
    status,

    /** A client finished `initialize` (HTTP session, or `npm run mcp` passing through). */
    connect(c: ConnectInput) {
      const iso = new Date(now()).toISOString();
      const name = clean(c.name) || 'MCP client';
      const version = clean(c.version, 40);
      const first = firstVerdict(name, version, c.sampling);
      const entry: Entry = {
        id: c.id,
        userId: c.userId,
        name,
        version,
        transport: c.transport,
        sampling: c.sampling,
        connectedAt: iso,
        lastCallAt: null,
        lastTool: null,
        effectId: null,
        reachable: c.reachable,
        lastActivity: now(),
        hadStream: c.reachable,
        control: c.control ?? null,
        images: first.images,
        imagesNote: first.note,
        probed: false,
      };
      clients.set(c.id, entry);
      changed(c.userId);
      maybeProbe(entry);
    },

    disconnect(id: string) {
      const e = clients.get(id);
      if (e) forget(e);
    },

    /** Whether the server can send the client messages now (its event stream opened or closed). */
    setReachable(id: string, reachable: boolean) {
      const e = clients.get(id);
      if (!e || e.reachable === reachable) return;
      e.reachable = reachable;
      if (reachable) e.hadStream = true;
      e.lastActivity = now();
      changed(e.userId);
      maybeProbe(e);
    },

    /** Any request of a client. */
    touch(id: string) {
      const e = clients.get(id);
      if (e) e.lastActivity = now();
    },

    /** A tool call of a client, with the effect it names. */
    call(id: string, call: { tool: string; effectId?: string | null | undefined }) {
      const e = clients.get(id);
      if (!e) return;
      const t = now();
      e.lastActivity = t;
      e.lastCallAt = new Date(t).toISOString();
      e.lastTool = clean(call.tool, 80);
      if (call.effectId) e.effectId = clean(call.effectId, 64);
      changed(e.userId);
    },

    client(id: string): (McpClient & { userId: string }) | null {
      const e = clients.get(id);
      return e ? { ...publicOf(e), userId: e.userId } : null;
    },

    /** A stdio server on its own reports (or says it is gone). */
    heartbeat(userId: string, h: HeartbeatInput) {
      const id = `stdio:${clean(h.id, 64)}`;
      if (h.gone) {
        const e = clients.get(id);
        if (e) forget(e);
        return;
      }
      const e = clients.get(id);
      const t = now();
      if (!e) {
        clients.set(id, {
          id,
          userId,
          name: clean(h.name) || 'MCP client',
          version: clean(h.version, 40),
          transport: 'stdio',
          sampling: 'none',
          connectedAt: new Date(t).toISOString(),
          lastCallAt: h.lastCallAt ?? null,
          lastTool: h.lastTool ? clean(h.lastTool, 80) : null,
          effectId: h.effectId ? clean(h.effectId, 64) : null,
          reachable: false,
          lastActivity: t,
          hadStream: false,
          control: null,
          images: 'unknown',
          imagesNote: 'It runs on its own and cannot be asked. If it has an image tool, it can paint a picture (get_texture_brief) and bring it in with import_image.',
          probed: true,
        });
      } else {
        e.lastActivity = t;
        e.name = clean(h.name) || e.name;
        e.version = clean(h.version, 40) || e.version;
        if (h.lastCallAt && h.lastCallAt !== e.lastCallAt) {
          e.lastCallAt = h.lastCallAt;
          e.lastTool = h.lastTool ? clean(h.lastTool, 80) : e.lastTool;
          e.effectId = h.effectId ? clean(h.effectId, 64) : e.effectId;
        }
      }
      changed(userId);
    },

    /** Test connection: a ping to every connected client the server can reach, with the round trip. */
    async ping(userId: string, timeoutMs = 5000): Promise<McpPingResult> {
      const list = listOf(userId);
      if (!list.length) {
        return { ok: false, message: 'No MCP client is connected. Follow the setup steps, then start your client.', clients: [] };
      }
      const results = await Promise.all(
        list.map(async (e) => {
          if (!e.control || !e.reachable) {
            const detail =
              e.transport === 'stdio'
                ? 'Reports by heartbeat; the studio cannot reach it directly. Its tools work.'
                : 'Connected over HTTP without an open event stream, so the studio cannot reach it. Its tools work; hands-free requests do not.';
            return { id: e.id, name: e.name, ok: e.transport === 'stdio', ms: null, detail };
          }
          const t0 = performance.now();
          try {
            let timer: NodeJS.Timeout | undefined;
            await Promise.race([
              e.control.ping(timeoutMs),
              new Promise((_, no) => {
                timer = setTimeout(() => no(new Error('timed out')), timeoutMs);
              }),
            ]).finally(() => clearTimeout(timer));
            const ms = Math.round(performance.now() - t0);
            e.lastActivity = now();
            return { id: e.id, name: e.name, ok: true, ms, detail: `Answered in ${ms} ms.` };
          } catch (err) {
            return { id: e.id, name: e.name, ok: false, ms: null, detail: `No answer within ${Math.round(timeoutMs / 1000)} s (${err instanceof Error ? err.message : 'error'}).` };
          }
        }),
      );
      const good = results.filter((r) => r.ok);
      const message = good.length
        ? `${good.map((r) => r.name).join(', ')} ${good.length === 1 ? 'is' : 'are'} connected${good[0]!.ms !== null ? ` (${good[0]!.ms} ms round trip)` : ''}.`
        : 'A client is connected, but it did not answer. Restart it, or check its MCP log.';
      return { ok: good.length > 0, message, clients: results };
    },

    /** The connected client that can run a request hands-free (sampling with tools), the most recently active first. */
    samplingClient(userId: string): { id: string; name: string; createMessage: NonNullable<McpControl['createMessage']> } | null {
      const list = listOf(userId)
        .filter((e) => e.sampling === 'tools' && e.reachable && e.control?.createMessage)
        .sort((a, b) => activity(b) - activity(a));
      const e = list[0];
      return e ? { id: e.id, name: e.name, createMessage: e.control!.createMessage! } : null;
    },

    /**
     * A client that can paint a picture now (spec 95b): the calling MCP session's own client when it can, else the
     * user's most recently active one that can. Null: none can (or none is connected).
     */
    pictureMaker(userId: string, sessionId?: string): PictureMaker | null {
      const can = (e: Entry | undefined): e is Entry =>
        Boolean(e && e.userId === userId && e.images === 'yes' && e.reachable && e.control?.createMessage && present(e, now()));
      const own = sessionId ? clients.get(sessionId) : undefined;
      const e = can(own) ? own : listOf(userId).filter(can).sort((a, b) => activity(b) - activity(a))[0];
      if (!e) return null;
      const ask = e.control!.createMessage!;
      return {
        id: e.id,
        name: e.name,
        async make(prompt, o = {}) {
          const r = await ask(pictureRequest(prompt), { timeoutMs: o.timeoutMs ?? 180_000 });
          const pic = pictureOf(r);
          if (!pic) throw new Error(`${e.name} answered with text instead of a picture.`);
          return pic;
        },
      };
    },

    /** Asks the user's clients again whether they make pictures (the pill's "Check again"). */
    recheckImages(userId: string) {
      for (const e of listOf(userId)) {
        opts.images?.memory.forget(e.name, e.version);
        const v = firstVerdict(e.name, e.version, e.sampling);
        e.images = v.images;
        e.imagesNote = v.note;
        e.probed = false;
        maybeProbe(e);
      }
      changed(userId);
    },

    /** A picture being made for an effect: to the user's live stream (spec 95b). */
    publishImage(userId: string, image: McpImageEvent) {
      bus.emit(`user:${userId}`, { type: 'image', image } satisfies McpStreamEvent);
    },

    /** A studio request changed: to the user's live stream. */
    publishRequest(userId: string, request: StudioRequest) {
      bus.emit(`user:${userId}`, { type: 'request', request } satisfies McpStreamEvent);
    },

    /** Follows the user's status and requests; returns the function that stops. */
    subscribe(userId: string, listener: (e: McpStreamEvent) => void): () => void {
      const on = (e: McpStreamEvent) => listener(e);
      bus.on(`user:${userId}`, on);
      return () => bus.off(`user:${userId}`, on);
    },

    close() {
      clearInterval(tick);
      bus.removeAllListeners();
    },
  };
}
