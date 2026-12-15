import type Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentOptions } from './agent';
import type { JudgeOptions } from './judge';
import { createPythonEmbedder } from './judge/embed';
import { createJudgePython } from './judge/python';
import { libraryOptionsFromEnv } from './library';
import { createGodotRenderer, createStandInRenderer } from './agent/render';
import { createGodotPerfMeter, createStandInPerfMeter } from './agent/perf';
import { createGodotSpaceMeter, createStandInSpaceMeter } from './agent/space';
import { createGodotForge, createStandInForge } from './forge';
import { createStandInClient, demoScript } from './agent/standin';
import { createMotionAnalyser } from './characters/analyse';
import { createFbxConverter } from './characters/fbx';
import { createTurntableRenderer } from './characters/turntable';
import { createComposer } from './compose';
import { loadConfig, type Config } from './config';
import { openDatabase } from './db';
import type { ModelKind } from '@fx/shared';
import {
  createCatalogue,
  createElevenLabsProvider,
  createFalProvider,
  createGeminiProvider,
  createOpenAiProvider,
  type Catalogue,
  type Provider,
} from './models';
import { createStandInProvider, createStandInSoundProvider } from './models/standin';
import { findMediaTools } from './media';
import { createPythonPipeline } from './pipeline';
import { createSoundEngine } from './sound/engine';
import { createStorage } from './storage';
import { ensureDevUser, type CurrentUser, type ToolDeps } from './tools';
import { liveAnthropic } from './anthropic';
import { ApiError } from './errors';
import { createKeyring, type Keyring } from './secrets';

