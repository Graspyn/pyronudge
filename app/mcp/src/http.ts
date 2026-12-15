// MCP over Streamable HTTP, mounted in the API at /mcp. Registered when MCP_HTTP_TOKEN is set or the API made a local
// token (spec 94a: `npm run mcp` passes through to it); otherwise the route does not exist and answers 404. Every
// request needs `Authorization: Bearer <token>`; the local token only counts from this computer (loopback).
//
// Sessions (spec 94a): an `initialize` without a session id opens a session (Mcp-Session-Id), kept until the client
// deletes it or stays away for a long time, so the studio can show who is connected, ping it and ask it to sample.
// A request without a session id that is not `initialize` is answered on its own, as before (stateless clients).

import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { EmptyResultSchema, isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { McpHub } from '@fx/api/src/mcp/presence';
import { samplingOf } from '@fx/api/src/mcp/presence';
import type { SamplingRequest, SamplingResult } from '@fx/api/src/mcp/sampling';
import type { CurrentUser, Tools } from '@fx/api/src/tools';
import { createMcpServer, type McpServerOptions } from './server';

export type McpHttpOptions = {
  tools: Tools;
  /** MCP_HTTP_TOKEN (or the token saved in Settings > Keys, asked on every request): from anywhere. */
  token: string | (() => string);
  /** The API's own token for `npm run mcp` on this computer (DATA_DIR/mcp-link.json): loopback only. */
  localToken?: string | undefined;
  appUrl: string;
  /** The API's `currentUser`, so real sign-in replaces one function for both. */
  user: (request: FastifyRequest) => Promise<CurrentUser>;
  path?: string;
  /** The judge model (spec 60) for score_render. */
  judge?: McpServerOptions['judge'];
  /** The renderer for render_frames and the rule score of score_render (spec 70). */
  renderer?: McpServerOptions['renderer'];
  tmpDir?: string;
  /** import_image over HTTP: never paths (the caller is not on this computer); URLs unless switched off. */
  imports?: McpServerOptions['imports'];
  /** DATA_DIR/knowledge (spec 94c), for the lessons at the end of the playbook. */
  knowledgeDir?: string | undefined;
  /** Presence (spec 94a): sessions, tool calls, ping and sampling for the studio. */
  hub?: McpHub | undefined;
  /** A session with no request and no open event stream for this long is closed (default 12 hours). */
  sessionIdleMs?: number;
};

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time comparison: both sides are hashed first, so their lengths match too. */
export function tokenMatches(header: string | undefined, token: string): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? '');
  return timingSafeEqual(digest(m?.[1]?.trim() ?? ''), digest(token)) && Boolean(m);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const isLoopback = (req: FastifyRequest) => LOOPBACK.has(req.socket.remoteAddress ?? '');

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.status(status).send({ error: { code, message } });

/** The client that runs `npm run mcp` says so in this header when it passes stdio through (its own name stays the client's). */
export const BRIDGE_HEADER = 'x-fx-mcp-bridge';

type Session = {
  id: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  userId: string | null;
  lastSeen: number;
  /** Open GET event streams (the server can send the client messages while one is open). */
  streams: number;
  bridge: boolean;
};

