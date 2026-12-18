import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import { registerMcpHttp, tokenMatches } from '@fx/mcp/http';
import { MAX_UPLOAD_BYTES, praiseInput, type ApiErrorBody, type EffectVersion } from '@fx/shared';
import { STUDIO_SEQ_HEADER } from '@fx/shared/constants';
import { currentUser, requireCaller } from './auth';
import { createAgent, DEFAULT_AGENT_MODEL, DEFAULT_LIMIT_USD_PER_RUN, type Agent, type AgentOptions } from './agent';
import { createJudge, type Judge, type JudgeOptions } from './judge';
import { createContributor, type ContributeOptions, type Contributor } from './contribute';
import { createKnowledge, type Knowledge, type KnowledgeOptions } from './knowledge';
import { createGlobalLibrary, type GlobalLibrary, type LibraryOptions } from './library';
import { DEFAULT_ENGINE_DIR } from './compose/engine';
import { exemplarClips } from './exemplar-clips';
import { DEFAULT_EXEMPLARS_DIR, exemplarSummary, stylePackInput, useExemplarInput } from './tools/exemplars';
import { parseInput } from './tools/input';
import { appInfoOptionsFromEnv, createAppInfo, registerAppInfoRoutes, testAnthropicKey, type AppInfoOptions } from './app-info';
import { ApiError, badRequest } from './errors';
import { buildExportPackage, EXPORT_KINDS, type ExportKind } from './export';
import { LocalStorage } from './storage';
import { createTools, type AssetFile, type CurrentUser, type ToolDeps } from './tools';
import { createMcpHub, type McpHub } from './mcp/presence';
import { createImageMemory } from './mcp/images';
import { createRequestRunner } from './mcp/requests';
import type { Keyring } from './secrets';
import { registerKeyRoutes } from './secrets/routes';

export type AppOptions = ToolDeps & {
  devUser: CurrentUser;
  logger?: boolean;
  /**
   * MCP over HTTP at /mcp: only with a token; without one the route does not exist (404). `localToken`: the API's own
   * token for `npm run mcp` on this computer (spec 94a), accepted from loopback only. `apiUrl`: where this API
   * listens, for the setup panel.
   */
  mcp?: { httpToken: string; appUrl: string; importUrls?: boolean; localToken?: string; apiUrl?: string };
  /**
   * More Bearer tokens of callers that act as the AI on the internal routes (the effect agent, package 14). The MCP
   * HTTP token always counts.
   */
  aiTokens?: string[];
  /** The effect agent (spec 14). Absent: no client, POST /effects/:id/generate answers 503. */
  agent?: AgentOptions;
  /** The judge model (spec 60). Absent: no embeddings job; signals are still stored. */
  judge?: Partial<JudgeOptions>;
  /** The global library (shared textures and flipbooks). Its embedder is the judge's unless one is given. */
  library?: Partial<LibraryOptions>;
  /** The result of the setup checks (scripts/setup.mjs). Default: runs `node scripts/setup.mjs --check --json`. */
  setupCheck?: () => Promise<unknown>;
  /**
   * The keys in use and those saved in Settings > Keys (spec 95a). Absent: the keys routes answer 503 and the MCP
   * token is mcp.httpToken alone. With one, its MCP token counts at once when it is saved or removed.
   */
  keyring?: Keyring | undefined;
  /** The picture check of MCP clients (spec 95b): false switches it off; timeoutMs per check (default 60 s). */
  mcpImageProbe?: false | { timeoutMs?: number };
  /** The Test buttons' fetch (tests put a stand-in here). */
  keysFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** The engine folder the export packages read (fx_effect.gd, the runtime, the web player build). Default: the repository's. */
  exportEngineDir?: string;
  /** First run, sample project, version check (spec 94d). Default: from the environment, state next to tmpDir. */
  appInfo?: Partial<AppInfoOptions>;
  /**
   * Contributions (spec 94c): where the queue lives and the upload API. Default: a folder next to tmpDir and no
   * endpoint, so nothing is collected or sent.
   */
  contribute?: Partial<ContributeOptions>;
  /** The knowledge pack (spec 94c): DATA_DIR/knowledge and latest.json. Default: next to tmpDir, no URL (no checks). */
  knowledge?: Partial<KnowledgeOptions>;
};

declare module 'fastify' {
  interface FastifyInstance {
    /** The effect agent's runs (spec 14). */
    agent: Agent;
    /** The judge model's signals, renders and embeddings job (spec 60). */
    judge: Judge;
    /** The global library: what users share, and the sharing job. */
    library: GlobalLibrary;
    /** Contributions (spec 94c): the consent, the queue and the sender. */
    contribute: Contributor;
    /** The knowledge pack (spec 94c): checks, applies and the exemplar review. */
    knowledge: Knowledge;
    /** MCP presence and studio requests (spec 94a). */
    mcpHub: McpHub;
  }
}

type Params = Record<string, string>;
type Req = FastifyRequest<{ Params: Params; Querystring: Record<string, string | undefined>; Body: unknown }>;

const MAX_GRAPH_BYTES = 5 * 1024 * 1024;

/** The query string of the asset search (?query=&kind=&tags=a,b&limit=) as the input of findAssets. */
function findQuery(q: Record<string, string | undefined>): Record<string, unknown> {
  return {
    ...(q.query ? { query: q.query } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.tags ? { tags: q.tags.split(',').map((t) => t.trim()).filter(Boolean) } : {}),
    ...(q.limit ? { limit: Number(q.limit) } : {}),
    ...(q.source ? { source: q.source } : {}),
    ...(q.style ? { style: q.style } : {}),
  };
}

function sendError(reply: FastifyReply, status: number, code: string, message: string, details?: string[], ref?: string) {
  const body: ApiErrorBody = { error: { code, message, ...(details ? { details } : {}), ...(ref ? { ref } : {}) } };
  return reply.status(status).send(body);
}

