// The nightly aggregator (spec 94c): reads every contribution bundle, builds the knowledge pack, signs it and writes it
// with latest.json and a short report into an output folder. The GitHub Action (.github/workflows/knowledge-nightly.yml)
// uploads that folder as a release; anyone can run it on their own data. Free: nothing is generated, no model runs.
//   npm run knowledge:aggregate -- --from <folder> --out <folder>         bundles/ and deleted/ in a folder
//   npm run knowledge:aggregate -- --from r2 --out <folder>               R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
//   --base-url <url>   where the pack file will be downloadable (latest.json points there; default: next to latest.json);
//                      {pack} in it becomes the pack number, e.g. .../releases/download/knowledge-v{pack}
//   --godot            measure candidates with Godot (GODOT_PATH) so very strong ones are promoted on their own
// Signs with KNOWLEDGE_SIGNING_KEY (Ed25519 private key, PEM; npm run knowledge:keygen makes one). Without it the
// pack is written unsigned and no latest.json is written, so no install would apply it.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');
const { aggregate } = await import('../app/api/src/knowledge/aggregate.ts');
const { encodePack, sha256Hex, signPack, DEFAULT_KNOWLEDGE_REPO_DIR } = await import('../app/api/src/knowledge/pack.ts');
const { canonicalJson } = await import('../app/shared/src/contribute.ts');
const { readBucket, readFolder } = await import('../app/api/src/knowledge/source.ts');
const { loadExemplars } = await import('../app/api/src/tools/exemplars.ts');
const { loadRecipes } = await import('../app/api/src/tools/recipes.ts');
const { readExemplarBars, readNorthStarFile } = await import('../app/api/src/agent/north-star.ts');

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const from = arg('--from');
const out = resolve(arg('--out') ?? 'knowledge-out');
if (!from) {
  console.error('Usage: npm run knowledge:aggregate -- --from <folder|r2> --out <folder> [--base-url <url>] [--godot]');
  process.exit(1);
}

let data;
if (from === 'r2') {
  const need = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter((k) => !process.env[k]);
  if (need.length) {
    console.error(`Set ${need.join(', ')} (a read-only R2 token scoped to the bucket).`);
    process.exit(1);
  }
  data = await readBucket({ endpoint: process.env.R2_ENDPOINT, bucket: process.env.R2_BUCKET, accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY });
} else {
  data = await readFolder(resolve(from));
}

let decisions = { format: 'fx-knowledge-decisions', version: 1, decisions: {} };
const decisionsFile = join(DEFAULT_KNOWLEDGE_REPO_DIR, 'review', 'decisions.json');
if (existsSync(decisionsFile)) decisions = JSON.parse(await readFile(decisionsFile, 'utf8'));

// lessons written by hand (knowledge/lessons.json, the optional monthly pass); invalid entries are skipped
const { knowledgeLesson } = await import('../app/shared/src/knowledge.ts');
const lessonsFile = join(DEFAULT_KNOWLEDGE_REPO_DIR, 'lessons.json');
const curatedLessons = existsSync(lessonsFile) ? JSON.parse(await readFile(lessonsFile, 'utf8')).map((l) => knowledgeLesson.safeParse(l).data).filter(Boolean) : [];

let measure;
if (args.includes('--godot')) {
  if (!process.env.GODOT_PATH) {
    console.error('--godot needs GODOT_PATH.');
    process.exit(1);
  }
  const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
  const { measureBar } = await import('../app/api/src/agent/north-star.ts');
  const { scoreBar } = await import('../app/api/src/agent/bar.ts');
  const tmpDir = join(out, '.tmp');
  await mkdir(join(tmpDir, 'tex'), { recursive: true });
  const renderer = createGodotRenderer({ godotPath: process.env.GODOT_PATH, engineDir: resolve(import.meta.dirname, '../engine'), pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 300_000 });
  measure = async (graph) => scoreBar({ graph, ...(await measureBar(renderer, graph, { texDir: join(tmpDir, 'tex') })) });
}