export function registerMcpHttp(app: FastifyInstance, opts: McpHttpOptions) {
  if (!opts.token && !opts.localToken) return;
  const tokenNow = typeof opts.token === 'function' ? opts.token : () => opts.token as string;
  const path = opts.path ?? '/mcp';
  const hub = opts.hub;
  const sessions = new Map<string, Session>();
  const idleMs = opts.sessionIdleMs ?? 12 * 3600_000;

  const serverOptions = (user: () => Promise<CurrentUser>, sessionId: () => string | undefined): McpServerOptions => ({
    tools: opts.tools,
    appUrl: opts.appUrl,
    user,
    judge: opts.judge,
    knowledgeDir: opts.knowledgeDir,
    imports: { paths: false, urls: opts.imports?.urls ?? true },
    ...(opts.renderer ? { renderer: opts.renderer, tmpDir: opts.tmpDir } : {}),
    onToolCall: hub
      ? (c) => {
          const sid = sessionId();
          if (sid) hub.call(sid, c);
        }
      : undefined,
  });

  async function close(s: Session) {
    if (!sessions.delete(s.id)) return;
    hub?.disconnect(s.id);
    await s.transport.close().catch(() => undefined);
    await s.server.close().catch(() => undefined);
  }

  // sessions that went quiet are closed (an open event stream keeps one)
  const sweep = setInterval(() => {
    const t = Date.now();
    for (const s of sessions.values()) if (s.streams === 0 && t - s.lastSeen > idleMs) void close(s);
  }, 60_000);
  sweep.unref();
  // before the server waits for its connections: open event streams would keep it from closing
  app.addHook('preClose', async () => {
    clearInterval(sweep);
    await Promise.all([...sessions.values()].map(close));
  });

  /** Opens a session for an `initialize`; the client's name and capabilities go to presence once it is done. */
  async function openSession(req: FastifyRequest, reply: FastifyReply) {
    let sid: string | undefined;
    let caller: CurrentUser | null = null;
    const user = async () => {
      caller ??= await opts.user(req);
      return { ...caller, mcpSession: sid };
    };
    const server = createMcpServer(serverOptions(user, () => sid));
    const bridge = req.headers[BRIDGE_HEADER] === '1';
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        sid = id;
        sessions.set(id, { id, server, transport, userId: null, lastSeen: Date.now(), streams: 0, bridge });
      },
      onsessionclosed: (id) => {
        const s = sessions.get(id);
        if (s) void close(s);
      },
    });
    server.server.oninitialized = () => {
      const s = sid ? sessions.get(sid) : undefined;
      if (!s || !hub) return;
      void opts.user(req).then((u) => {
        s.userId = u.id;
        const info = server.server.getClientVersion();
        const sampling = samplingOf(server.server.getClientCapabilities() as { sampling?: { tools?: unknown } });
        hub.connect({
          id: s.id,
          userId: u.id,
          name: info?.name ?? 'MCP client',
          version: info?.version ?? '',
          transport: s.bridge ? 'bridge' : 'http',
          sampling,
          reachable: s.streams > 0,
          control: {
            ping: async (timeoutMs) => {
              await server.server.request({ method: 'ping' }, EmptyResultSchema, { timeout: timeoutMs });
            },
            ...(sampling !== 'none'
              ? {
                  createMessage: async (params: SamplingRequest, o: { signal?: AbortSignal | undefined; timeoutMs: number }): Promise<SamplingResult> =>
                    (await server.server.createMessage(params as never, {
                      timeout: o.timeoutMs,
                      ...(o.signal ? { signal: o.signal } : {}),
                    })) as SamplingResult,
                }
              : {}),
          },
        });
      });
    };
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  }

  /** A request on its own (no session): a server and transport for this one request, as before sessions. */
  async function stateless(req: FastifyRequest, reply: FastifyReply) {
    const server = createMcpServer(serverOptions(() => opts.user(req), () => undefined));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  }

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: path,
    handler: async (req, reply) => {
      const auth = req.headers.authorization;
      const token = tokenNow();
      // no token at all (none saved yet, no local link): the route is not there
      if (!token && !opts.localToken) return fail(reply, 404, 'not_found', `No route ${req.method} ${path}`);
      const ok = (token && tokenMatches(auth, token)) || (opts.localToken && isLoopback(req) && tokenMatches(auth, opts.localToken));
      if (!ok) {
        reply.header('WWW-Authenticate', 'Bearer');
        return fail(reply, 401, 'unauthorized', 'A valid Bearer token is needed.');
      }
      const sidHeader = req.headers['mcp-session-id'];
      const sid = typeof sidHeader === 'string' ? sidHeader : undefined;

      if (!sid) {
        if (req.method === 'POST' && isInitializeRequest(req.body)) {
          reply.hijack();
          return openSession(req, reply);
        }
        if (req.method !== 'POST') {
          reply.header('Allow', 'POST');
          return fail(reply, 405, 'method_not_allowed', 'Send requests with POST; GET and DELETE need an Mcp-Session-Id from initialize.');
        }
        reply.hijack();
        return stateless(req, reply);
      }

      const s = sessions.get(sid);
      if (!s) {
        // the client starts again with initialize (the MCP rule for an unknown session)
        return reply.status(404).send({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
      }
      s.lastSeen = Date.now();
      hub?.touch(s.id);
      reply.hijack();
      if (req.method === 'GET') {
        // the client's event stream: while it is open the server can ping it and ask it to sample
        s.streams += 1;
        let counted = true;
        const done = () => {
          if (!counted) return;
          counted = false;
          s.streams = Math.max(0, s.streams - 1);
          s.lastSeen = Date.now();
          hub?.setReachable(s.id, s.streams > 0);
        };
        reply.raw.on('close', done);
        hub?.setReachable(s.id, true);
        await s.transport.handleRequest(req.raw, reply.raw);
        // refused (a second stream, a bad Accept header): it never opened
        if (reply.raw.statusCode !== 200) done();
        return;
      }
      await s.transport.handleRequest(req.raw, reply.raw, req.body);
    },
  });
}
