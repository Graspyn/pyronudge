// The user's side of the MCP tuning runs (spec 70): one project with one effect per bench brief, its description and
// references attached, in the data folder of .env (the same one `npm run mcp` opens). Everything after this is done
// over MCP (scripts/mcp-call.mjs or a connected agent).
//   node --import tsx scripts/mcp-tuning-setup.mjs [--only name] [--project "MCP tuning"]
// Writes bench/out/mcp-tuning/briefs.json: { "<brief>": { projectId, effectId } }. Stop the MCP server first (PGlite
// opens the data folder in one process only).
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');

const { values } = parseArgs({ options: { only: { type: 'string' }, project: { type: 'string', default: 'MCP tuning' } } });

const { loadBriefs, createBriefEffect } = await import('../app/api/src/agent/bench.ts');
const { buildApp } = await import('../app/api/src/app.ts');
const { openDeps } = await import('../app/api/src/boot.ts');

const outDir = resolve('bench/out/mcp-tuning');
await mkdir(outDir, { recursive: true });
const indexFile = join(outDir, 'briefs.json');
const index = existsSync(indexFile) ? JSON.parse(await readFile(indexFile, 'utf8')) : {};

const opened = await openDeps();
const app = await buildApp({ ...opened.deps, devUser: opened.devUser });
try {
  const listed = (await app.inject({ method: 'GET', url: '/api/projects' })).json();
  const projects = Array.isArray(listed) ? listed : (listed.projects ?? listed.items ?? []);
  let project = projects.find((p) => p.name === values.project);
  if (!project) project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: values.project } })).json();
  for (const brief of await loadBriefs(undefined, values.only)) {
    if (index[brief.name]?.projectId === project.id) {
      console.log(`${brief.name}: already set up (${index[brief.name].effectId})`);
      continue;
    }
    const files = brief.references.map((r) => ({ path: join(brief.dir, r.file), role: r.role ?? brief.role, ...(r.note ? { note: r.note } : {}) }));
    const copied = [];
    for (const rf of brief.runtimeFiles) {
      if (!existsSync(rf.from)) {
        console.log(`${brief.name}: ${rf.file} not found at ${rf.from}, left out`);
        continue;
      }
      const dest = join(brief.dir, rf.file);
      await copyFile(rf.from, dest);
      copied.push(dest);
      files.push({ path: dest, role: rf.role, ...(rf.note ? { note: rf.note } : {}) });
    }
    try {
      const effect = await createBriefEffect(app, project, brief, files);
      index[brief.name] = { projectId: project.id, effectId: effect.id };
      console.log(`${brief.name}: effect ${effect.id}`);
    } finally {
      for (const f of copied) await rm(f, { force: true });
    }
  }
} finally {
  await app.close();
  await opened.close();
}
await writeFile(indexFile, JSON.stringify(index, null, 2) + '\n');
console.log(`Wrote ${indexFile}`);
