// node scripts/export-web.mjs [debug]     builds the browser player into engine/build/web/ (any OS).
// Godot: GODOT or GODOT_PATH (also read from .env), else the one npm run setup found or downloaded.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportWeb } from './lib/export-web.mjs';
import { findGodot } from './lib/setup-check.mjs';
import { localGodotProgram } from './lib/godot-release.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const mode = process.argv[2] === 'debug' ? 'debug' : 'release';

let godot = process.env.GODOT || process.env.GODOT_PATH;
if (!godot) {
  const local = localGodotProgram(root);
  const found = findGodot({ extra: local ? [local] : [] });
  godot = found && !found.wrongMinor ? (found.kind === 'flatpak' ? 'flatpak' : found.path) : 'godot';
}
const r = exportWeb({ root, godot, mode, say: (s) => console.log(s) });
if (!r.ok) {
  console.error(r.error);
  process.exit(1);
}
console.log(`web build (${mode}) in ${r.out}`);
