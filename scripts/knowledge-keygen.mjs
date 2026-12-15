// Makes the signing key of the knowledge pack (spec 94c), once:
//   npm run knowledge:keygen -- <file for the private key>
// Writes the private key (PEM) to that file, mode 600, and prints the public key. Then:
//   1. put the file's content into the repository secret KNOWLEDGE_SIGNING_KEY (Settings > Secrets > Actions),
//   2. delete the file,
//   3. add the printed public key to knowledge/trusted-keys.json and commit it, so installs trust packs signed with it.
// The private key is never printed and never committed.
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { newSigningKey } = await import('../app/api/src/knowledge/pack.ts');

const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run knowledge:keygen -- <file for the private key, outside the repository>');
  process.exit(1);
}
const file = resolve(target);
if (existsSync(file)) {
  console.error(`${file} exists; pick a new file so no key is overwritten.`);
  process.exit(1);
}
const k = newSigningKey();
await writeFile(file, k.privateKeyPem, { mode: 0o600 });
console.log(`Private key written to ${file} (keep it secret; put it into the KNOWLEDGE_SIGNING_KEY secret, then delete the file).`);
console.log('');
console.log('Add this entry to knowledge/trusted-keys.json:');
console.log(JSON.stringify({ id: k.keyId, publicKey: k.publicKey, added: new Date().toISOString().slice(0, 10) }, null, 2));
