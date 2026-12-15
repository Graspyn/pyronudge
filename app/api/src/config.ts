import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { delimiter, join, resolve } from 'node:path';

import { DEFAULT_ENGINE_DIR } from './compose/engine';
import { DEFAULT_PIPELINE_DIR } from './pipeline';
import { hasAnthropicKey } from './anthropic';

/** app/.data, next to the app folders. */
export const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../.data', import.meta.url));

/**
 * Where installs send what their users share (the upload Worker in infra/collect). Built in, so users only flip one
 * switch; empty until the owner deploys the Worker and puts its address here (CONTRIBUTE_ENDPOINT overrides it, and
 * CONTRIBUTE_ENDPOINT=off turns it off). The knowledge pack's signing key is built in the same way:
 * knowledge/trusted-keys.json (npm run knowledge:keygen).
 */
export const DEFAULT_CONTRIBUTE_ENDPOINT = '';

/** Where the nightly aggregator publishes latest.json (a GitHub release of this repository). */
export const DEFAULT_KNOWLEDGE_URL = 'https://github.com/Graspyn/pyronudge/releases/download/knowledge-latest/latest.json';

export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number];

/** AGENT_EFFORT, checked: empty is high (the effort the playbook was tuned with). */
function agentEffort(v: string | undefined): AgentEffort {
  const e = (v ?? '').trim().toLowerCase();
  if (!e) return 'high';
  if ((AGENT_EFFORTS as readonly string[]).includes(e)) return e as AgentEffort;
  throw new Error(`AGENT_EFFORT must be one of ${AGENT_EFFORTS.join(', ')} (got "${v}").`);
}

