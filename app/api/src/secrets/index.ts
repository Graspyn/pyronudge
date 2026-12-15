// The keys a user enters in Settings > Keys, kept on the server only (spec 95a).
//
// - Saved in DATA_DIR/secrets/keys.enc.json, AES-256-GCM, file mode 600 in a folder of mode 700.
// - Encrypted with a machine key that lives outside DATA_DIR (~/.config/fx-studio/machine.key, %APPDATA% on Windows,
//   or FX_SECRETS_KEY_FILE), so a copy of the data folder (a backup, a zip sent to someone) carries no readable key.
// - A key in .env or the environment wins over a saved one; status() says which source is in use.
// - Nothing here ever logs a key, and redact() takes every known key out of a text before it is shown or logged.
// - process.env is never written: child processes (Godot, Python, Blender) do not get keys from here.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { KEY_ENV, KEY_NAMES, type KeyName, type KeySource, type KeysStatus, type KeyStatus } from '@fx/shared';

const AAD = Buffer.from('fx-studio-keys-v1');
const FILE = 'keys.enc.json';

/** The repository's .env, which `loadEnvFile` reads. */
export const DEFAULT_ENV_FILE = fileURLToPath(new URL('../../../../.env', import.meta.url));

/** Where the machine key lives by default: the user's config folder, outside the data folder. */
export function defaultMachineKeyFile(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FX_SECRETS_KEY_FILE) return env.FX_SECRETS_KEY_FILE;
  const base =
    process.platform === 'win32'
      ? env.APPDATA || join(homedir(), 'AppData', 'Roaming')
      : env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'fx-studio', 'machine.key');
}

export type KeyringOptions = {
  dataDir: string;
  /** Where keys from the outside come from. Default: process.env (read on every call, never written). */
  env?: NodeJS.ProcessEnv;
  /** The .env file, to tell "from .env" and "from the environment" apart. null: no file. */
  envFile?: string | null;
  /** The machine key file. Default: defaultMachineKeyFile(). */
  machineKeyFile?: string;
};

export type Keyring = {
  /** The key in use, '' when none. */
  get(name: KeyName): string;
  source(name: KeyName): KeySource;
  status(writable: boolean): KeysStatus;
  set(name: KeyName, value: string): Promise<void>;
  remove(name: KeyName): Promise<void>;
  /** Counts up on every change, so users of a key can rebuild what depends on it. */
  version(): number;
  onChange(listener: (name: KeyName) => void): () => void;
  /** The text with every known key replaced by "[key hidden]". */
  redact(text: string): string;
};

type Saved = Partial<Record<KeyName, string>>;

const last4 = (v: string) => (v.length >= 12 ? v.slice(-4) : null);

function readMachineKey(file: string, fallback: string): Buffer {
  for (const f of [file, fallback]) {
    try {
      if (existsSync(f)) {
        const hex = readFileSync(f, 'utf8').trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
      }
    } catch {
      // try the next place
    }
  }
  const key = randomBytes(32);
  for (const f of [file, fallback]) {
    try {
      mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
      writeFileSync(f, key.toString('hex'), { mode: 0o600, flag: 'wx' });
      return key;
    } catch (err) {
      // another process wrote it first: use that one
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return readMachineKey(f, f);
    }
  }
  throw new Error('No place to keep the machine key for saved keys (set FX_SECRETS_KEY_FILE).');
}

export function encryptKeys(key: Buffer, saved: Saved): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(JSON.stringify(saved), 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

export function decryptKeys(key: Buffer, text: string): Saved {
  const f = JSON.parse(text) as { v: number; iv: string; tag: string; data: string };
  if (f.v !== 1) throw new Error('unknown version');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
  d.setAAD(AAD);
  d.setAuthTag(Buffer.from(f.tag, 'base64'));
  const out = JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8')) as Record<string, unknown>;
  const saved: Saved = {};
  for (const n of KEY_NAMES) if (typeof out[n] === 'string' && out[n]) saved[n] = out[n];
  return saved;
}

/**
 * Opens the saved keys. A file that cannot be decrypted (another computer's, or the machine key was deleted) is kept
 * as it is and reported as unreadable; saving a new key replaces it.
 */
export function createKeyring(opts: KeyringOptions): Keyring {
  const env = opts.env ?? process.env;
  const dir = join(opts.dataDir, 'secrets');
  const file = join(dir, FILE);
  const envFile = opts.envFile === undefined ? DEFAULT_ENV_FILE : opts.envFile;
  let machineKey: Buffer | null = null;
  const machine = () => (machineKey ??= readMachineKey(opts.machineKeyFile ?? defaultMachineKeyFile(env), join(dir, 'machine.key')));

  let saved: Saved = {};
  let unreadable = false;
  if (existsSync(file)) {
    try {
      saved = decryptKeys(machine(), readFileSync(file, 'utf8'));
    } catch {
      unreadable = true;
    }
  }
  let fileVars: Record<string, string> = {};
  try {
    if (envFile && existsSync(envFile)) fileVars = parseEnv(readFileSync(envFile, 'utf8')) as Record<string, string>;
  } catch {
    fileVars = {};
  }

  let version = 0;
  const listeners = new Set<(name: KeyName) => void>();

  function fromEnv(name: KeyName): { value: string; envName: string } | null {
    for (const v of KEY_ENV[name]) {
      const value = env[v]?.trim();
      if (value) return { value, envName: v };
    }
    return null;
  }

  async function persist() {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700).catch(() => undefined);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, encryptKeys(machine(), saved), { mode: 0o600 });
    await chmod(tmp, 0o600).catch(() => undefined);
    await rename(tmp, file);
    unreadable = false;
  }

  function changed(name: KeyName) {
    version += 1;
    for (const l of listeners) {
      try {
        l(name);
      } catch {
        // a listener's failure never stops the save
      }
    }
  }

  const ring: Keyring = {
    get(name) {
      return fromEnv(name)?.value ?? saved[name] ?? '';
    },
    source(name) {
      const e = fromEnv(name);
      if (e) return fileVars[e.envName]?.trim() === e.value ? 'env-file' : 'environment';
      return saved[name] ? 'settings' : 'none';
    },
    status(writable) {
      const keys: KeyStatus[] = KEY_NAMES.map((name) => {
        const e = fromEnv(name);
        const value = ring.get(name);
        return {
          name,
          set: value !== '',
          source: ring.source(name),
          last4: value ? last4(value) : null,
          envName: e?.envName ?? null,
          savedButOverridden: Boolean(e && saved[name]),
        };
      });
      return { keys, unreadable, writable };
    },
    async set(name, value) {
      saved = { ...saved, [name]: value };
      await persist();
      changed(name);
    },
    async remove(name) {
      if (!(name in saved) && !unreadable) return;
      const { [name]: _gone, ...rest } = saved;
      saved = rest;
      await persist();
      changed(name);
    },
    version: () => version,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    redact(text) {
      let out = text;
      for (const n of KEY_NAMES) {
        for (const v of [fromEnv(n)?.value, saved[n]]) {
          if (v && v.length >= 8) out = out.split(v).join('[key hidden]');
        }
      }
      return out;
    },
  };
  return ring;
}

/** A keyring over an environment only (nothing saved, nothing written), for tests and tools that do not save keys. */
export function envKeyring(env: NodeJS.ProcessEnv = process.env): Keyring {
  const ring = createKeyring({ dataDir: join(homedir(), '.fx-studio-env-only'), env, envFile: null });
  const refuse = async () => {
    throw new Error('This keyring reads the environment only.');
  };
  return { ...ring, set: refuse, remove: refuse };
}
