// Test buttons of Settings > Keys: one cheap call per provider that needs the key and costs nothing. The answer is a
// sentence for the user; it never contains the key (every text passes through redact()).

import type { KeyName, KeyTestResult } from '@fx/shared';
import { PUBLIC_API } from '../anthropic';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

async function call(f: FetchLike, url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const res = await f(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.text().catch(() => '');
  return { status: res.status, body: body.slice(0, 2000) };
}

function verdict(provider: string, r: { status: number; body: string }, extra?: (r: { status: number; body: string }) => KeyTestResult | null): KeyTestResult {
  const own = extra?.(r);
  if (own) return own;
  if (r.status >= 200 && r.status < 300) return { ok: true, message: `${provider} accepted the key.` };
  if (r.status === 401 || r.status === 403) return { ok: false, message: `${provider} refused the key (${r.status}). Check that you copied all of it and that it is still active.` };
  if (r.status === 429) return { ok: true, message: `${provider} knows the key but asks to slow down (429). Try again in a minute.` };
  return { ok: false, message: `${provider} answered ${r.status}. The key may be fine; try again later.` };
}

/** Tests a key against its provider. `value` is the key in use; the result never contains it. */
export async function testKey(
  name: KeyName,
  value: string,
  opts: { fetch?: FetchLike; redact: (text: string) => string; anthropicBaseUrl?: string },
): Promise<KeyTestResult> {
  if (!value) return { ok: false, message: 'No key is set.' };
  const f = opts.fetch ?? (fetch as FetchLike);
  try {
    switch (name) {
      case 'anthropic': {
        const base = (opts.anthropicBaseUrl || PUBLIC_API).replace(/\/+$/, '');
        const r = await call(f, `${base}/v1/models?limit=1`, { 'x-api-key': value, 'anthropic-version': '2023-06-01' });
        return verdict('The Claude API', r);
      }
      case 'fal': {
        const r = await call(f, 'https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai%2Fflux%2Fschnell', { authorization: `Key ${value}` });
        return verdict('fal', r);
      }
      case 'gemini': {
        // lists the models: needs the key, costs nothing, makes no picture
        const r = await call(f, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': value });
        return verdict('Google', r, (x) =>
          x.status >= 200 && x.status < 300
            ? { ok: true, message: "Google accepted the key. Picture models need billing on the key's Google project (they have no free tier)." }
            : x.status === 400 && /API_KEY_INVALID|API key not valid/i.test(x.body)
            ? { ok: false, message: 'Google refused the key. Check that you copied all of it and that it is still active.' }
            : null,
        );
      }
      case 'openai': {
        const r = await call(f, 'https://api.openai.com/v1/models', { authorization: `Bearer ${value}` });
        return verdict('OpenAI', r);
      }
      case 'elevenlabs': {
        const r = await call(f, 'https://api.elevenlabs.io/v1/user', { 'xi-api-key': value });
        // a key limited to some features may not read the account, but it is a valid key
        return verdict('ElevenLabs', r, (x) =>
          x.status === 401 && /missing_permissions/.test(x.body)
            ? { ok: true, message: 'ElevenLabs knows the key. It cannot read your account, which the studio does not need.' }
            : null,
        );
      }
      case 'mcpToken':
        return value.length >= 24
          ? { ok: true, message: 'The token is set. An AI sends it as "Authorization: Bearer <token>" to /mcp.' }
          : { ok: false, message: 'The token is short. Use at least 24 characters, or press "Make one".' };
    }
  } catch (err) {
    const why = err instanceof Error ? (err.name === 'TimeoutError' ? 'no answer within 15 seconds' : err.message) : 'no answer';
    return { ok: false, message: opts.redact(`Could not reach the provider: ${why}.`) };
  }
}