export type Config = {
  host: string;
  port: number;
  /** Postgres connection string. Empty: PGlite in `dataDir/db`. */
  databaseUrl: string;
  dataDir: string;
  storage:
    | { driver: 'local'; dir: string; urlSecret: string }
    | {
        driver: 's3';
        bucket: string;
        region: string;
        endpoint: string | undefined;
        accessKeyId: string | undefined;
        secretAccessKey: string | undefined;
        forcePathStyle: boolean;
      };
  ffmpegPath: string;
  ffprobePath: string;
  compose: {
    /** The Godot 4.7 program that runs the engine's composer. */
    godotPath: string;
    engineDir: string;
    /** Model that reads the description. Empty: keyword matching only. */
    model: string;
    hasModelKey: boolean;
  };
  generation: {
    falKey: string;
    elevenLabsKey: string;
    geminiKey: string;
    openAiKey: string;
    /** Spending guard per user and UTC day, in USD. */
    limitUsdPerDay: number;
  };
  mcp: {
    /** Bearer token for MCP over HTTP at /mcp. Empty: the route answers 404. */
    httpToken: string;
    /** Where the web app runs; MCP results link to effects there. */
    appUrl: string;
    /**
     * import_image: folders a path may point into over stdio (IMPORT_IMAGE_DIRS, separated like PATH; empty: any
     * picture the server's user can read), and whether URLs are fetched (IMPORT_IMAGE_URLS=off switches them off).
     */
    importDirs: string[];
    importUrls: boolean;
    /**
     * The local link (spec 94a): the API writes DATA_DIR/mcp-link.json (its address and a token of its own), so
     * `npm run mcp` passes through to the running API and the studio sees the client. MCP_LINK=off: not written.
     */
    link: boolean;
  };
  /** The texture and flipbook tools (pipeline/fxpipe), run with this Python. */
  pipeline: { pythonPath: string; pipelineDir: string };
  /** 3D flipbooks (Blender): bakes at once per server (more queue) and seconds before a bake is stopped. */
  bake3d: { concurrency: number; timeoutS: number };
  /** The effect agent (spec 14). */
  agent: {
    model: string;
    /** AGENT_EFFORT: how hard the agent thinks per turn (low, medium, high, xhigh, max; default high). */
    effort: AgentEffort;
    /** Cost ceiling of one run, in USD. */
    limitUsdPerRun: number;
    hasKey: boolean;
    /** AGENT_STANDIN=true: a scripted stand-in model and renderer (e2e checks; no key, no cost). */
    standIn: boolean;
    standInDelayMs: number;
  };
  /** Contributions (spec 94c): the upload API's base URL (DEFAULT_CONTRIBUTE_ENDPOINT unless set); empty: nothing is collected or sent. */
  contribute: { endpoint: string };
  /**
   * The knowledge pack (spec 94c): where latest.json is (https or file), extra trusted public keys (base64 SPKI DER,
   * comma separated) and whether to look on start (the user can turn it off in the settings).
   */
  knowledge: { url: string; publicKeys: string[]; check: boolean };
  /** The judge model (spec 60). */
  judge: {
    /** Who may open /judge. Empty list: the local development user (there are no accounts yet). */
    adminEmails: string[];
    /** auto (CLIP when installed, else measured features), clip, basic, or off (no embeddings job). */
    embedder: 'auto' | 'clip' | 'basic' | 'off';
    /** The CLIP model files (python -m fxjudge fetch). */
    modelDir: string;
    /** A training round after this many new strong signals (or nightly when there are new ones). */
    retrainEvery: number;
    /** Renders made at once by the embeddings job; undefined: 2 on 4 or more cores, else 1. */
    concurrency: number | undefined;
  };
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.DATA_DIR || DEFAULT_DATA_DIR);
  const driver = env.STORAGE_DRIVER || 'local';
  if (driver !== 'local' && driver !== 's3') throw new Error(`STORAGE_DRIVER must be "local" or "s3", not "${driver}"`);
  let storage: Config['storage'];
  if (driver === 's3') {
    if (!env.S3_BUCKET) throw new Error('STORAGE_DRIVER=s3 needs S3_BUCKET');
    storage = {
      driver,
      bucket: env.S3_BUCKET,
      region: env.S3_REGION || 'us-east-1',
      endpoint: env.S3_ENDPOINT || undefined,
      accessKeyId: env.S3_ACCESS_KEY_ID || undefined,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    };
  } else {
    storage = {
      driver,
      dir: join(dataDir, 'storage'),
      // signs local file links; a fresh one per start is fine because links are short-lived
      urlSecret: env.STORAGE_URL_SECRET || randomBytes(32).toString('hex'),
    };
  }
  return {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 3001),
    databaseUrl: env.DATABASE_URL || '',
    dataDir,
    storage,
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: env.FFPROBE_PATH || 'ffprobe',
    compose: {
      godotPath: env.GODOT_PATH || 'godot',
      engineDir: resolve(env.ENGINE_DIR || DEFAULT_ENGINE_DIR),
      model: env.COMPOSE_MODEL ?? 'claude-opus-5-5',
      hasModelKey: hasAnthropicKey(env),
    },
    generation: {
      falKey: env.FAL_KEY || env.FAL_AI_KEY || '',
      elevenLabsKey: env.ELEVENLABS_API_KEY || '',
      geminiKey: env.GEMINI_API_KEY || '',
      openAiKey: env.OPENAI_API_KEY || '',
      limitUsdPerDay: limitFrom(env.GENERATION_LIMIT_USD_PER_DAY),
    },
    mcp: {
      httpToken: env.MCP_HTTP_TOKEN || '',
      appUrl: (env.APP_URL || 'http://127.0.0.1:5173').replace(/\/+$/, ''),
      importDirs: (env.IMPORT_IMAGE_DIRS || '').split(delimiter).map((d) => d.trim()).filter(Boolean).map((d) => resolve(d)),
      importUrls: !/^(off|false|0|no)$/i.test(env.IMPORT_IMAGE_URLS || ''),
      link: !/^(off|false|0|no)$/i.test(env.MCP_LINK || ''),
    },
    pipeline: { pythonPath: env.PYTHON_PATH || 'python3', pipelineDir: resolve(env.PIPELINE_DIR || DEFAULT_PIPELINE_DIR) },
    bake3d: {
      concurrency: positive('BAKE3D_CONCURRENCY', env.BAKE3D_CONCURRENCY, 2),
      timeoutS: positive('BAKE3D_TIMEOUT_S', env.BAKE3D_TIMEOUT_S, 120),
    },
    agent: {
      model: env.AGENT_MODEL || 'claude-opus-5-5',
      effort: agentEffort(env.AGENT_EFFORT),
      limitUsdPerRun: dollars('AGENT_LIMIT_USD_PER_RUN', env.AGENT_LIMIT_USD_PER_RUN, 1.5),
      hasKey: hasAnthropicKey(env),
      standIn: env.AGENT_STANDIN === 'true',
      standInDelayMs: Number(env.AGENT_STANDIN_DELAY_MS || 0) || 0,
    },
    contribute: { endpoint: contributeEndpointFrom(env.CONTRIBUTE_ENDPOINT) },
    knowledge: {
      url: (env.KNOWLEDGE_PACK_URL ?? DEFAULT_KNOWLEDGE_URL).trim(),
      publicKeys: (env.KNOWLEDGE_PUBLIC_KEYS || '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
      check: !/^(off|false|0|no)$/i.test(env.KNOWLEDGE_CHECK || ''),
    },
    judge: {
      adminEmails: (env.JUDGE_ADMIN_EMAILS || '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
      embedder: embedderFrom(env.JUDGE_EMBEDDER),
      modelDir: resolve(env.JUDGE_MODEL_DIR || join(dataDir, 'judge', 'clip')),
      retrainEvery: positive('JUDGE_RETRAIN_EVERY', env.JUDGE_RETRAIN_EVERY, 300),
      concurrency: env.JUDGE_CONCURRENCY ? positive('JUDGE_CONCURRENCY', env.JUDGE_CONCURRENCY, 1) : undefined,
    },
  };
}

function contributeEndpointFrom(v: string | undefined): string {
  const e = (v ?? '').trim();
  if (/^(off|false|0|no|none)$/i.test(e)) return '';
  return e || DEFAULT_CONTRIBUTE_ENDPOINT;
}

function embedderFrom(v: string | undefined): Config['judge']['embedder'] {
  const e = (v || 'auto').trim();
  if (e === 'auto' || e === 'clip' || e === 'basic' || e === 'off') return e;
  throw new Error(`JUDGE_EMBEDDER must be auto, clip, basic or off, not "${e}"`);
}

function limitFrom(v: string | undefined): number {
  return dollars('GENERATION_LIMIT_USD_PER_DAY', v, 5);
}

function dollars(name: string, v: string | undefined, fallback: number): number {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of dollars, not "${v}"`);
  return n;
}

function positive(name: string, v: string | undefined, fallback: number): number {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a number above 0, not "${v}"`);
  return n;
}
