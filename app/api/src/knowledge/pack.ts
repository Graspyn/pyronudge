// The knowledge pack as a file (spec 94c): gzip'd JSON, signed with Ed25519. The aggregator signs with the private key
// (a repository secret); every install verifies with the public keys in knowledge/trusted-keys.json (and
// KNOWLEDGE_PUBLIC_KEYS) before it applies anything. A pack without a valid signature from a trusted key is ignored.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { knowledgePack, type KnowledgePack } from '@fx/shared';

/** The repository's knowledge folder: trusted keys, the shipped statistics and the owner's review decisions. */
export const DEFAULT_KNOWLEDGE_REPO_DIR = resolve(import.meta.dirname, '../../../../knowledge');

export type TrustedKey = { id: string; key: KeyObject };

/** A key's id: the first 16 hex characters of the SHA-256 of its SPKI DER. */
export const keyIdOf = (k: KeyObject): string => createHash('sha256').update(k.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);

/** A public key from base64 SPKI DER or PEM; null when it is neither, or not Ed25519. */
export function publicKeyFrom(text: string): KeyObject | null {
  try {
    const t = text.trim();
    const k = t.startsWith('-----') ? createPublicKey(t) : createPublicKey({ key: Buffer.from(t, 'base64'), format: 'der', type: 'spki' });
    return k.asymmetricKeyType === 'ed25519' ? k : null;
  } catch {
    return null;
  }
}

/** knowledge/trusted-keys.json plus extra keys (KNOWLEDGE_PUBLIC_KEYS); bad entries are skipped. */
export function loadTrustedKeys(repoDir: string = DEFAULT_KNOWLEDGE_REPO_DIR, extra: string[] = []): TrustedKey[] {
  const texts = [...extra];
  const file = join(repoDir, 'trusted-keys.json');
  if (existsSync(file)) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { keys?: { publicKey?: string }[] };
      for (const k of j.keys ?? []) if (typeof k.publicKey === 'string') texts.push(k.publicKey);
    } catch {
      // a broken file trusts nothing
    }
  }
  const out = new Map<string, TrustedKey>();
  for (const t of texts) {
    const key = publicKeyFrom(t);
    if (key) out.set(keyIdOf(key), { id: keyIdOf(key), key });
  }
  return [...out.values()];
}

/** A new signing key pair: the private key as PEM (the repository secret) and the public key as base64 SPKI DER. */
export function newSigningKey(): { privateKeyPem: string; publicKey: string; keyId: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    keyId: keyIdOf(publicKey),
  };
}

/** The signature (base64) of a pack file's bytes, and the id of the key that made it. */
export function signPack(bytes: Buffer, privateKeyPem: string): { signature: string; keyId: string } {
  const key = createPrivateKey(privateKeyPem);
  return { signature: sign(null, bytes, key).toString('base64'), keyId: keyIdOf(createPublicKey(key)) };
}

/** The trusted key whose signature this is, or null. */
export function verifyPack(bytes: Buffer, signature: string, keys: TrustedKey[]): TrustedKey | null {
  let sig: Buffer;
  try {
    sig = Buffer.from(signature, 'base64');
  } catch {
    return null;
  }
  for (const k of keys) {
    try {
      if (verify(null, bytes, k.key, sig)) return k;
    } catch {
      // a key of another type
    }
  }
  return null;
}

export const sha256Hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export function encodePack(pack: KnowledgePack): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(pack)), { level: 9 });
}

/** The pack in a file's bytes, checked against the format; throws with the first problems. */
export function decodePack(bytes: Buffer): KnowledgePack {
  const json = JSON.parse(gunzipSync(bytes, { maxOutputLength: 512 * 1024 * 1024 }).toString('utf8')) as unknown;
  const r = knowledgePack.safeParse(json);
  if (!r.success) throw new Error(`not a knowledge pack: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}
