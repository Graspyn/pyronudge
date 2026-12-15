// CI (setup.yml): the Godot that npm run setup wrote to .env runs the graph check of the 115 stylized effects.
// Node, not a shell: .env may have Windows line ends, and a shell would keep the \r in the program path.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from './lib/setup-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const godot = parseEnv(readFileSync(join(root, '.env'), 'utf8')).GODOT_PATH;
console.log(`GODOT_PATH ${godot}`);
const r = spawnSync(godot, ['--headless', '--path', join(root, 'engine'), '-s', 'tools/check_graph.gd'], { encoding: 'utf8', maxBuffer: 256 << 20, timeout: 30 * 60e3 });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
console.log(out.trim());
if (r.error) console.error(r.error);
console.log(`exit ${r.status}`);
if (!out.includes('GRAPH CHECK 115 effects, 0 differ')) process.exit(1);
