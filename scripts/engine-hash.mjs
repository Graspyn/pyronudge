// usage: node scripts/engine-hash.mjs                      prints the hash of engine/
//        node scripts/engine-hash.mjs --write <file> <godot version>   writes build-info.json (used by export_web.sh)

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineHash } from './lib/engine-hash.mjs';

const engineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'engine');
const [flag, file, godot] = process.argv.slice(2);
const hash = engineHash(engineDir);
if (flag === '--write' && file) {
  const info = { engineHash: hash, godotVersion: godot ?? '', date: new Date().toISOString() };
  writeFileSync(file, `${JSON.stringify(info, null, 2)}\n`);
} else {
  console.log(hash);
}
