import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pipeline } from '@fx/api/src/pipeline';
import { jsonOf, makeEnv, repo, textOf, type TestEnv } from './helpers';

// Bring your own image model (plan workstream A): get_texture_brief tells any image model the form a kind needs,
// import_image brings the picture in (base64, https URL, or a path over stdio) and can convert it in the same call.

const flare = join(repo, 'app/fixtures/flare.png');
const asked: { op: string; args: unknown }[] = [];
const pipeline: Pipeline = {
  texturePrompt: async (text) => ({ prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_k, _m, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    asked.push({ op: 'texture', args: o });
    await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    asked.push({ op: 'flipbook', args: o });
    await sharp(input).resize(64, 64).png().toFile(join(outDir, `${o.name}.png`));
    await sharp(input).resize(16, 16).webp().toFile(join(outDir, `${o.name}_preview.webp`));
    return { name: o.name, grid: [8, 8], cells: 64, cell_px: 8 };
  },
  brief: async (kind, o) => (asked.push({ op: 'brief', args: { kind, ...o } }), {
    for: 'texture', kind, label: 'Glow', canvas: { width: 1024, height: 1024, aspect: '1:1', preset: 'square_hd' },
    background: { colour: '#000000', name: 'black', why: 'border' }, prompt_template: '{subject}. On black.',
    ...(o.subject ? { prompt: `${o.subject}. On black.` } : {}),
  }),
};

const fetched: string[] = [];
/** A picture of its own, so it is not the flare stored already. */
const dot = (grey: number) => sharp({ create: { width: 64, height: 64, channels: 3, background: { r: grey, g: grey, b: grey } } }).png().toBuffer();
let env: TestEnv;
let mcp: Client;
let local: Client;
let projectId: string;
let effectId: string;
let flareB64: string;
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => (await c.callTool({ name, arguments: args })) as CallToolResult;
const info = { description: 'soft round flare, white core, neutral grey', tags: ['flare', 'glow', 'round'] };

beforeAll(async () => {
  env = await makeEnv({
    pipeline,
    fetchImage: async (url) => (fetched.push(url), { bytes: await dot(40), fileName: 'from-url.png' }),
  });
  mcp = await env.connect(); // as over HTTP: no paths
  local = await env.connect(undefined, { imports: { paths: true, urls: true } }); // as over stdio
  projectId = jsonOf(await call(mcp, 'create_project', { name: 'Own images' })).id;
  effectId = jsonOf(await call(mcp, 'compose_effect', { projectId, name: 'Flare hit', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
  flareB64 = (await readFile(flare)).toString('base64');
});
afterAll(() => env.close());

describe('get_texture_brief', () => {
  it('answers the pipeline\'s brief, with the filled prompt for a subject', async () => {
    const r = await call(mcp, 'get_texture_brief', { kind: 'glow', subject: 'a frost burst' });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ kind: 'glow', background: { colour: '#000000' }, prompt: 'a frost burst. On black.' });
    await call(mcp, 'get_texture_brief', { kind: 'burst', mode: 'sheet', layout: '4x5' });
    expect(asked.filter((a) => a.op === 'brief').at(-1)!.args).toEqual({ kind: 'burst', mode: 'sheet', layout: '4x5', subject: undefined });
    expect((await call(mcp, 'get_texture_brief', { kind: 'lava' })).isError).toBe(true);
  });

  it('says so when the server has no texture tools', async () => {
    const bare = await makeEnv();
    const r = await (await bare.connect()).callTool({ name: 'get_texture_brief', arguments: { kind: 'glow' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('not set up');
    await bare.close();
  });
});

describe('import_image', () => {
  let pictureId: string;

  it('stores base64 as an AI picture of the effect, at no cost; the same file again is the stored one', async () => {
    const before = await env.tools.spendingLeft(env.user);
    const r = await call(mcp, 'import_image', { projectId, effectId, base64: flareB64, prompt: 'a soft flare', model: 'gemini image via agy' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.created).toBe(true);
    expect(out.picture).toMatchObject({ kind: 'generated', origin: 'ai', effectId, mime: 'image/png', prompt: 'a soft flare', fileName: 'picture.png' });
    pictureId = out.picture.id;
    const row = await env.tools.getAsset(env.user, { id: pictureId });
    expect(row).toMatchObject({ provider: 'external', model: 'gemini image via agy', costAmount: 0 });
    expect(textOf(r)).toContain(`sourceAssetId "${pictureId}"`);
    expect(textOf(r)).toContain(`/e/${effectId}`);
    expect(r.content.some((c) => c.type === 'image')).toBe(true);
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBe(before.spentUsd);
    const again = jsonOf(await call(mcp, 'import_image', { projectId, effectId, base64: `data:image/png;base64,${flareB64}` }));
    expect(again).toMatchObject({ created: false, picture: { id: pictureId } });
  });

  it('converts to a texture in the same call, with description and tags', async () => {
    const r = await call(mcp, 'import_image', { projectId, effectId, base64: flareB64, textureKind: 'glow', ...info });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.texture).toMatchObject({ kind: 'texture', origin: 'ai', sourceAssetId: pictureId, description: info.description });
    expect(out.use).toBe(`asset:${out.texture.id}`);
    expect(asked.filter((a) => a.op === 'texture').at(-1)!.args).toMatchObject({ kind: 'glow' });
    const none = await call(mcp, 'import_image', { projectId, base64: flareB64, textureKind: 'glow' });
    expect(none.isError).toBe(true);
    expect(textOf(none)).toContain('description and tags are required');
  });

  it('makes a flipbook in the same call', async () => {
    const r = await call(mcp, 'import_image', { projectId, effectId, base64: flareB64, flipbookKind: 'magic', mode: 'animate', description: 'a magic flash', tags: ['magic', 'flash'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ flipbook: { kind: 'flipbook', origin: 'ai' }, grid: [8, 8], frames: 64 });
    expect(asked.filter((a) => a.op === 'flipbook').at(-1)!.args).toMatchObject({ kind: 'magic', mode: 'animate' });
  });

  it('fetches a URL through the guarded download', async () => {
    const r = await call(mcp, 'import_image', { projectId, url: 'https://images.example/flare.png', fileName: 'my-flare' });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(fetched).toEqual(['https://images.example/flare.png']);
    expect(jsonOf(r).picture.fileName).toBe('my-flare.png');
    const off = await env.connect(undefined, { imports: { paths: false, urls: false } });
    const r2 = await call(off, 'import_image', { projectId, url: 'https://images.example/flare.png' });
    expect(textOf(r2)).toContain('IMPORT_IMAGE_URLS=off');
  });

  it('reads a path only where the server runs on the caller\'s computer', async () => {
    const own = join(env.dir, 'own-flare.png');
    await writeFile(own, await dot(90));
    const r = await call(mcp, 'import_image', { projectId, path: own });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('only works when the MCP server runs on your computer');
    const ok = await call(local, 'import_image', { projectId, path: own });
    expect(ok.isError, textOf(ok)).toBeFalsy();
    expect(jsonOf(ok)).toMatchObject({ created: true, picture: { fileName: 'own-flare.png' } });
    expect(textOf(await call(local, 'import_image', { projectId, path: 'app/fixtures/flare.png' }))).toContain('must be absolute');
    expect(textOf(await call(local, 'import_image', { projectId, path: join(env.dir, 'nope.png') }))).toContain('no file');
  });

  it('keeps to the folders it is limited to, and takes pictures only', async () => {
    const inside = join(env.dir, 'allowed');
    await mkdir(inside, { recursive: true });
    await writeFile(join(inside, 'notes.txt'), 'not a picture at all, just words');
    const limited = await env.connect(undefined, { imports: { paths: [inside], urls: true } });
    const out = await call(limited, 'import_image', { projectId, path: flare });
    expect(textOf(out)).toContain('IMPORT_IMAGE_DIRS');
    const txt = await call(limited, 'import_image', { projectId, path: join(inside, 'notes.txt') });
    expect(textOf(txt)).toContain('not a PNG, JPEG or WebP');
    const b64 = await call(mcp, 'import_image', { projectId, base64: Buffer.from('GIF89a-not-accepted-here').toString('base64') });
    expect(textOf(b64)).toContain('not a PNG, JPEG or WebP');
    expect(textOf(await call(mcp, 'import_image', { projectId, base64: '%%%% not base64 %%%%' }))).toContain('not valid base64');
  });

  it('wants exactly one source', async () => {
    expect(textOf(await call(mcp, 'import_image', { projectId }))).toContain('exactly one of path, base64 or url');
    expect(textOf(await call(mcp, 'import_image', { projectId, base64: flareB64, url: 'https://a.example/x.png' }))).toContain('exactly one');
  });

  it('acts only in the caller\'s own projects', async () => {
    const other = await env.connect(await env.otherUser());
    const r = await call(other, 'import_image', { projectId, base64: flareB64 });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('not found');
  });

  it('describes path as off where it is off', async () => {
    const http = (await mcp.listTools()).tools.find((t) => t.name === 'import_image')!;
    const stdio = (await local.listTools()).tools.find((t) => t.name === 'import_image')!;
    expect(http.description).toContain('path is off on this server');
    expect(stdio.description).toContain('or path (an absolute path');
    expect(http.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  });
});