/** Reads `.env` at the repository root, if there is one; variables already set win. */
export function loadEnvFile() {
  const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

/**
 * Everything the tool functions need, from the configuration: database, storage, media tools, composer and the
 * generation models. The API server and the MCP stdio server both start from here, so they see the same data.
 */
export async function openDeps(cfg: Config = loadConfig()): Promise<{
  cfg: Config;
  deps: ToolDeps;
  devUser: CurrentUser;
  close: () => Promise<void>;
  /** Names of the generation providers in use. */
  generation: string[];
  /** The effect agent's model client and renderer. */
  agent: AgentOptions;
  /** The judge model's embedder and renderer (spec 60). */
  judge: JudgeOptions;
  /** The keys in use: .env and the environment first, then those saved in Settings > Keys (spec 95a). */
  keyring: Keyring;
}> {
  await mkdir(cfg.dataDir, { recursive: true });
  const keyring = createKeyring({ dataDir: cfg.dataDir });
  const claude = liveAnthropic(keyring);
  // a backup goes here before an upgrade changes an existing database (db/migrate.ts); Postgres needs pg_dump for one
  const { db, close } = await openDatabase({
    databaseUrl: cfg.databaseUrl,
    pgliteDir: join(cfg.dataDir, 'db'),
    backupDir: process.env.BACKUP_DIR || join(cfg.dataDir, 'backups'),
    // the MCP server speaks JSON on stdout: its lines go to stderr
    log: (line) => console.error(line),
  });
  const devUser = await ensureDevUser(db);
  const generation = createGeneration(cfg, process.env, keyring);
  const deps: ToolDeps = {
    db,
    storage: createStorage(cfg.storage),
    tmpDir: join(cfg.dataDir, 'tmp'),
    barFile: judgeBarFile(cfg),
    lookCheckDir: join(cfg.dataDir, 'look-checks'),
    usageLog: join(cfg.dataDir, 'usage', 'agent-runs.jsonl'),
    // the applied knowledge pack (spec 94c): exemplars, recipe statistics and lessons
    knowledgeDir: join(cfg.dataDir, 'knowledge'),
    media: await findMediaTools(cfg.ffmpegPath, cfg.ffprobePath),
    composer: createComposer({ ...cfg.compose, client: claude }),
    motion: createMotionAnalyser({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir }),
    turntable: createTurntableRenderer({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir }),
    fbx: createFbxConverter({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir }),
    catalogue: generation.catalogue,
    generationLimitUsd: cfg.generation.limitUsdPerDay,
    pipeline: createPythonPipeline(cfg.pipeline),
    bake3d: cfg.bake3d,
    // SOUND_PYTHON_PATH: a Python with numpy for engine/tools/mix_one.py, when PYTHON_PATH is not one (the e2e stand-in)
    sound: createSoundEngine({
      godotPath: cfg.compose.godotPath,
      engineDir: cfg.compose.engineDir,
      pythonPath: process.env.SOUND_PYTHON_PATH || cfg.pipeline.pythonPath,
    }),
    // spec 92d: shader code checks, procedural meshes and the perf meter (the e2e stand-in has no engine)
    forge: cfg.agent.standIn
      ? createStandInForge()
      : createGodotForge({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir, workDir: join(cfg.dataDir, 'tmp', 'forge') }),
    perf: cfg.agent.standIn
      ? createStandInPerfMeter()
      : createGodotPerfMeter({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir, workDir: join(cfg.dataDir, 'tmp', 'perf') }),
    space: cfg.agent.standIn
      ? createStandInSpaceMeter()
      : createGodotSpaceMeter({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir, workDir: join(cfg.dataDir, 'tmp', 'space') }),
  };
  const agent = agentOptions(cfg, claude);
  const judge = judgeOptions(cfg, agent);
  // the shared library's reading side (MCP over stdio, the bench) uses the judge's embedder
  deps.libraryOptions = { embedder: judge.embedder, ...libraryOptionsFromEnv() };
  return { cfg, deps, devUser, close, generation: generation.labels, agent, judge, keyring };
}

/**
 * The judge (spec 60): `python -m fxjudge embed` (CLIP when installed, measured features otherwise) and the agent's
 * renderer for the five frames. JUDGE_EMBEDDER=off: no embeddings job. JUDGE_PYTHON_PATH: a Python with numpy for
 * fxjudge when PYTHON_PATH is not one (the e2e stand-in).
 */
/** Where the current judge model is kept as a file for the bench. */
export const judgeModelFile = (cfg: Config) => join(cfg.dataDir, 'judge', 'current.json');
/** Where the bar's calibration from the owner's picks is kept (spec 92e). */
export const judgeBarFile = (cfg: Config) => join(cfg.dataDir, 'judge', 'bar.json');

export function judgeOptions(cfg: Config, agent: AgentOptions): JudgeOptions {
  const { embedder, modelDir, adminEmails } = cfg.judge;
  const pythonPath = process.env.JUDGE_PYTHON_PATH || cfg.pipeline.pythonPath;
  return {
    adminEmails,
    renderer: agent.renderer,
    python: createJudgePython({ pythonPath, pipelineDir: cfg.pipeline.pipelineDir, tmpDir: join(cfg.dataDir, 'tmp') }),
    modelFile: judgeModelFile(cfg),
    barFile: judgeBarFile(cfg),
    retrainEvery: cfg.judge.retrainEvery,
    concurrency: cfg.judge.concurrency,
    embedder:
      embedder === 'off'
        ? null
        : createPythonEmbedder({ pythonPath, pipelineDir: cfg.pipeline.pipelineDir, backend: embedder, modelDir }),
  };
}

/**
 * The effect agent: the Claude API client when a key is set (none: the generate route answers 503), the headless
 * Godot renderer. AGENT_STANDIN=true: a scripted stand-in model and a stand-in renderer instead, for the e2e checks.
 */
export function agentOptions(cfg: Config, claude?: () => Anthropic | null): AgentOptions {
  const common = { model: cfg.agent.model, effort: cfg.agent.effort, limitUsdPerRun: cfg.agent.limitUsdPerRun, engineDir: cfg.compose.engineDir };
  if (cfg.agent.standIn) {
    return { ...common, client: createStandInClient(demoScript, { delayMs: cfg.agent.standInDelayMs }).client, renderer: createStandInRenderer() };
  }
  return {
    ...common,
    // credentials from the environment (FX_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY), else Settings > Keys
    client: claude ?? liveAnthropic(createKeyring({ dataDir: cfg.dataDir })),
    renderer: createGodotRenderer({
      godotPath: cfg.compose.godotPath,
      engineDir: cfg.compose.engineDir,
      pythonPath: cfg.pipeline.pythonPath,
      workDir: join(cfg.dataDir, 'tmp', 'agent'),
    }),
  };
}

/**
 * The generation providers whose key is set, behind one model catalogue. GENERATION_STANDIN=true: a local stand-in
 * instead, for the end-to-end checks (no keys, no network, no cost). With a keyring the catalogue follows the keys:
 * a fal, Gemini, OpenAI or ElevenLabs key saved in Settings > Keys counts at once, a removed one stops counting (spec 95a).
 * Each key goes only to its own provider.
 */
export function createGeneration(
  cfg: Config,
  env: NodeJS.ProcessEnv = process.env,
  keyring?: Keyring,
): { catalogue: Catalogue | undefined; labels: string[] } {
  if (env.GENERATION_STANDIN === 'true') {
    const providers = [createStandInProvider(), createStandInSoundProvider()];
    return { catalogue: createCatalogue(providers), labels: providers.map((p) => p.label) };
  }
  type Keys = { fal: string; elevenLabs: string; gemini: string; openAi: string };
  const build = (keys: Keys) => {
    const providers: Provider[] = [];
    const missing: { warning: string; kinds: ModelKind[] }[] = [];
    const pictureKey = Boolean(keys.fal || keys.gemini || keys.openAi);
    if (keys.fal) providers.push(createFalProvider({ apiKey: keys.fal, priceFile: join(cfg.dataDir, 'cache', 'fal-prices.json') }));
    // without fal, pictures still work with a Gemini or OpenAI key: then the warning is about videos only
    else missing.push({ warning: 'fal.ai is not set up (no FAL_KEY, and none in Settings > Keys)', kinds: pictureKey ? ['video'] : ['image', 'video'] });
    if (keys.gemini) providers.push(createGeminiProvider({ apiKey: keys.gemini }));
    if (keys.openAi) providers.push(createOpenAiProvider({ apiKey: keys.openAi }));
    const elevenLabsKey = keys.elevenLabs;
    if (elevenLabsKey) providers.push(createElevenLabsProvider({ apiKey: elevenLabsKey }));
    else missing.push({ warning: 'ElevenLabs is not set up (no ELEVENLABS_API_KEY, and none in Settings > Keys)', kinds: ['image', 'video', 'sound'] });
    return { catalogue: providers.length ? createCatalogue(providers, { missing }) : undefined, labels: providers.map((p) => p.label) };
  };
  if (!keyring) {
    const g = cfg.generation;
    return build({ fal: g.falKey, elevenLabs: g.elevenLabsKey, gemini: g.geminiKey, openAi: g.openAiKey });
  }
  let made: { version: number; catalogue: Catalogue | undefined; labels: string[] } | null = null;
  const now = () => {
    if (!made || made.version !== keyring.version()) made = {
        version: keyring.version(),
        ...build({ fal: keyring.get('fal'), elevenLabs: keyring.get('elevenlabs'), gemini: keyring.get('gemini'), openAi: keyring.get('openai') }),
      };
    return made;
  };
  const catalogue: LiveCatalogue = {
    available: () => now().catalogue !== undefined,
    list: (kind) => need(now().catalogue).list(kind),
    find: (kind, id) => need(now().catalogue).find(kind, id),
    provider: (id) => now().catalogue?.provider(id),
  };
  return { catalogue, labels: now().labels };
}

/** A catalogue whose providers follow the saved keys; available() says whether any provider has a key now. */
export type LiveCatalogue = Catalogue & { available(): boolean };

function need(c: Catalogue | undefined): Catalogue {
  if (!c) throw new ApiError(503, 'generation_unavailable', 'Generation is not set up on this server. Add a fal, Gemini, OpenAI or ElevenLabs key in Settings > Keys, or set FAL_KEY, GEMINI_API_KEY, OPENAI_API_KEY or ELEVENLABS_API_KEY.');
  return c;
}
