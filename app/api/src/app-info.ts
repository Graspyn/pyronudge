// The app around the studio (spec 94d): first run, the sample project, the version check, and the key test.
//
// The first-run state is a small JSON file in DATA_DIR (app-state.json), per user, so no migration is needed for it.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppVersion, OnboardingAiMode, OnboardingPatch, OnboardingState, SampleProject } from '@fx/shared';
import { z } from 'zod';
import { createAnthropic, hasAnthropicKey } from './anthropic';
import { DEFAULT_ENGINE_DIR } from './compose/engine';
import { parseInput } from './tools/input';
import type { CurrentUser, Tools } from './tools';

export type AppInfoOptions = {
  /** Where app-state.json and the update-check cache live (DATA_DIR). */
  dataDir: string;
  /** The repository root, for the version in package.json. */
  rootDir: string;
  /** The latest release, as GitHub's API answers it; null: no update check (UPDATE_CHECK=off). */
  updateUrl: string | null;
  /** The release page a user is sent to. */
  releasesPage: string;
  fetchFn: typeof fetch;
  /** Checks the Claude API key with a call that costs nothing (the model list). */
  testKey: () => Promise<{ ok: boolean; detail: string }>;
  /** ONBOARDING=done (the e2e run): every user counts as welcomed, so other tests open where they expect. */
  skipOnboarding: boolean;
  now: () => Date;
};

export const DEFAULT_REPO = 'Graspyn/pyronudge';

/** The options from the environment. */
export function appInfoOptionsFromEnv(dataDir: string, env: NodeJS.ProcessEnv = process.env): AppInfoOptions {
  const repo = env.UPDATE_REPO || DEFAULT_REPO;
  const off = env.UPDATE_CHECK === 'off' || env.UPDATE_CHECK === 'false';
  return {
    dataDir,
    rootDir: resolve(DEFAULT_ENGINE_DIR, '..'),
    updateUrl: off ? null : env.UPDATE_CHECK_URL || `https://api.github.com/repos/${repo}/releases/latest`,
    releasesPage: `https://github.com/${repo}/releases`,
    fetchFn: fetch,
    testKey: () => testAnthropicKey(env),
    skipOnboarding: env.ONBOARDING === 'done',
    now: () => new Date(),
  };
}

/** A free call (the model list) that tells whether the key works. Never says the key. */
export async function testAnthropicKey(env: NodeJS.ProcessEnv = process.env): Promise<{ ok: boolean; detail: string }> {
  if (!hasAnthropicKey(env)) {
    return { ok: false, detail: 'No key is set. Add your Claude key in Settings > Keys (or ANTHROPIC_API_KEY in the .env file in the app folder).' };
  }
  try {
    await createAnthropic(env).models.list({ limit: 1 });
    return { ok: true, detail: 'The key works. The in-app AI can build effects.' };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) return { ok: false, detail: 'The key was refused. Check that it is copied completely, or make a new one in the Claude Console.' };
    if (status === 403) return { ok: false, detail: 'The key has no access to the API. Check its workspace and billing in the Claude Console.' };
    if (status === 429) return { ok: true, detail: 'The key works, but it is being rate-limited right now.' };
    return { ok: false, detail: 'The Claude API could not be reached. Check the internet connection and try again.' };
  }
}

// --- first run -------------------------------------------------------------------------------------------------------

type StoredOnboarding = Omit<OnboardingState, 'done'> & { firstRun?: boolean };
type StateFile = { onboarding?: Record<string, StoredOnboarding> };

const EMPTY: StoredOnboarding = { welcomedAt: null, tourDoneAt: null, aiMode: null, sampleProjectId: null };

function readState(file: string): StateFile {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as StateFile;
  } catch {
    return {};
  }
}

/** Written to a temporary file and renamed, so a crash mid-write never leaves half a file. */
function writeState(file: string, state: StateFile) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, file);
}

const patchInput = z
  .object({
    welcomed: z.boolean().optional(),
    tourDone: z.boolean().optional(),
    aiMode: z.enum(['mcp', 'api_key', 'later']).nullable().optional(),
    reset: z.boolean().optional(),
  })
  .strict();

/** The three effects of the sample project: three looks, a strike on a character, a projectile and a place. */
export const SAMPLE_EFFECTS: { exemplar: string; name: string; description: string }[] = [
  { exemplar: 'stylized__projectile', name: 'Fireball', description: 'A chunky stylized fireball thrown from the hand, with a hit on the target.' },
  { exemplar: 'anime__lightning_strike', name: 'Lightning strike', description: 'An anime lightning bolt from the sky onto the target.' },
  { exemplar: 'realistic__campfire', name: 'Campfire', description: 'A realistic looping campfire for a place in the level.' },
];
export const SAMPLE_PROJECT_NAME = 'Sample project';

// --- version -----------------------------------------------------------------------------------------------------------