const { pack, report, training } = await aggregate(data.bundles, {
  at: new Date(),
  exemplars: loadExemplars(),
  exemplarBars: readExemplarBars(),
  northStars: readNorthStarFile(),
  recipes: loadRecipes(),
  decisions,
  curatedLessons,
  deleted: data.deleted,
  measure,
});

await mkdir(out, { recursive: true });
// training readiness (spec 97a): generator-ready examples as JSONL, for a later fine-tune (docs/training-export.md).
// Not part of the pack and not published: the nightly run keeps them as a private, short-lived artifact.
const trainingDir = join(out, 'training');
await mkdir(trainingDir, { recursive: true });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
await writeFile(join(trainingDir, 'generator.jsonl'), jsonl(training.generator));
await writeFile(join(trainingDir, 'fixes.jsonl'), jsonl(training.fixes));
await writeFile(
  join(trainingDir, 'manifest.json'),
  `${JSON.stringify({ format: 'fx-training-export', version: 1, pack: pack.pack, createdAt: pack.createdAt, licence: 'CC0-1.0', files: { 'generator.jsonl': training.generator.length, 'fixes.jsonl': training.fixes.length } }, null, 2)}\n`,
);
const file = `fx-knowledge-${pack.pack}.json.gz`;
const bytes = encodePack(pack);
await writeFile(join(out, file), bytes);
const lines = [
  `# Knowledge pack ${pack.pack}`,
  '',
  `Made ${pack.createdAt} from ${data.bundles.length} bundle files (${data.skipped} unreadable, ${report.bundles.invalid} invalid, ${report.bundles.deleted} deleted).`,
  '',
  ...report.lines.map((l) => `- ${l}`),
  ...(Object.keys(report.items.dropped).length ? ['', 'Dropped items:', ...Object.entries(report.items.dropped).map(([k, v]) => `- ${k}: ${v}`)] : []),
  ...(pack.bar ? ['', 'Calibration:', ...pack.bar.report.map((l) => `- ${l}`)] : []),
  ...(pack.lessons.length ? ['', 'Lessons:', ...pack.lessons.map((l) => `- ${l.text}`)] : []),
  '',
  `Training readiness: ${report.training.generator} generator-ready examples (prompt + kept graph at the bar) and ${report.training.fixes} critique + kept fix examples, in training/ (not published).`,
  '',
  `Pack file: ${file}, ${(bytes.length / 1024).toFixed(1)} KB, sha256 ${sha256Hex(bytes)}.`,
];
const key = process.env.KNOWLEDGE_SIGNING_KEY;
if (key) {
  const { signature, keyId } = signPack(bytes, key.replace(/\\n/g, '\n'));
  const base = arg('--base-url');
  const pointer = { format: 'fx-knowledge-latest', pack: pack.pack, url: base ? `${base.replace(/\{pack\}/g, pack.pack).replace(/\/+$/, '')}/${file}` : file, sha256: sha256Hex(bytes), signature, keyId };
  await writeFile(join(out, 'latest.json'), `${JSON.stringify(pointer, null, 2)}\n`);
  lines.push(`Signed with key ${keyId}.`);
} else {
  lines.push('Not signed (no KNOWLEDGE_SIGNING_KEY): no latest.json was written, so no install will apply this pack.');
}
await writeFile(join(out, 'report.md'), `${lines.join('\n')}\n`);
await writeFile(join(out, 'pack.txt'), `${pack.pack}\n`);
// what the pack holds, without its number and date: the nightly run publishes only when this changed
const content = { ...pack, pack: 0, createdAt: '', stats: { ...pack.stats, createdAt: '' }, bar: pack.bar && { ...pack.bar, at: '' } };
await writeFile(join(out, 'digest.txt'), `${sha256Hex(Buffer.from(canonicalJson(content)))}\n`);
console.log(lines.join('\n'));
