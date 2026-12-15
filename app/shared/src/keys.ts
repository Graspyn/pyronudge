// API keys entered in the studio (Settings > Keys). The keys stay on the server: encrypted under DATA_DIR/secrets
// with a key that lives only on this computer, never sent back to a browser. The browser sees whether a key is set,
// where it comes from and its last four characters. A key in .env or the environment wins over a saved one.

import { z } from 'zod';

export const KEY_NAMES = ['anthropic', 'fal', 'gemini', 'openai', 'elevenlabs', 'mcpToken'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

/** The environment variables that hold each key, the first one that is set wins. */
export const KEY_ENV: Record<KeyName, readonly string[]> = {
  anthropic: ['FX_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY'],
  fal: ['FAL_KEY', 'FAL_AI_KEY'],
  gemini: ['GEMINI_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  elevenlabs: ['ELEVENLABS_API_KEY'],
  mcpToken: ['MCP_HTTP_TOKEN'],
};

export const KEY_LABELS: Record<KeyName, { title: string; what: string }> = {
  anthropic: { title: 'Claude API', what: 'The in-app effect agent and reading effect descriptions.' },
  fal: { title: 'Image generation (fal)', what: 'Pictures, textures and videos when your AI cannot make pictures itself.' },
  gemini: {
    title: 'Google Gemini (pictures)',
    what: 'Pictures and textures with your own Gemini API key, sent only to Google. Picture models need billing on the key\'s Google project.',
  },
  openai: { title: 'OpenAI (pictures)', what: 'Pictures and textures with your own OpenAI API key (GPT Image), sent only to OpenAI.' },
  elevenlabs: { title: 'ElevenLabs', what: 'Sound effects.' },
  mcpToken: { title: 'MCP over HTTP', what: 'The token an AI sends to reach the studio at /mcp from another program or computer.' },
};

/**
 * env-file: from .env at the repository root; environment: set in the shell or by the host; settings: saved in
 * Settings > Keys; none: not set.
 */
export type KeySource = 'env-file' | 'environment' | 'settings' | 'none';

export type KeyStatus = {
  name: KeyName;
  set: boolean;
  source: KeySource;
  /** The last four characters of the key in use, null when none is set. The key itself never leaves the server. */
  last4: string | null;
  /** The variable that supplies it (for env-file and environment). */
  envName: string | null;
  /** A key is saved in Settings too, but .env or the environment wins over it. */
  savedButOverridden: boolean;
};

export type KeysStatus = {
  keys: KeyStatus[];
  /** Saved keys could not be read on this computer (the machine key changed): enter them again. */
  unreadable: boolean;
  /** Changes are accepted from this computer only; false when this browser is elsewhere. */
  writable: boolean;
};

export type KeyTestResult = { ok: boolean; message: string };

/** What PUT /api/settings/keys/:name takes. Keys are printable characters without spaces. */
export const setKeyInput = z.strictObject({
  value: z
    .string()
    .trim()
    .min(8, 'This is too short to be a key.')
    .max(512, 'This is too long to be a key.')
    .regex(/^[\x21-\x7e]+$/, 'A key has no spaces or special characters. Paste only the key.'),
});

/** The header every change to the keys must carry (a page on another site cannot send it without the API's consent). */
export { KEYS_WRITE_HEADER } from './constants';
