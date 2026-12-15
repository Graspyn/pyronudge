// The app around the studio (spec 94d): first run, the sample project and the version check.

import type { Effect, Project } from './index';

/** How the user drives the AI: their own Claude over MCP, an API key in the app, or decided later. */
export type OnboardingAiMode = 'mcp' | 'api_key' | 'later';

/** GET /api/me/onboarding. `done`: the welcome was finished or skipped; the projects page shows it until then. */
export type OnboardingState = {
  welcomedAt: string | null;
  tourDoneAt: string | null;
  aiMode: OnboardingAiMode | null;
  sampleProjectId: string | null;
  done: boolean;
};

/** PATCH /api/me/onboarding. `reset` starts the first run again (Settings > Show the welcome again). */
export type OnboardingPatch = { welcomed?: boolean; tourDone?: boolean; aiMode?: OnboardingAiMode | null; reset?: boolean };

/** POST /api/onboarding/sample-project: made once, `created` false when it existed. */
export type SampleProject = { project: Project; effects: Effect[]; created: boolean };

/**
 * GET /api/app/version. `checks` false: the update check is off (UPDATE_CHECK=off). `appDir`: the app's folder on this
 * machine, for the setup commands the welcome screen shows (the app runs locally).
 */
export type AppVersion = {
  version: string;
  latest: string | null;
  updateAvailable: boolean;
  releaseUrl: string;
  checks: boolean;
  appDir: string;
};

/** POST /api/onboarding/test-key. */
export type KeyTest = { ok: boolean; detail: string };
