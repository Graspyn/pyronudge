import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { denylistOf, findNames, hashesFor, words } from '../lib/name-guard.mjs';

// Made-up names: the real list is only stored as hashes.
const list = denylistOf(['Blue Tiger Saga', 'Quillmoor', 'Studio Vantablu']);

test('finds a listed name however it is written', () => {
  assert.deepEqual(findNames('a burst in the style of Blue Tiger Saga', new Map(), list), ['blue tiger saga']);
  assert.deepEqual(findNames('blue_tiger_saga__melee_hit.fx.json', new Map(), list), ['blue tiger saga']);
  assert.deepEqual(findNames('BlueTigerSaga', new Map(), list), ['bluetigersaga']);
  assert.deepEqual(findNames('Quíllmoor-like', new Map(), list), ['quillmoor']);
  assert.deepEqual(findNames('made at studio vantablu', new Map(), list), ['studio vantablu']);
});

test('leaves ordinary words and partial names alone', () => {
  assert.deepEqual(findNames('a blue tiger leaps; the saga goes on', new Map(), list), []);
  assert.deepEqual(findNames('Quillmoorish', new Map(), list), []);
  assert.deepEqual(findNames('', new Map(), list), []);
});

test('normalises like the list does', () => {
  assert.deepEqual(words("Élan_vital-2 x"), ['elan', 'vital', '2', 'x']);
  assert.equal(hashesFor('Blue  Tiger').phrase, hashesFor('blue-tiger').phrase);
});

test('the shipped list is well formed', () => {
  const d = JSON.parse(readFileSync(new URL('../names/denylist.json', import.meta.url), 'utf8'));
  assert.ok(d.phrases.length > 50 && d.heads.length > 50);
  for (const h of [...d.phrases, ...d.heads]) assert.match(h, /^[0-9a-f]{64}$/);
  assert.deepEqual(findNames('a fire burst with a ring of sparks and a ground scorch'), []);
});
