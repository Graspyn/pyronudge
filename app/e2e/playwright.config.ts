import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The e2e run starts its own API and web server on separate ports with a fresh data folder (app/.data-e2e).
const API_PORT = 3101;
const WEB_PORT = 5174;
/** Bearer token of "the AI" in this run (MCP over HTTP; also accepted on /api/internal). */
export const AI_TOKEN = 'e2e-ai-token';

export default defineConfig({
  testDir: './tests',
  outputDir: './.output/results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'off',
  },
  webServer: {
    command:
      'node -e "require(\'fs\').rmSync(\'app/.data-e2e\',{recursive:true,force:true})" && node scripts/dev.mjs',
    cwd: '../..',
    // the API takes longest to start (database migrations); the web server is up well before it
    url: `http://127.0.0.1:${API_PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATA_DIR: 'app/.data-e2e',
      API_PORT: String(API_PORT),
      WEB_PORT: String(WEB_PORT),
      NO_WATCH: '1',
      // the texture tools are a stand-in here (quick pictures, no Python); the real ones have their own tests
      PYTHON_PATH: join(import.meta.dirname, 'standin-pipeline.mjs'),
      // sound (spec 31) prepares and mixes with the real mixer, engine/tools/mix_one.py (numpy)
      SOUND_PYTHON_PATH: 'python3',
      // generation runs against a local stand-in: no keys, no network, no cost
      GENERATION_STANDIN: 'true',
      // the agent's stand-in runs of the other specs count too (about $0.50 in a full run); at most $1, so that the
      // $1 stand-in model stays above what is left (generate.spec.ts)
      GENERATION_LIMIT_USD_PER_DAY: '1',
      FAL_KEY: '',
      FAL_AI_KEY: '',
      ELEVENLABS_API_KEY: '',
      // the e2e run calls the AI's internal routes (spec 13) with this token, as the MCP server would
      MCP_HTTP_TOKEN: AI_TOKEN,
      // the effect agent (spec 14) runs against a scripted stand-in model and renderer: no key, no cost
      AGENT_STANDIN: 'true',
      AGENT_STANDIN_DELAY_MS: '400',
      ANTHROPIC_API_KEY: '',
      // the judge (spec 60) embeds with the measured features (no model), quickly
      JUDGE_EMBEDDER: 'basic',
      JUDGE_PYTHON_PATH: 'python3',
      JUDGE_TICK_MS: '1000',
      // spec 94d: the other tests open where they expect (the first-run test resets it for itself); no update check
      ONBOARDING: 'done',
      UPDATE_CHECK: 'off',
    },
  },
});