/** Compares two versions like 0.1.0 and 0.2.0-beta.1: negative when a is older. A pre-release is older than its release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = '', pre = ''] = v.replace(/^v/, '').split('-', 2);
    return { nums: main.split('.').map((n) => Number(n) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;

export function createAppInfo(o: AppInfoOptions, tools: Tools) {
  const stateFile = join(o.dataDir, 'app-state.json');
  const cacheFile = join(o.dataDir, 'cache', 'update-check.json');

  const version = (() => {
    try {
      const pkg = JSON.parse(readFileSync(join(o.rootDir, 'package.json'), 'utf8')) as { version?: string };
      return pkg.version || '0.0.0';
    } catch {
      return '0.0.0';
    }
  })();

  // `firstRun`: set by a reset, so the welcome shows again even with ONBOARDING=done (kept on the server only)
  function onboardingOf(user: CurrentUser): OnboardingState {
    const { firstRun, ...s } = { ...EMPTY, ...readState(stateFile).onboarding?.[user.id] };
    return { ...s, done: (o.skipOnboarding && !firstRun) || s.welcomedAt !== null };
  }

  function saveOnboarding(user: CurrentUser, next: StoredOnboarding) {
    const all = readState(stateFile);
    writeState(stateFile, { ...all, onboarding: { ...all.onboarding, [user.id]: next } });
  }

  let latest: { tag: string | null; at: number } | null = null;
  let checking: Promise<void> | null = null;

  async function checkLatest(): Promise<void> {
    if (!o.updateUrl) return;
    if (latest && o.now().getTime() - latest.at < CHECK_EVERY_MS) return;
    if (!latest && existsSync(cacheFile)) {
      try {
        const c = JSON.parse(readFileSync(cacheFile, 'utf8')) as { tag: string | null; at: number };
        if (o.now().getTime() - c.at < CHECK_EVERY_MS) {
          latest = c;
          return;
        }
      } catch {
        // a broken cache is asked again
      }
    }
    try {
      const res = await o.fetchFn(o.updateUrl, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'pyronudge-update-check' },
        signal: AbortSignal.timeout(4000),
      });
      // 404: no release yet (or a private repository); the check is quiet about it
      const tag = res.ok ? ((await res.json()) as { tag_name?: string }).tag_name ?? null : null;
      latest = { tag, at: o.now().getTime() };
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(latest));
    } catch {
      // offline: no note, and ask again next time
      latest = null;
    }
  }

  return {
    version,

    getOnboarding: onboardingOf,

    patchOnboarding(user: CurrentUser, body: unknown): OnboardingState {
      const p: OnboardingPatch = parseInput(patchInput, body ?? {});
      const cur = onboardingOf(user);
      const now = o.now().toISOString();
      // a reset keeps the sample project, so the welcome offers the same one again instead of a second copy
      const next: Omit<OnboardingState, 'done'> = p.reset
        ? { ...EMPTY, sampleProjectId: cur.sampleProjectId }
        : {
            welcomedAt: p.welcomed === undefined ? cur.welcomedAt : p.welcomed ? (cur.welcomedAt ?? now) : null,
            tourDoneAt: p.tourDone === undefined ? cur.tourDoneAt : p.tourDone ? (cur.tourDoneAt ?? now) : null,
            aiMode: p.aiMode === undefined ? cur.aiMode : (p.aiMode as OnboardingAiMode | null),
            sampleProjectId: cur.sampleProjectId,
          };
      // a reset also undoes ONBOARDING=done for this user, so the first run can be tested again
      const firstRun = p.reset || readState(stateFile).onboarding?.[user.id]?.firstRun === true;
      saveOnboarding(user, firstRun ? { ...next, firstRun } : next);
      return onboardingOf(user);
    },

    /** The sample project: made once; asking again answers the same one while it exists. */
    async sampleProject(user: CurrentUser): Promise<SampleProject> {
      const cur = onboardingOf(user);
      if (cur.sampleProjectId) {
        try {
          const project = await tools.getProject(user, { id: cur.sampleProjectId });
          if (!project.archivedAt) {
            const effects = await tools.listEffects(user, { projectId: project.id });
            return { project, effects, created: false };
          }
        } catch {
          // deleted: make a new one
        }
      }
      const project = await tools.createProject(user, { name: SAMPLE_PROJECT_NAME });
      for (const s of SAMPLE_EFFECTS) {
        await tools.createEffectFromExemplar(user, { projectId: project.id, exemplar: s.exemplar, name: s.name, description: s.description });
      }
      const { done: _done, ...rest } = onboardingOf(user);
      saveOnboarding(user, { ...rest, sampleProjectId: project.id });
      const effects = await tools.listEffects(user, { projectId: project.id });
      return { project: await tools.getProject(user, { id: project.id }), effects, created: true };
    },

    /** The running version and, when known, the latest release. Never waits more than a few seconds. */
    async getVersion(): Promise<AppVersion> {
      if (!checking) checking = checkLatest().finally(() => (checking = null));
      await checking;
      const tag = latest?.tag ?? null;
      const latestVersion = tag ? tag.replace(/^v/, '') : null;
      return {
        version,
        latest: latestVersion,
        updateAvailable: latestVersion !== null && compareVersions(version, latestVersion) < 0,
        releaseUrl: tag ? `${o.releasesPage}/tag/${encodeURIComponent(tag)}` : o.releasesPage,
        checks: o.updateUrl !== null,
        appDir: o.rootDir,
      };
    },

    testKey: o.testKey,
  };
}

export type AppInfo = ReturnType<typeof createAppInfo>;

/** GET/PATCH /api/me/onboarding, POST /api/onboarding/sample-project, POST /api/onboarding/test-key, GET /api/app/version. */
export function registerAppInfoRoutes(api: FastifyInstance, info: AppInfo, user: (req: FastifyRequest) => Promise<CurrentUser>) {
  api.get('/app/version', async () => info.getVersion());
  api.get('/me/onboarding', async (req) => info.getOnboarding(await user(req)));
  api.patch('/me/onboarding', async (req) => info.patchOnboarding(await user(req), req.body));
  api.post('/onboarding/sample-project', async (req, reply) => {
    const out = await info.sampleProject(await user(req));
    return reply.status(out.created ? 201 : 200).send(out);
  });
  api.post('/onboarding/test-key', async () => info.testKey());
}
