// Finds names of other games, studios, films and brands in a text, without naming them here: scripts/names/denylist.json
// holds SHA-256 hashes of the normalised phrases (see its "about"). Used by npm run check:names (every tracked file) and
// by the tests that check prompts.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'names', 'denylist.json');

let cached = null;
function list() {
  cached ??= toList(JSON.parse(readFileSync(LIST, 'utf8')));
  return cached;
}

const toList = (d) => ({ phrases: new Set(d.phrases), heads: new Set(d.heads), maxWords: d.maxWords ?? 4 });

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** Lower case, accents removed, split on everything that is not a-z or 0-9. */
export function words(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The hashes to add to the list for one name: the spaced form, and for several words the joined form. */
export function hashesFor(name) {
  const w = words(name);
  const out = { phrase: sha256(w.join(' ')), head: sha256(w[0] ?? '') };
  if (w.length > 1) out.joined = sha256(w.join(''));
  return out;
}

/** A denylist ({ phrases, heads, maxWords }) made from plain names; for tests and for checking a new entry. */
export function denylistOf(names, maxWords = 4) {
  const phrases = new Set();
  const heads = new Set();
  for (const n of names) {
    const h = hashesFor(n);
    phrases.add(h.phrase);
    heads.add(h.head);
    if (h.joined) {
      phrases.add(h.joined);
      heads.add(h.joined);
    }
  }
  return { phrases: [...phrases].sort(), heads: [...heads].sort(), maxWords };
}

/**
 * The listed names found in `text`, as they are written there (lower-cased words joined by one space), each once.
 * `cache` (a Map word -> hash) can be shared between calls to make a scan of many files fast. `denylist` defaults to
 * scripts/names/denylist.json.
 */
export function findNames(text, cache = new Map(), denylist = undefined) {
  const { phrases, heads, maxWords } = denylist ? toList(denylist) : list();
  const hash = (s) => {
    let h = cache.get(s);
    if (h === undefined) {
      h = sha256(s);
      cache.set(s, h);
    }
    return h;
  };
  const w = words(text);
  const found = new Set();
  for (let i = 0; i < w.length; i++) {
    if (!heads.has(hash(w[i]))) continue;
    if (phrases.has(hash(w[i]))) found.add(w[i]);
    let spaced = w[i];
    let joined = w[i];
    for (let n = 2; n <= maxWords && i + n - 1 < w.length; n++) {
      spaced += ` ${w[i + n - 1]}`;
      joined += w[i + n - 1];
      if (phrases.has(sha256(spaced)) || phrases.has(sha256(joined))) found.add(spaced);
    }
  }
  return [...found];
}