function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function sendFile(reply: FastifyReply, file: AssetFile, cache: string) {
  if ('redirect' in file) return reply.redirect(file.redirect, 302);
  reply.header('Content-Type', file.mime);
  reply.header('Content-Disposition', contentDisposition(file.fileName));
  reply.header('Cache-Control', cache);
  reply.header('X-Content-Type-Options', 'nosniff');
  if (file.size >= 0) {
    reply.header('Accept-Ranges', 'bytes');
    if (file.range) {
      reply.status(206);
      reply.header('Content-Range', `bytes ${file.range.start}-${file.range.end}/${file.size}`);
      reply.header('Content-Length', file.range.end - file.range.start + 1);
    } else {
      reply.header('Content-Length', file.size);
    }
  }
  return reply.send(file.stream);
}

/** Runs the setup checks of `npm run doctor` and returns their JSON. Only reads; never prints a secret. */
function runSetupCheck(): Promise<unknown> {
  const root = resolve(DEFAULT_ENGINE_DIR, '..');
  return new Promise((done, fail) => {
    execFile(process.execPath, [join(root, 'scripts', 'setup.mjs'), '--check', '--json'], { cwd: root, timeout: 30_000 }, (err, stdout) => {
      // exit code 1 means "not ready" and still prints the report
      try {
        done(JSON.parse(stdout));
      } catch {
        fail(err ?? new Error('setup check printed no JSON'));
      }
    });
  });
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: MAX_GRAPH_BYTES });
  app.decorate('devUser', opts.devUser);
  /** MCP_HTTP_TOKEN, or the token saved in Settings > Keys (asked each time: a new one counts at once). */
  const httpToken = (): string => (opts.keyring ? opts.keyring.get('mcpToken') : '') || opts.mcp?.httpToken || '';
  const httpUrl = () => (httpToken() && opts.mcp?.apiUrl ? `${opts.mcp.apiUrl.replace(/\/+$/, '')}/mcp` : null);
  app.decorate('aiTokens', {
    getter: () => [httpToken(), ...(opts.aiTokens ?? [])].filter((t) => t.length > 0),
  });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10, parts: 12 } });

  // the shared library's reading side uses the judge's embedder unless the options bring one
  // MCP presence (spec 94a): who is connected, for the studio's pill; studio requests go to the same live stream
  const hub = createMcpHub({
    // spec 95b: clients with sampling are asked once whether they paint; the answer is kept per client and version
    images: opts.mcpImageProbe === false ? undefined : { memory: createImageMemory(join(dirname(opts.tmpDir), 'mcp-images.json')), ...(opts.mcpImageProbe ?? {}) },
    setup: {
      appDir: resolve(DEFAULT_ENGINE_DIR, '..'),
      httpUrl: httpUrl(),
      localLink: Boolean(opts.mcp?.localToken),
    },
  });
  app.decorate('mcpHub', hub);
  // the setup panel shows the HTTP endpoint once a token is saved, and hides it when it is removed
  const offKeys = opts.keyring?.onChange((name) => {
    if (name === 'mcpToken') hub.setup.httpUrl = httpUrl();
  });
  app.addHook('onClose', async () => offKeys?.());
  /** The open /api/mcp/stream responses, ended before the server closes (they would keep it open). */
  const streams = new Set<() => void>();
  app.addHook('preClose', async () => {
    for (const end of [...streams]) end();
    hub.close();
  });
  const tools = createTools({
    ...opts,
    libraryOptions: { embedder: opts.judge?.embedder ?? null, ...opts.libraryOptions, ...opts.library },
    onStudioRequest: (userId, r) => hub.publishRequest(userId, r),
    // spec 95b: the connected AI paints when it can; what it makes shows in the studio at once
    pictureMaker: (u) => (u.via === 'mcp' ? hub.pictureMaker(u.id, u.mcpSession) : null),
    clientName: (u) => {
      if (u.via !== 'mcp') return null;
      const c = u.mcpSession ? hub.client(u.mcpSession) : null;
      return c?.name ?? hub.status(u.id).primary?.name ?? null;
    },
    onImageEvent: (userId, e) => hub.publishImage(userId, e),
  });
  // contributions (spec 94c) hear the judge's signals; their own consent decides whether anything is kept
  const contribute = createContributor(opts, { dir: join(opts.tmpDir, '..', 'contribute'), endpoint: '', ...opts.contribute });
  app.decorate('contribute', contribute);
  const judgeListener = opts.judge?.onSignal;
  const judge = createJudge(opts, tools, {
    adminEmails: [],
    embedder: null,
    renderer: null,
    ...opts.judge,
    onSignal: async (u, s) => {
      await judgeListener?.(u, s);
      await contribute.onSignal(u, s);
    },
  });
  app.decorate('judge', judge);
  const knowledge = createKnowledge(opts, {
    dir: opts.knowledgeDir ?? join(opts.tmpDir, '..', 'knowledge'),
    url: '',
    isAdmin: judge.isAdmin,
    ...opts.knowledge,
  });
  app.decorate('knowledge', knowledge);
  const library = createGlobalLibrary(opts, {
    embedder: opts.judge?.embedder ?? null,
    // the judge's quality score of an effect version, when it has a trained model
    qualityScore: opts.judge?.python
      ? async (userId, effectId, version) => {
          const s = await judge.scoreRender({ id: userId, email: '', name: '' }, { effectId, versionId: version });
          return s.available && s.quality ? s.quality.score : null;
        }
      : null,
    ...opts.library,
    isAdmin: judge.isAdmin,
  });
  app.decorate('library', library);
  const agent = createAgent(opts, tools, {
    ...(opts.agent ?? {
      client: null,
      model: DEFAULT_AGENT_MODEL,
      limitUsdPerRun: DEFAULT_LIMIT_USD_PER_RUN,
      renderer: null,
      engineDir: DEFAULT_ENGINE_DIR,
    }),
    // score_render only where the judge can train and score (Python), so the agent's tool list stays as it was elsewhere;
    // tests may give the agent a judge of their own
    judge: opts.agent?.judge ?? (opts.judge?.python ? judge : undefined),
  });
  app.decorate('agent', agent);
  const requests = createRequestRunner({ tools, agent, hub });
  // studio requests whose client went quiet are closed or queued again (spec 94a)
  const requestSweep = setInterval(() => void tools.sweepStudioRequests().catch(() => undefined), 30_000);
  requestSweep.unref();
  app.addHook('onClose', async () => clearInterval(requestSweep));
  /** A stdio MCP server on this computer may report presence with the local or the HTTP token. */
  const mcpCaller = (req: FastifyRequest) => {
    const auth = req.headers.authorization;
    const loop = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    const token = httpToken();
    return Boolean((token && tokenMatches(auth, token)) || (opts.mcp?.localToken && loop && tokenMatches(auth, opts.mcp.localToken)));
  };
  const clips = exemplarClips({
    dir: opts.exemplarsDir ?? DEFAULT_EXEMPLARS_DIR,
    exemplars: () => tools.allExemplars(),
    storage: opts.storage,
    tmpDir: opts.tmpDir,
    renderer: opts.agent?.renderer ?? opts.judge?.renderer,
    ffmpeg: opts.media.ffmpeg,
  });
  // the welcome's key test reads the key in use, also one saved in Settings > Keys (spec 95a)
  const keyring = opts.keyring;
  const keyTest = keyring
    ? {
        testKey: () =>
          testAnthropicKey(
            keyring.source('anthropic') === 'settings' ? { ...process.env, FX_ANTHROPIC_API_KEY: keyring.get('anthropic') ?? '' } : process.env,
          ),
      }
    : {};
  const appInfo = createAppInfo({ ...appInfoOptionsFromEnv(dirname(opts.tmpDir)), ...keyTest, ...opts.appInfo }, tools);
  /** Signals from what the user does must never break what they did: logged after it, errors only logged. */
  const signal = async (req: FastifyRequest, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (err) {
      req.log.warn({ err }, 'judge signal not stored');
    }
  };

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApiError) return sendError(reply, err.status, err.code, err.message, err.details);
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE') return sendError(reply, 413, 'file_too_large', 'The file is too large.');
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      const code = e.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ? 'unsupported_media_type' : 'bad_request';
      return sendError(reply, e.statusCode, code, e.message);
    }
    // the user gets what happened and what to do; the details go to the server's log under a short reference
    const ref = randomBytes(4).toString('hex');
    console.error(`[error ${ref}] ${request.method} ${request.url.split('?')[0]}:`, err);
    return sendError(
      reply,
      500,
      'internal',
      `The server ran into an unexpected problem and did not finish this. Your saved work is safe. Try again; if it happens again, the server log has the details under ${ref}.`,
      undefined,
      ref,
    );
  });
  app.setNotFoundHandler((request, reply) => sendError(reply, 404, 'not_found', `No route ${request.method} ${request.url}`));

  await app.register(
    async (api) => {
      const user = currentUser;
      /** A studio tab's sequence number (STUDIO_SEQ_HEADER), when it sent one. */
      const studioSeq = (req: Req) => {
        const n = Number(req.headers[STUDIO_SEQ_HEADER]);
        return Number.isFinite(n) && n > 0 ? n : undefined;
      };

      api.get('/health', async () => ({ ok: true }));
      // Settings > Keys (spec 95a): this computer only; keys never come back, only whether one is set
      registerKeyRoutes(api, { keyring: opts.keyring, fetch: opts.keysFetch, anthropicBaseUrl: process.env.FX_ANTHROPIC_BASE_URL });
      // what `npm run doctor` prints, as JSON: per check ok/detail, ready, the engine hash the player build is compared with
      api.get('/setup', async () => (opts.setupCheck ?? runSetupCheck)());
      // first run, the sample project, the version check (spec 94d)
      registerAppInfoRoutes(api, appInfo, user);

      // projects
      api.get('/projects', async (req: Req) =>
        ({ items: await tools.listProjects(await user(req), { includeArchived: req.query.archived === 'true' }) }));
      api.post('/projects', async (req: Req, reply) =>
        reply.status(201).send(await tools.createProject(await user(req), req.body)));
      api.get('/projects/:id', async (req: Req) => tools.getProject(await user(req), { id: req.params.id! }));
      api.patch('/projects/:id', async (req: Req) =>
        tools.updateProject(await user(req), { ...(req.body as object), id: req.params.id! }));
      api.delete('/projects/:id', async (req: Req) => tools.archiveProject(await user(req), { id: req.params.id! }));

      // characters and their moves (spec 50)
      api.get('/projects/:id/characters', async (req: Req) =>
        ({ items: await tools.listCharacters(await user(req), { projectId: req.params.id! }) }));
      api.get('/characters/:id', async (req: Req) => tools.getCharacter(await user(req), { id: req.params.id! }));
      api.get('/characters/:id/turntable', async (req: Req, reply) =>
        sendFile(reply, await tools.characterTurntable(await user(req), { id: req.params.id! }), 'private, max-age=300'));
      api.patch('/moves/:id/events', async (req: Req) => tools.setMoveEvents(await user(req), { ...(req.body as object), id: req.params.id! }));
      api.post('/characters/:id/analyse', async (req: Req) => tools.analyseCharacter(await user(req), { id: req.params.id! }));
      api.get('/moves/:id/analysis', async (req: Req) => {
        const n = (v: string | undefined) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
        return tools.getMoveAnalysis(await user(req), {
          id: req.params.id!,
          from: n(req.query.from),
          to: n(req.query.to),
          tracks: req.query.tracks === 'true',
        });
      });

      // assets
      api.get('/projects/:id/assets', async (req: Req) => ({
        items: await tools.listAssets(await user(req), { projectId: req.params.id!, kind: req.query.kind, origin: req.query.origin }),
      }));
      // the AI assets of the project (spec 24): the studio's read-only list; find_assets answers the same. Only the
      // project's own by default: the bundled library (spec 80a) is not "in this project"
      api.get('/projects/:id/ai-assets', async (req: Req) => ({
        items: await tools.findAssets(await user(req), { source: 'project', ...findQuery(req.query), projectId: req.params.id! }),
      }));
      api.post('/projects/:id/assets', async (req: Req, reply) => {
        if (!req.isMultipart()) throw badRequest('Send the file as multipart/form-data in a field named "file".');
        const file = await req.file();
        if (!file) throw badRequest('No file in the request.');
        const result = await tools.uploadAsset(await user(req), {
          projectId: req.params.id!,
          fileName: file.filename,
          stream: file.file,
          kind: req.query.kind,
          truncated: () => file.file.truncated,
        });
        return reply.status(result.created ? 201 : 200).send({ ...result.asset, duplicate: !result.created });
      });
      // generation of references: pictures answer the new asset (201), videos a job to follow (202)
      api.get('/models', async (req: Req) => tools.listModels(await user(req), { kind: req.query.kind }));
      api.get('/generation/budget', async (req: Req) => tools.generationBudget(await user(req)));
      api.post('/projects/:id/assets/generate', async (req: Req, reply) => {
        const made = await tools.generateReference(await user(req), { ...(req.body as object), projectId: req.params.id! });
        return made.job ? reply.status(202).send(made.job) : reply.status(201).send(made.asset);
      });
      api.get('/projects/:id/jobs', async (req: Req) => ({ items: await tools.listJobs(await user(req), { projectId: req.params.id! }) }));
      // a job is a video generation or an effect agent run (spec 14); the ids are UUIDs of either table
      api.get('/jobs/:id', async (req: Req) => {
        const u = await user(req);
        try {
          return await tools.getJob(u, { id: req.params.id! });
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) return agent.getRun(u, { id: req.params.id! });
          throw err;
        }
      });
      api.post('/jobs/:id/cancel', async (req: Req) => agent.cancel(await user(req), { id: req.params.id! }));
      // the steps of an agent run as server-sent events: a snapshot first, then each step, the cost, the working
      // graph when it changes, and the end
      api.get('/jobs/:id/events', async (req: Req, reply) => {
        const u = await user(req);
        await agent.getRun(u, { id: req.params.id! }); // 404 before the stream starts
        reply.hijack();
        const res = reply.raw;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        let closed = false;
        let stop: () => void = () => undefined;
        const end = () => {
          if (closed) return;
          closed = true;
          clearInterval(ping);
          stop();
          res.end();
        };
        const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
        req.raw.on('close', end);
        stop = await agent.subscribe(u, { id: req.params.id! }, (e) => {
          if (closed) return;
          res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
          if (e.type === 'end') setImmediate(end);
        });
        if (closed) stop();
      });

      // MCP in the studio (spec 94a): who is connected, live; test connection; studio requests for the client
      api.get('/mcp/status', async (req: Req) => hub.status((await user(req)).id));
      api.post('/mcp/ping', async (req: Req) => hub.ping((await user(req)).id));
      // ask the connected clients again whether they make pictures (spec 95b)
      api.post('/mcp/images/recheck', async (req: Req) => {
        const u = await user(req);
        hub.recheckImages(u.id);
        return hub.status(u.id);
      });
      // a stdio MCP server that runs on its own (no API link) reports here every 15 seconds
      api.post('/mcp/presence', async (req: Req, reply) => {
        if (!mcpCaller(req)) return sendError(reply, 401, 'unauthorized', 'A valid Bearer token is needed.');
        const b = (req.body ?? {}) as Record<string, unknown>;
        if (typeof b.id !== 'string' || !b.id) throw badRequest('id is missing.');
        hub.heartbeat((await user(req)).id, {
          id: b.id,
          name: typeof b.name === 'string' ? b.name : '',
          version: typeof b.version === 'string' ? b.version : '',
          lastTool: typeof b.lastTool === 'string' ? b.lastTool : null,
          lastCallAt: typeof b.lastCallAt === 'string' && !Number.isNaN(Date.parse(b.lastCallAt)) ? new Date(b.lastCallAt).toISOString() : null,
          effectId: typeof b.effectId === 'string' ? b.effectId : null,
          gone: b.gone === true,
        });
        return { ok: true };
      });
      // the status whenever it changes and every studio request that changes, as server-sent events
      api.get('/mcp/stream', async (req: Req, reply) => {
        const u = await user(req);
        reply.hijack();
        const res = reply.raw;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const send = (type: string, data: unknown) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
        send('status', { type: 'status', status: hub.status(u.id) });
        const stop = hub.subscribe(u.id, (e) => send(e.type, e));
        const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
        const end = () => {
          clearInterval(ping);
          stop();
          streams.delete(end);
          res.end();
        };
        streams.add(end);
        req.raw.on('close', end);
      });
      api.get('/effects/:id/requests', async (req: Req) =>
        ({ items: await tools.listStudioRequests(await user(req), { effectId: req.params.id!, limit: Number(req.query.limit) || undefined }) }));
      api.post('/effects/:id/requests', async (req: Req, reply) =>
        reply.status(201).send(await requests.create(await user(req), { ...(req.body as object), effectId: req.params.id! })));
      api.post('/requests/:id/cancel', async (req: Req) => requests.cancel(await user(req), { id: req.params.id! }));

      // what the AI makes (spec 13): textures, flipbooks, sounds. 403 unless the caller is the AI (callerMay)
      await api.register(
        async (internal) => {
          internal.addHook('onRequest', async (req) => requireCaller(req, 'make_assets'));
          internal.post('/projects/:id/assets/generate', async (req: Req, reply) => {
            const made = await tools.generate(await user(req), { ...(req.body as object), projectId: req.params.id! });
            return made.job ? reply.status(202).send(made.job) : reply.status(201).send(made.asset);
          });
          internal.post('/projects/:id/assets/:assetId/convert', async (req: Req, reply) => {
            const made = await tools.convertAsset(await user(req), {
              ...(req.body as object),
              projectId: req.params.id!,
              assetId: req.params.assetId!,
            });
            return reply.status(made.created ? 201 : 200).send({ ...made.asset, duplicate: !made.created });
          });
          // source paint (default) or render3d (spec 10c); a 3D bake over 5 seconds answers 202 with a job
          internal.post('/projects/:id/flipbooks', async (req: Req, reply) => {
            const made = await tools.makeFlipbook(await user(req), { ...(req.body as object), projectId: req.params.id! });
            return made.job
              ? reply.status(202).send(made.job)
              : reply.status(201).send({ ...made.asset, texture: `asset:${made.asset.id}` });
          });
          // copy an entry of the shared library into the project for an effect (find_assets lists them as global:<id>)
          internal.post('/projects/:id/shared-assets', async (req: Req, reply) =>
            reply.status(201).send(await tools.useSharedAsset(await user(req), { ...(req.body as object), projectId: req.params.id! })));
          internal.get('/projects/:id/assets/find', async (req: Req) => ({
            items: await tools.findAssets(await user(req), { ...findQuery(req.query), projectId: req.params.id! }),
          }));
          // the picture of an AI asset (a flipbook as a contact sheet of 8 frames), for judging it before reuse
          internal.get('/assets/:id/view', async (req: Req, reply) => {
            const seen = await tools.viewAsset(await user(req), { assetId: req.params.id! });
            if (!seen.image) return reply.send({ asset: seen.asset, image: null });
            return reply.header('Cache-Control', 'no-store').type('image/png').send(seen.image);
          });
          internal.get('/flipbook-kinds', async (req: Req) => tools.describeFlipbookKinds(await user(req)));
          // a texture from a prompt or a stored picture, with the description and tags that make it findable (spec 24)
          internal.post('/projects/:id/textures', async (req: Req, reply) =>
            reply.status(201).send(await tools.makeTexture(await user(req), { ...(req.body as object), projectId: req.params.id! })));
          internal.post('/projects/:id/sounds', async (req: Req, reply) =>
            reply.status(201).send(await tools.makeSound(await user(req), { ...(req.body as object), projectId: req.params.id! })));
          // sound in the effect (spec 31): place sounds by hand, or let auto_sound reuse or make and place them
          internal.put('/effects/:id/sounds', async (req: Req, reply) =>
            reply.status(201).send(await tools.setSounds(await user(req), { ...(req.body as object), effectId: req.params.id! })));
          internal.post('/effects/:id/auto-sound', async (req: Req, reply) =>
            reply.status(201).send(await tools.autoSound(await user(req), { ...(req.body as object), effectId: req.params.id! })));
          internal.post('/effects/:id/layer-texture', async (req: Req, reply) =>
            reply.status(201).send(await tools.setLayerTexture(await user(req), { ...(req.body as object), effectId: req.params.id! })));
        },
        { prefix: '/internal' },
      );
      api.get('/assets/:id', async (req: Req) => tools.getAsset(await user(req), { id: req.params.id! }));
      api.delete('/assets/:id', async (req: Req) => {
        const u = await user(req);
        const gone = await tools.deleteAsset(u, { id: req.params.id! });
        await signal(req, () => library.onAssetDeleted(u, gone.id));
        return gone;
      });
      // the global library: keep one AI asset private (and withdraw it if shared)
      api.patch('/assets/:id/private', async (req: Req) =>
        library.setKeepPrivate(await user(req), { ...(req.body as object), assetId: req.params.id! }));
      api.patch('/assets/:id/character', async (req: Req) =>
        tools.setCharacter(await user(req), { id: req.params.id!, body: req.body }),
      );
      api.get('/assets/:id/file', async (req: Req, reply) =>
        sendFile(
          reply,
          await tools.readAssetFile(await user(req), { id: req.params.id!, which: 'file', range: req.headers.range }),
          'private, max-age=3600',
        ));
      // the bundled asset library (spec 80a): the web player adds these to older engine builds that lack them
      api.get('/library/:file', async (req: Req, reply) => {
        const name = (req.params.file ?? '').replace(/\.png$/, '');
        const file = tools.libraryFile(name);
        if (!file) return sendError(reply, 404, 'not_found', 'Library entry not found');
        return reply.header('Content-Type', 'image/png').header('Cache-Control', 'public, max-age=86400').send(file);
      });
      // the starter sound library (engine/sfx): what `lib:<name>` sounds are, and their files for the studio's preview
      api.get('/sound-library', async () => ({ items: tools.starterSounds() }));
      api.get('/sound-library/:file', async (req: Req, reply) => {
        const file = tools.starterSoundFile((req.params.file ?? '').replace(/\.wav$/, ''));
        if (!file) return sendError(reply, 404, 'not_found', 'Starter sound not found');
        return reply.header('Content-Type', 'audio/wav').header('Cache-Control', 'public, max-age=86400').send(file);
      });
      api.get('/assets/:id/thumb', async (req: Req, reply) =>
        sendFile(reply, await tools.readAssetFile(await user(req), { id: req.params.id!, which: 'thumb' }), 'private, max-age=86400'));
      api.get('/assets/:id/preview', async (req: Req, reply) =>
        sendFile(reply, await tools.readAssetFile(await user(req), { id: req.params.id!, which: 'preview' }), 'private, max-age=86400'));

      // signed links of the local storage (S3 links go to S3 directly)
      if (opts.storage instanceof LocalStorage) {
        const local = opts.storage;
        api.get('/storage/*', async (req: Req, reply) => {
          const key = decodeURIComponent(req.params['*'] ?? '');
          if (!local.verify(key, Number(req.query.expires), req.query.sig ?? '')) {
            return sendError(reply, 404, 'not_found', 'File not found or link expired');
          }
          try {
            return reply.header('Cache-Control', 'private, max-age=600').send(await local.get(key));
          } catch {
            return sendError(reply, 404, 'not_found', 'File not found');
          }
        });
      }

      // effects
      api.get('/projects/:id/effects', async (req: Req) =>
        ({ items: await tools.listEffects(await user(req), { projectId: req.params.id! }) }));
      api.post('/projects/:id/effects', async (req: Req, reply) =>
        reply.status(201).send(await tools.createEffect(await user(req), { ...(req.body as object), projectId: req.params.id! })));
      api.post('/projects/:id/effects/import', async (req: Req, reply) => {
        let content: unknown = req.body;
        let fileName: string | undefined;
        if (req.isMultipart()) {
          const file = await req.file({ limits: { fileSize: MAX_GRAPH_BYTES } });
          if (!file) throw badRequest('No file in the request.');
          content = await file.toBuffer().catch(() => {
            throw new ApiError(413, 'file_too_large', 'Effect graph files can be up to 5 MB.');
          });
          fileName = file.filename;
        } else if (req.query.fileName) {
          fileName = req.query.fileName;
        }
        if (content === undefined) throw badRequest('Send the effect graph as a file or as a JSON body.');
        return reply.status(201).send(await tools.importEffect(await user(req), { projectId: req.params.id!, fileName, content }));
      });
      api.get('/compose/catalogue', async (req: Req) => tools.getComposeCatalogue(await user(req)));
      api.post('/projects/:id/effects/compose', async (req: Req, reply) => {
        const made = await tools.composeEffect(await user(req), { ...(req.body as object), projectId: req.params.id! });
        return reply.status(made.effect ? 201 : 200).send(made);
      });
      // the hero exemplars as a gallery: looping clips and stills, a new effect from one, or one as the next version
      api.get('/exemplars', async (req: Req) => {
        const u = await user(req);
        const items = tools.allExemplars().map((e) => {
          const at = `/api/exemplars/${encodeURIComponent(e.name)}`;
          return {
            ...exemplarSummary(e),
            length: e.graph.length ?? null,
            impact: e.graph.impact ?? null,
            card: e.card,
            clip: `${at}/clip`,
            poster: `${at}/poster`,
            clipState: clips.state(e),
          };
        });
        return { items, palettes: tools.listPalettes(u), stylePacks: tools.listStylePacks(u) };
      });
      api.get('/exemplars/:name/clip', async (req: Req, reply) => {
        await user(req);
        const buf = await clips.file(req.params.name!, 'clip');
        return reply.header('Cache-Control', 'private, max-age=3600').type('video/webm').send(buf);
      });
      api.get('/exemplars/:name/poster', async (req: Req, reply) => {
        await user(req);
        const buf = await clips.file(req.params.name!, 'poster');
        return reply.header('Cache-Control', 'private, max-age=3600').type('image/jpeg').send(buf);
      });
      api.post('/projects/:id/effects/from-exemplar', async (req: Req, reply) =>
        reply.status(201).send(await tools.createEffectFromExemplar(await user(req), { ...(req.body as object), projectId: req.params.id! })));
      api.post('/effects/:id/style-pack', async (req: Req, reply) => {
        const body = parseInput(stylePackInput, req.body ?? {});
        return reply.status(201).send(await tools.applyStylePackToEffect(await user(req), { ...body, effectId: req.params.id! }));
      });
      api.post('/effects/:id/exemplar', async (req: Req, reply) => {
        const body = parseInput(useExemplarInput, req.body ?? {});
        return reply.status(201).send(await tools.useExemplar(await user(req), { ...body, effectId: req.params.id! }));
      });
      // remix (plan workstream B): three directions of a change, ranked by the judge where it can score, one saved
      api.post('/effects/:id/remix', async (req: Req, reply) =>
        reply.status(201).send(
          await tools.remixEffect(await user(req), { ...(req.body as object), effectId: req.params.id! }, {
            score: opts.judge?.python ? (u, input) => judge.scoreGraph(u, input) : undefined,
          }),
        ));
      api.get('/effects/:id', async (req: Req) => tools.getEffect(await user(req), { id: req.params.id! }));
      api.patch('/effects/:id', async (req: Req) =>
        tools.updateEffect(await user(req), { ...(req.body as object), id: req.params.id! }));
      api.post('/effects/:id/duplicate', async (req: Req, reply) =>
        reply.status(201).send(await tools.duplicateEffect(await user(req), { id: req.params.id! })));
      api.post('/effects/:id/retarget', async (req: Req, reply) =>
        reply.status(201).send(await tools.retargetEffect(await user(req), { ...(req.body as object), id: req.params.id! })));
      // undo of a delete: the studio and the effects list offer it instead of asking first (spec 94d)
      api.post('/effects/:id/restore', async (req: Req) => tools.restoreEffect(await user(req), { id: req.params.id! }));
      api.delete('/effects/:id', async (req: Req) => {
        const u = await user(req);
        const gone = await tools.deleteEffect(u, { id: req.params.id! });
        await signal(req, () => judge.afterDelete(u, gone.id));
        await signal(req, () => library.noteDeleted(u, gone.id));
        return gone;
      });
      // export for a game (spec 94d): the graph, a Godot package (with the runtime when ?runtime=1) or a web embed
      api.get('/effects/:id/export/:kind', async (req: Req, reply) => {
        const kind = req.params.kind as ExportKind;
        if (!EXPORT_KINDS.includes(kind)) throw badRequest(`Unknown export "${req.params.kind}". One of: ${EXPORT_KINDS.join(', ')}.`);
        const u = await user(req);
        const effect = await tools.getEffect(u, { id: req.params.id! });
        const version = req.query.version && req.query.version !== 'latest' ? Number(req.query.version) : effect.latestVersion;
        const out = await judge.exportEffect(u, { effectId: effect.id, version: String(version) });
        await signal(req, () => library.noteGood(u, effect.id, 'exported'));
        const pkg = await buildExportPackage(
          tools,
          u,
          { kind, name: effect.name, version, graph: out.graph, runtime: req.query.runtime === '1' || req.query.runtime === 'true' },
          { engineDir: opts.exportEngineDir ?? DEFAULT_ENGINE_DIR, tmpDir: opts.tmpDir },
        );
        reply.header('Content-Type', pkg.mime);
        reply.header('Content-Disposition', contentDisposition(pkg.fileName).replace(/^inline/, 'attachment'));
        reply.header('Cache-Control', 'no-store');
        return reply.send(pkg.body);
      });
      // the graph file of a version as a download (spec 60: an export counts as a weak "good" for the judge)
      api.get('/effects/:id/export', async (req: Req, reply) => {
        const u = await user(req);
        const out = await judge.exportEffect(u, { effectId: req.params.id!, version: req.query.version });
        await signal(req, () => library.noteGood(u, req.params.id!, 'exported'));
        reply.header('Content-Disposition', `attachment; filename="${out.fileName}"`);
        return reply.type('application/json').send(JSON.stringify(out.graph, null, 2));
      });
      api.post('/effects/:id/rating', async (req: Req, reply) =>
        reply.status(201).send(await judge.rateEffect(await user(req), { ...(req.body as object), effectId: req.params.id! })));
      api.get('/effects/:id/references', async (req: Req) => tools.getEffectReferences(await user(req), { effectId: req.params.id! }));
      api.put('/effects/:id/references', async (req: Req) =>
        tools.putEffectReferences(await user(req), { ...(req.body as object), effectId: req.params.id! }));
      api.get('/effects/:id/assets', async (req: Req) => tools.listEffectAssets(await user(req), { effectId: req.params.id! }));
      // the user's texture for the open effect (texture kind, look, size, value range), made like make_texture
      api.post('/projects/:id/effects/:effectId/textures', async (req: Req, reply) =>
        reply.status(201).send(
          await tools.makeUserTexture(await user(req), { ...(req.body as object), projectId: req.params.id!, effectId: req.params.effectId! }),
        ));
      api.get('/effects/:id/sound-cues', async (req: Req) => tools.getSoundCues(await user(req), { effectId: req.params.id! }));
      api.get('/effects/:id/sound-mix', async (req: Req, reply) => {
        const q = req.query as { version?: string };
        const wav = await tools.mixSound(await user(req), { effectId: req.params.id!, number: q.version });
        return reply.header('Cache-Control', 'no-store').type('audio/wav').send(wav);
      });
      // the effect agent (spec 14): a run is a job (202), followed at /jobs/:id and /jobs/:id/events
      api.get('/agent', async () => ({ available: agent.available, model: agent.model, limitUsdPerRun: agent.limits.usd }));
      api.post('/effects/:id/generate', async (req: Req, reply) =>
        reply.status(202).send(await agent.start(await user(req), { ...(req.body as object), effectId: req.params.id! })));
      api.get('/effects/:id/runs', async (req: Req) => ({ items: await agent.listRuns(await user(req), { effectId: req.params.id! }) }));
      api.get('/effects/:id/versions', async (req: Req) =>
        ({ items: await tools.listVersions(await user(req), { effectId: req.params.id! }) }));
      // a version the user saves (studio, layer edits, stage) may say whether the AI's last version was kept or undone
      const userVersion = async (req: Req, reply: FastifyReply, save: (u: CurrentUser) => Promise<EffectVersion>) => {
        const u = await user(req);
        const v = await save(u);
        await signal(req, () => judge.afterUserVersion(u, v.effectId, v));
        // feedback the AI's last version answered (spec 97a): kept or undone, queued only with the user's consent
        await signal(req, () => contribute.afterUserVersion(u, v.effectId, v));
        await signal(req, () => library.noteKept(u, v.effectId, v.number));
        return reply.status(201).send(v);
      };
      // praise left in the studio (spec 97a): nothing goes to the AI; recorded only with the user's consent
      api.post('/effects/:id/feedback', async (req: Req, reply) => {
        const u = await user(req);
        const body = parseInput(praiseInput, req.body ?? {});
        await tools.getEffect(u, { id: req.params.id! });
        const queued = await contribute.recordPraise(u, { effectId: req.params.id!, ...body });
        return reply.status(201).send({ queued });
      });
      api.post('/effects/:id/versions', async (req: Req, reply) =>
        userVersion(req, reply, (u) => tools.createVersion(u, { ...(req.body as object), effectId: req.params.id! })));
      api.get('/effects/:id/move-analysis', async (req: Req) => {
        const n = (v: string | undefined) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
        return tools.getEffectMoveAnalysis(await user(req), { effectId: req.params.id!, from: n(req.query.from), to: n(req.query.to) });
      });
      api.get('/effects/:id/stage-options', async (req: Req) => tools.getStageOptions(await user(req), { effectId: req.params.id! }));
      api.patch('/effects/:id/stage', async (req: Req, reply) =>
        userVersion(req, reply, (u) => tools.setStage(u, { ...(req.body as object), effectId: req.params.id! })));
      api.post('/effects/:id/edits', async (req: Req, reply) =>
        userVersion(req, reply, (u) => tools.updateEffectLayers(u, { ...(req.body as object), effectId: req.params.id! })));

      // what each open studio tab shows, for get_open_effect; the answer names the newest version of the open effect
      api.put('/studio/tabs/:tab', async (req: Req) =>
        tools.reportStudioTab(await user(req), { ...(req.body as object), tabId: req.params.tab! }, studioSeq(req)));
      api.delete('/studio/tabs/:tab', async (req: Req) => tools.closeStudioTab(await user(req), { tabId: req.params.tab! }, studioSeq(req)));
      api.get('/studio/open', async (req: Req) => tools.getOpenEffect(await user(req)));

      // the global library: the user's switch and terms, what they shared, withdrawing; the admin's review list
      api.get('/me/library', async (req: Req) => library.settings(await user(req)));
      api.patch('/me/library', async (req: Req) => library.setSettings(await user(req), req.body));
      api.get('/me/library/assets', async (req: Req) => ({ items: await library.listMine(await user(req)) }));
      api.delete('/me/library/assets', async (req: Req) => library.withdrawAll(await user(req)));
      api.delete('/me/library/assets/:id', async (req: Req) => library.withdraw(await user(req), { id: req.params.id! }));
      // what reuse saved: this user's, and everyone's as plain counts
      api.get('/me/library/savings', async (req: Req) => tools.libraryReuse.savingsOf(await user(req)));
      api.get('/library/stats', async (req: Req) => {
        await user(req);
        return tools.libraryReuse.stats();
      });
      api.get('/library/global/:id/thumb', async (req: Req, reply) =>
        reply.header('Cache-Control', 'private, max-age=3600').type('image/webp').send(await library.thumb(await user(req), { id: req.params.id! })));
      api.get('/admin/library', async (req: Req) => ({ items: await library.adminList(await user(req), { status: req.query.status }) }));
      api.patch('/admin/library/:id', async (req: Req) => library.adminReview(await user(req), { ...(req.body as object), id: req.params.id! }));

      // the judge model (spec 60): the user's switch, and the rating page for admins
      // contributions (spec 94c): opt-in, off by default; nothing is collected without an endpoint, a yes and CC0
      api.get('/me/contribute', async (req: Req) => contribute.status(await user(req)));
      api.patch('/me/contribute', async (req: Req) => contribute.setSettings(await user(req), req.body ?? {}));
      api.get('/me/contribute/preview', async (req: Req) => contribute.preview(await user(req)));
      api.post('/me/contribute/send', async (req: Req) => {
        const u = await user(req);
        const r = await contribute.flush(u);
        return { ...r, status: await contribute.status(u) };
      });
      api.delete('/me/contribute/data', async (req: Req) => contribute.deleteMyData(await user(req)));

      // the knowledge pack (spec 94c): status, the switch, "check now", and the exemplar review (admins)
      api.get('/knowledge', async () => knowledge.status());
      api.patch('/knowledge', async (req: Req) => knowledge.setSettings(req.body ?? {}));
      api.post('/knowledge/check', async () => knowledge.check({ force: true }));
      api.get('/knowledge/candidates', async (req: Req) => knowledge.candidates(await user(req)));
      api.post('/knowledge/candidates/:id', async (req: Req) => knowledge.decide(await user(req), { ...(req.body as object), id: req.params.id! }));
      // try a candidate in the studio: a new effect in the project "Exemplar candidates"
      api.post('/knowledge/candidates/:id/open', async (req: Req, reply) => {
        const u = await user(req);
        const { items } = await knowledge.candidates(u);
        const c = items.find((x) => x.id === req.params.id);
        if (!c) throw new ApiError(404, 'not_found', 'Candidate not found.');
        const name = 'Exemplar candidates';
        const project = (await tools.listProjects(u)).find((p) => p.name === name) ?? (await tools.createProject(u, { name }));
        const effect = await tools.createEffect(u, {
          projectId: project.id,
          name: `${c.name} (candidate)`,
          stylePack: typeof c.graph.style_pack === 'string' ? c.graph.style_pack : 'stylized-mobile',
          graph: c.graph,
          description: c.prompt ?? '',
          note: 'Exemplar candidate from the knowledge pack',
        });
        return reply.status(201).send({ projectId: project.id, effectId: effect.effect.id });
      });

      api.get('/me/judge', async (req: Req) => judge.settings(await user(req)));
      api.patch('/me/judge', async (req: Req) => judge.setSettings(await user(req), req.body));
      api.get('/judge/status', async (req: Req) => judge.status(await user(req)));
      api.get('/judge/pair', async (req: Req) => {
        const exclude = req.query.exclude ? req.query.exclude.split(',') : [];
        // ?bar=<look>: two exemplars of one look, to rank them and calibrate the bar (spec 92e)
        return { pair: req.query.bar ? await judge.barPair(await user(req), { look: req.query.bar, exclude }) : await judge.nextPair(await user(req), { exclude }) };
      });
      api.post('/judge/calibrate-bar', async (req: Req) => judge.calibrateBar(await user(req)));
      // active learning in the studio (spec 60): now and then, which of two versions is better
      api.get('/effects/:id/judge-pair', async (req: Req) => ({ pair: await judge.studioPair(await user(req), { effectId: req.params.id! }) }));
      api.post('/judge/picks', async (req: Req, reply) => reply.status(201).send(await judge.pick(await user(req), req.body)));
      api.post('/judge/import-bench', async (req: Req) => judge.importBench(await user(req)));
      api.post('/judge/import-effects', async (req: Req) => judge.importEffects(await user(req)));
      api.post('/judge/train', async (req: Req, reply) => reply.status(201).send(await judge.train(await user(req))));
      api.post('/judge/rollback', async (req: Req) => judge.rollback(await user(req), req.body ?? {}));
      // score_render: the judge's two scores next to the rule scorer's (spec 60)
      api.get('/effects/:id/score', async (req: Req) =>
        judge.scoreRender(await user(req), { effectId: req.params.id!, ...(req.query.version ? { versionId: /^\d+$/.test(req.query.version) ? Number(req.query.version) : req.query.version } : {}) }));
      api.get('/judge/renders/:id/sheet', async (req: Req, reply) =>
        reply.header('Cache-Control', 'private, max-age=86400').type('image/png').send(await judge.sheet(await user(req), { id: req.params.id! })));
      api.get('/judge/renders/:id/clip', async (req: Req, reply) =>
        reply.header('Cache-Control', 'private, max-age=86400').type('video/webm').send(await judge.clip(await user(req), { id: req.params.id! })));
      api.get('/effects/:id/versions/:number', async (req: Req) =>
        tools.getVersion(await user(req), { effectId: req.params.id!, number: req.params.number! }));
    },
    { prefix: '/api' },
  );

  if (opts.mcp?.httpToken || opts.mcp?.localToken || opts.keyring) {
    registerMcpHttp(app, {
      tools, token: httpToken, localToken: opts.mcp?.localToken, hub, appUrl: opts.mcp?.appUrl ?? 'http://127.0.0.1:5173', user: currentUser, judge, knowledgeDir: opts.knowledgeDir,
      imports: { paths: false, urls: opts.mcp?.importUrls ?? true },
      ...(opts.agent?.renderer ? { renderer: opts.agent.renderer, tmpDir: opts.tmpDir } : {}),
    });
  }

  return app;
}
