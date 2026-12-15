// Spec 95b: whether the connected AI can make pictures is found out at initialize (a tiny sampling request, kept per
// client and version), make_texture and make_flipbook pick who paints (the AI, then the image key, then a free local
// drawing), and every picture shows in the studio's live stream, marked with where it came from.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CreateMessageRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import type { McpImageEvent, McpStatus, McpStreamEvent } from '@fx/shared';
import { buildApp } from '@fx/api/src/app';
import { knownImages } from '@fx/api/src/mcp/images';
import { createCatalogue } from '@fx/api/src/models';
import type { Pipeline } from '@fx/api/src/pipeline';
import { makeEnv, repo, textOf, type TestEnv } from './helpers';

const TOKEN = 'images-test-token';

let env: TestEnv;
let app: FastifyInstance;
let base: string;
const events: McpImageEvent[] = [];
const asked: string[] = [];

const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const status = async () => (await app.inject({ url: '/api/mcp/status' })).json() as McpStatus;

/** The Python pipeline's stand-in: small real pictures, and the free drawing. */
function pipeline(): Pipeline {
  const png = (grey: number, size = 32) => sharp({ create: { width: size, height: size, channels: 4, background: { r: grey, g: grey, b: grey, alpha: 0.9 } } }).png().toBuffer();
  return {
    texturePrompt: async (text, kind) => ({ prompt: `TEX(${kind}) ${text}`, image_size: 'square_hd' }),
    flipbookPrompt: async (kind, mode, o) => ({ prompt: `FB(${kind},${mode}) ${o.story}` }),
    async texture(input, output, o) {
      const bytes = await readFile(input);
      await writeFile(output, await png(bytes.length % 200));
      return { kind: o.kind, bg: 'black', vlo: 0.4, vhi: 1, width: 32, height: 32 };
    },
    async flipbook(input, outDir, o) {
      await writeFile(join(outDir, `${o.name}.png`), await png((await readFile(input)).length % 199, 64));
      await writeFile(join(outDir, `${o.name}_preview.webp`), await sharp(await png(9)).webp().toBuffer());
      return { name: o.name, grid: [8, 8], cells: 64, cell_px: 16 };
    },
    async procedural(kind, output, o) {
      await writeFile(output, await png(50 + (o.seed ?? 1)));
      return { width: 32, height: 32 };
    },
    brief: async (kind) => ({
      for: 'texture', kind, label: 'Glow (flash, impact, flare, rune)', canvas: { width: 1024, height: 1024, aspect: '1:1', preset: 'square_hd' },
      background: { colour: '#000000', name: 'black', why: '' }, colour: 'greyscale', element: 'one', tileable: false, avoid: [],
      converts_to: { size: '512x512', vlo: 0.4, vhi: 1, encoding: '' }, prompt_template: '{subject}', example: '', checks: [],
    }) as never,
  };
}

let flare = '';

