// The Claude API client of the app (effect agent, description planner, bench). ANTHROPIC_API_KEY as the SDK reads it,
// or FX_ANTHROPIC_API_KEY for hosts that keep that exact name for themselves (a cloud container whose own tooling
// talks to Claude). The FX_ key always goes to FX_ANTHROPIC_BASE_URL or the public API, never to an
// ANTHROPIC_BASE_URL that the host set for its own tooling. ANTHROPIC_AUTH_TOKEN never counts: in a cloud container it
// is the host session's own credential, which the app must not borrow.
import Anthropic from '@anthropic-ai/sdk';

export const PUBLIC_API = 'https://api.anthropic.com';

/** Whether a key for the Claude API is set. */
export function hasAnthropicKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.FX_ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY);
}

/** The client: FX_ANTHROPIC_API_KEY first, else ANTHROPIC_API_KEY (with the SDK's ANTHROPIC_BASE_URL); never a token. */
export function createAnthropic(env: NodeJS.ProcessEnv = process.env): Anthropic {
  const key = env.FX_ANTHROPIC_API_KEY;
  if (key) return new Anthropic({ apiKey: key, authToken: null, baseURL: env.FX_ANTHROPIC_BASE_URL || PUBLIC_API });
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? null, authToken: null });
}

/**
 * The client for the Claude key in use, made again when the key changes (Settings > Keys, spec 95a). A key from .env
 * or the environment works as before; a key saved in Settings always goes to FX_ANTHROPIC_BASE_URL or the public API.
 * Null while no key is set.
 */
export function liveAnthropic(
  keys: { get(name: 'anthropic'): string; source(name: 'anthropic'): string; version(): number },
  env: NodeJS.ProcessEnv = process.env,
): () => Anthropic | null {
  let made: { version: number; client: Anthropic | null } | null = null;
  return () => {
    if (made && made.version === keys.version()) return made.client;
    const key = keys.get('anthropic');
    let client: Anthropic | null = null;
    if (key && keys.source('anthropic') === 'settings') {
      client = new Anthropic({ apiKey: key, authToken: null, baseURL: env.FX_ANTHROPIC_BASE_URL || PUBLIC_API });
    } else if (key) {
      client = createAnthropic(env);
    }
    made = { version: keys.version(), client };
    return client;
  };
}
