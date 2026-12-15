// A small MCP client for debugging the app's MCP server (spec 70): starts `npm run mcp` on stdio, calls tools, prints
// the text of each result and writes its images to files.
//
//   node scripts/mcp-call.mjs <tool> [json]           one call, e.g. node scripts/mcp-call.mjs list_projects '{}'
//   node scripts/mcp-call.mjs --batch calls.jsonl      several calls on one server, one {"tool","args"} per line;
//                                                      "$1.effectId" in a string takes that field from result 1
//   node scripts/mcp-call.mjs --list                   the tools with their descriptions
//   options: --out <dir>  where images go (default bench/out/mcp-call), --quiet  only the first line of each text result
//
// The server reads .env like the API (DATA_DIR, GODOT_PATH, keys). Nothing here prints a key.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    batch: { type: 'string' },
    list: { type: 'boolean', default: false },
    out: { type: 'string', default: join(root, 'bench/out/mcp-call') },
    quiet: { type: 'boolean', default: false },
  },
});

/** The calls to make: from --batch, or the tool and JSON on the command line. */
function readCalls() {
  if (values.batch) {
    return readFileSync(values.batch, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => JSON.parse(l));
  }
  const [tool, raw] = positionals;
  if (!tool) return [];
  return [{ tool, args: raw ? JSON.parse(raw) : {} }];
}

/** "$2.effectId" (a whole string) becomes that field of the JSON on the first line of result 2. */
function resolveRefs(v, results) {
  if (typeof v === 'string') {
    const m = /^\$(\d+)\.([\w.]+)$/.exec(v);
    if (!m) return v;
    let cur = results[Number(m[1]) - 1];
    for (const k of m[2].split('.')) cur = cur?.[k];
    if (cur === undefined) throw new Error(`${v}: result ${m[1]} has no ${m[2]}`);
    return cur;
  }
  if (Array.isArray(v)) return v.map((x) => resolveRefs(x, results));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveRefs(x, results)]));
  return v;
}

const calls = readCalls();
if (!values.list && calls.length === 0) {
  console.error('usage: node scripts/mcp-call.mjs <tool> [json] | --batch <file.jsonl> | --list');
  process.exit(2);
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// the whole environment goes to the server (the SDK's default keeps only HOME, PATH and a few others), so proxy and
// CA settings of the shell reach its outgoing calls
const env = Object.fromEntries(Object.entries(process.env).filter((e) => typeof e[1] === 'string'));
const transport = new StdioClientTransport({ command: npm, args: ['run', 'mcp', '--silent', '--prefix', root], cwd: root, env, stderr: 'pipe' });
const client = new Client({ name: 'mcp-call', version: '0.1.0' });
await client.connect(transport);

let failed = 0;
try {
  if (values.list) {
    const { tools } = await client.listTools();
    for (const t of tools) console.log(`${t.name}: ${t.description}\n`);
  }
  mkdirSync(values.out, { recursive: true });
  const results = [];
  for (const [i, c] of calls.entries()) {
    const n = i + 1;
    const args = resolveRefs(c.args ?? {}, results);
    const started = Date.now();
    const r = await client.callTool({ name: c.tool, arguments: args }, undefined, { timeout: 15 * 60_000 });
    const s = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`#${n} ${c.tool} ${r.isError ? 'ERROR ' : ''}(${s} s)`);
    let first = null;
    let img = 0;
    for (const block of r.content ?? []) {
      if (block.type === 'text') {
        if (first === null) {
          try {
            first = JSON.parse(block.text.split('\n')[0]);
          } catch {
            first = {};
          }
        }
        console.log(values.quiet ? block.text.split('\n')[0] : block.text);
      } else if (block.type === 'image') {
        img += 1;
        const ext = block.mimeType === 'image/jpeg' ? 'jpg' : block.mimeType === 'image/webp' ? 'webp' : 'png';
        const file = join(values.out, `${String(n).padStart(2, '0')}-${c.tool}-${img}.${ext}`);
        writeFileSync(file, Buffer.from(block.data, 'base64'));
        console.log(`[image] ${file}`);
      }
    }
    results.push(first ?? {});
    if (r.isError) {
      failed += 1;
      if (values.batch) break; // later calls usually depend on this one
    }
  }
} finally {
  await client.close();
}
process.exit(failed ? 1 : 0);