/** An MCP client over HTTP; `paints`: its sampling answers pictures (true), text (false), or it offers none (undefined). */
async function client(name: string, paints?: boolean) {
  const c = new Client({ name, version: '1.0' }, { capabilities: paints === undefined ? {} : { sampling: {} } });
  if (paints !== undefined) {
    c.setRequestHandler(CreateMessageRequestSchema, async (req) => {
      const m = req.params.messages[0]?.content as { text?: string };
      asked.push(`${name}: ${m?.text ?? ''}`);
      return paints
        ? { role: 'assistant', model: `${name}-image-1`, content: { type: 'image', data: flare, mimeType: 'image/png' } }
        : { role: 'assistant', model: `${name}-text-1`, content: { type: 'text', text: 'no' } };
    });
  }
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${TOKEN}` } } });
  await c.connect(transport);
  return { c, transport, close: async () => (await transport.terminateSession().catch(() => undefined), await c.close()) };
}

async function effect(name: string) {
  const project = await env.tools.createProject(env.user, { name: `P ${name}` });
  const made = await env.tools.createEffect(env.user, { projectId: project.id, name, description: 'a spark' });
  return made.effect;
}

const INFO = { description: 'a soft round glow, neutral colour', tags: ['glow', 'soft'] };

beforeAll(async () => {
  flare = (await readFile(join(repo, 'app/fixtures/flare.png'))).toString('base64');
  // no image key: a catalogue without providers
  env = await makeEnv({ pipeline: pipeline(), images: createCatalogue([]) });
  app = await buildApp({ ...env.deps, devUser: env.user, mcp: { httpToken: TOKEN, appUrl: 'http://x.test', apiUrl: 'http://127.0.0.1:0' }, mcpImageProbe: { timeoutMs: 5000 } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  app.mcpHub.subscribe(env.user.id, (e: McpStreamEvent) => {
    if (e.type === 'image') events.push(e.image);
  });
});
afterAll(async () => {
  await app.close();
  await env.close();
});

describe('finding out whether the AI can make pictures', () => {
  it('knows Claude by name: it reads pictures but does not make them', () => {
    expect(knownImages('claude-code', 'basic')?.images).toBe('no');
    expect(knownImages('Claude Desktop', 'tools')?.images).toBe('no');
    expect(knownImages('Painter', 'none')?.images).toBe('unknown');
    expect(knownImages('Painter', 'basic')).toBeNull();
  });

  it('asks a client with sampling once for a tiny picture, and remembers the answer per client and version', async () => {
    const p = await client('Painter', true);
    const s = await until(status, (x) => x.primary?.images === 'yes');
    expect(s.images).toBe('yes');
    expect(s.primary?.imagesNote).toMatch(/picture/);
    expect(asked.filter((a) => a.startsWith('Painter')).length).toBe(1);
    const memory = JSON.parse(await readFile(join(env.dir, 'mcp-images.json'), 'utf8'));
    expect(memory['Painter@1.0'].images).toBe('yes');
    await p.close();
    // a second connection of the same client and version is not asked again
    const again = await client('Painter', true);
    await until(status, (x) => x.primary?.images === 'yes');
    expect(asked.filter((a) => a.startsWith('Painter')).length).toBe(1);
    await again.close();
    await until(status, (x) => x.state === 'not_set_up');
  });

  it('says no for a client that answers with text, and unknown for one without sampling', async () => {
    const t = await client('Talker', false);
    expect((await until(status, (x) => x.primary?.images === 'no')).images).toBe('no');
    await t.close();
    const q = await client('Quiet');
    const s = await until(status, (x) => x.primary?.name === 'Quiet');
    expect(s.primary?.images).toBe('unknown');
    expect(s.primary?.imagesNote).toMatch(/import_image/);
    await q.close();
    await until(status, (x) => x.state === 'not_set_up');
  });

  it('asks again on Check again', async () => {
    const p = await client('Painter', true);
    await until(status, (x) => x.primary?.images === 'yes');
    const before = asked.length;
    const r = await app.inject({ method: 'POST', url: '/api/mcp/images/recheck' });
    expect(r.statusCode).toBe(200);
    await until(async () => asked.length, (n) => n > before);
    expect(asked.length).toBe(before + 1);
    await p.close();
    await until(status, (x) => x.state === 'not_set_up');
  });
});

describe('who paints a texture', () => {
  it('the connected AI when it can: the picture comes over sampling, marked mcp with its name, live in the studio', async () => {
    const eff = await effect('By the AI');
    const p = await client('Painter', true);
    await until(status, (x) => x.primary?.images === 'yes');
    events.length = 0;
    const r = await p.c.callTool({ name: 'make_texture', arguments: { projectId: eff.projectId, effectId: eff.id, prompt: 'a soft blue glow', kind: 'glow', ...INFO } });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('"imageSource":"mcp"');
    expect(textOf(r)).toContain('"client":"Painter"');
    const made = await env.tools.listEffectAssets(env.user, { effectId: eff.id });
    const tex = made.assets.find((a) => a.kind === 'texture')!;
    expect(tex.madeFrom).toMatchObject({ tool: 'make_texture', imageSource: 'mcp', client: 'Painter' });
    expect(asked.at(-1)).toMatch(/^Painter: TEX\(glow\) a soft blue glow/);
    const stages = events.filter((e) => e.effectId === eff.id).map((e) => e.stage);
    expect(stages).toEqual(['making', 'made']);
    expect(events.at(-1)).toMatchObject({ stage: 'made', assetId: tex.id, source: 'mcp', client: 'Painter', kind: 'glow' });
    await p.close();
    await until(status, (x) => x.state === 'not_set_up');
  });

  it('a free local drawing when neither the AI nor an image key can, and the answer says how to get a painted one', async () => {
    const eff = await effect('Drawn here');
    const t = await client('Talker', false);
    await until(status, (x) => x.primary?.images === 'no');
    events.length = 0;
    const r = await t.c.callTool({ name: 'make_texture', arguments: { projectId: eff.projectId, effectId: eff.id, prompt: 'a ring of light', kind: 'glow', ...INFO } });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('"imageSource":"local"');
    expect(textOf(r)).toMatch(/get_texture_brief/);
    const fb = await t.c.callTool({ name: 'make_flipbook', arguments: { projectId: eff.projectId, effectId: eff.id, prompt: 'a burst', kind: 'burst', ...INFO } });
    expect(fb.isError).toBeFalsy();
    const made = await env.tools.listEffectAssets(env.user, { effectId: eff.id });
    expect(made.assets.find((a) => a.kind === 'flipbook')?.madeFrom).toMatchObject({ imageSource: 'local', mode: 'animate' });
    expect(events.filter((e) => e.stage === 'made').map((e) => e.source)).toEqual(['local', 'local']);
    // only the AI: refused with what to do instead
    const only = await t.c.callTool({ name: 'make_texture', arguments: { projectId: eff.projectId, effectId: eff.id, prompt: 'a spark', imageSource: 'mcp', ...INFO } });
    expect(only.isError).toBe(true);
    expect(textOf(only)).toMatch(/import_image/);
    // only the image key: none is set
    const fal = await t.c.callTool({ name: 'make_texture', arguments: { projectId: eff.projectId, effectId: eff.id, prompt: 'a spark', imageSource: 'fal', ...INFO } });
    expect(fal.isError).toBe(true);
    expect(textOf(fal)).toMatch(/Settings > Keys/);
    await t.close();
    await until(status, (x) => x.state === 'not_set_up');
  });

  it('a picture the AI painted itself: the brief shows in the studio, the import arrives marked with the client', async () => {
    const eff = await effect('Imported');
    const q = await client('Claude Code');
    await until(status, (x) => x.primary?.name === 'Claude Code');
    events.length = 0;
    const b = await q.c.callTool({ name: 'get_texture_brief', arguments: { kind: 'glow', subject: 'a white star', projectId: eff.projectId, effectId: eff.id } });
    expect(b.isError).toBeFalsy();
    const r = await q.c.callTool({
      name: 'import_image',
      arguments: { projectId: eff.projectId, effectId: eff.id, base64: flare, textureKind: 'glow', ...INFO },
    });
    expect(r.isError).toBeFalsy();
    const made = await env.tools.listEffectAssets(env.user, { effectId: eff.id });
    const tex = made.assets.find((a) => a.kind === 'texture')!;
    expect(tex.madeFrom).toMatchObject({ imageSource: 'mcp', client: 'Claude Code', sourceAssetId: expect.any(String) });
    const mine = events.filter((e) => e.effectId === eff.id);
    expect(mine[0]).toMatchObject({ stage: 'brief', client: 'Claude Code', subject: 'a white star', kind: 'glow' });
    expect(mine[0]!.brief).toMatch(/1024 x 1024, on flat black/);
    expect(mine.at(-1)).toMatchObject({ stage: 'made', assetId: tex.id, source: 'mcp', client: 'Claude Code' });
    await q.close();
  });
});
