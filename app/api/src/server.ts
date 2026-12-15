import { join } from 'node:path';
import { buildApp } from './app';
import { libraryOptionsFromEnv } from './library';
import { loadEnvFile, openDeps } from './boot';
import { MigrationError } from './db/migrate';
import { createTools } from './tools';
import { KEY_NAMES } from '@fx/shared';
import { newLinkToken, removeLink, writeLink } from './mcp/link';

loadEnvFile();
const { cfg, deps, devUser, close, generation, agent, judge, keyring } = await openDeps().catch((err: unknown) => {
  // a failed upgrade says which step and where the backup is; the stack trace adds nothing for the user
  if (err instanceof MigrationError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
});
// the local link (spec 94a): `npm run mcp` on this computer finds this API and passes through to it
const localToken = cfg.mcp.link ? newLinkToken() : '';
const loopHost = cfg.host === '0.0.0.0' || cfg.host === '::' || !cfg.host ? '127.0.0.1' : cfg.host;
const apiUrl = `http://${loopHost.includes(':') ? `[${loopHost}]` : loopHost}:${cfg.port}`;
const app = await buildApp({
  ...deps,
  devUser,
  logger: process.env.LOG_REQUESTS === 'true',
  mcp: { httpToken: cfg.mcp.httpToken, appUrl: cfg.mcp.appUrl, importUrls: cfg.mcp.importUrls, localToken, apiUrl },
  agent,
  judge,
  library: libraryOptionsFromEnv(),
  keyring,
  contribute: { dir: join(cfg.dataDir, 'contribute'), endpoint: cfg.contribute.endpoint },
  knowledge: { dir: join(cfg.dataDir, 'knowledge'), url: cfg.knowledge.url, publicKeys: cfg.knowledge.publicKeys, check: cfg.knowledge.check },
});
// a run cannot go on after a restart: say so on the runs that were going (and on studio requests that ran as one)
await app.agent.recover();
await createTools(deps).recoverStudioRequests();

// videos finish on the provider's side: check open jobs every few seconds, so they land in the library unwatched
const jobs = createTools(deps);
const jobTimer = setInterval(() => void jobs.advanceOpenJobs().catch(() => undefined), 4000);
jobTimer.unref();

// the judge (spec 60): renders that a signal named are embedded in the background, one job at a time
await app.judge.recover();
// while renders wait the next batch starts at once; otherwise it looks again every JUDGE_TICK_MS
const judgeTickMs = Number(process.env.JUDGE_TICK_MS) || 10_000;
let judgeTimer: NodeJS.Timeout;
const judgeLoop = () => {
  void app.judge
    .tick()
    .catch((err: unknown) => {
      console.warn('judge embeddings:', err);
      return 0;
    })
    .then((n) => {
      judgeTimer = setTimeout(judgeLoop, n > 0 ? 0 : judgeTickMs);
      judgeTimer.unref();
    });
};
judgeTimer = setTimeout(judgeLoop, 1000);
judgeTimer.unref();

// the global library: assets that passed the quality gate are checked, de-duplicated and shared in the background
const libraryTickMs = Number(process.env.LIBRARY_TICK_MS) || 30_000;
const libraryTimer = setInterval(() => void app.library.tick().catch((err: unknown) => console.warn('library sharing:', err)), libraryTickMs);
libraryTimer.unref();

// contributions (spec 94c): the queue is sent a minute after start and then every CONTRIBUTE_SEND_MINUTES (default 15);
// with no endpoint, no yes or no CC0 box this does nothing
const sendMs = (Number(process.env.CONTRIBUTE_SEND_MINUTES) || 15) * 60_000;
const sendQueue = () => void app.contribute.flush(devUser).catch((err: unknown) => console.warn('contributions:', err));
const sendFirst = setTimeout(sendQueue, 60_000);
sendFirst.unref();
const sendTimer = setInterval(sendQueue, sendMs);
sendTimer.unref();
// the knowledge pack (spec 94c): one look for a newer pack on start, then daily (the user can switch it off)
const packCheck = () =>
  void app.knowledge
    .check()
    .then((s) => {
      if (s.lastResult === 'applied' || s.lastResult === 'bad_signature' || s.lastResult === 'invalid') console.log(`Knowledge pack: ${s.note}`);
    })
    .catch((err: unknown) => console.warn('knowledge pack:', err));
const packFirst = setTimeout(packCheck, 5_000);
packFirst.unref();
const packTimer = setInterval(packCheck, 24 * 3600_000);
packTimer.unref();

if (!deps.media.ffmpeg || !deps.media.ffprobe) {
  console.warn('ffmpeg/ffprobe not found: video uploads work, but without size, duration and poster frame.');
}

const shutdown = async () => {
  clearInterval(jobTimer);
  clearTimeout(judgeTimer);
  clearInterval(libraryTimer);
  clearTimeout(sendFirst);
  clearInterval(sendTimer);
  clearTimeout(packFirst);
  clearInterval(packTimer);
  await removeLink(cfg.dataDir).catch(() => undefined);
  await app.close();
  await close();
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

console.log(
  deps.composer?.planner === 'model'
    ? `Text to effect: descriptions are read by ${cfg.compose.model}.`
    : 'Text to effect: no Claude key (ANTHROPIC_API_KEY or Settings > Keys), descriptions are matched by keywords only.',
);
console.log(
  generation.length
    ? `Generation: ${generation.join(' and ')}, at most $${cfg.generation.limitUsdPerDay} per user and day.`
    : 'Generation: off, no fal, Gemini, OpenAI or ElevenLabs key (FAL_KEY, GEMINI_API_KEY, OPENAI_API_KEY, ELEVENLABS_API_KEY or Settings > Keys).',
);
console.log(
  cfg.agent.standIn
    ? 'Effect agent: stand-in model and renderer (AGENT_STANDIN=true).'
    : agent.client && (typeof agent.client !== 'function' || agent.client())
      ? `Effect agent: ${cfg.agent.model}, at most $${cfg.agent.limitUsdPerRun} per run.`
      : 'Effect agent: off, no Claude key (ANTHROPIC_API_KEY or Settings > Keys). Generate effect builds from the catalogue only.',
);
console.log(
  cfg.contribute.endpoint
    ? `Contributions: endpoint ${cfg.contribute.endpoint}; nothing is sent until the user says yes in the settings.`
    : 'Contributions: off, no CONTRIBUTE_ENDPOINT set (nothing is collected or sent).',
);
console.log(
  keyring.get('mcpToken')
    ? `MCP over HTTP: on at /mcp (Bearer token from ${keyring.source('mcpToken') === 'settings' ? 'Settings > Keys' : 'MCP_HTTP_TOKEN'}).`
    : 'MCP over HTTP: off, no token (MCP_HTTP_TOKEN or Settings > Keys).',
);
const keySources = KEY_NAMES.filter((n) => keyring.source(n) === 'settings');
if (keySources.length) console.log(`Keys from Settings > Keys: ${keySources.join(', ')} (never printed).`);
if (keyring.status(false).unreadable) console.warn('Saved keys cannot be read on this computer (the machine key changed). Enter them again in Settings > Keys.');

await app.listen({ host: cfg.host, port: cfg.port });
if (localToken) {
  await writeLink(cfg.dataDir, { url: apiUrl, token: localToken, pid: process.pid, startedAt: new Date().toISOString() });
  console.log('MCP: `npm run mcp` on this computer passes through to this API, so the studio shows the client.');
}
console.log(
  `API on http://${cfg.host}:${cfg.port}/api, database ${cfg.databaseUrl ? 'Postgres' : `PGlite in ${join(cfg.dataDir, 'db')}`}, storage ${cfg.storage.driver}`,
);
