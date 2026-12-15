#!/usr/bin/env node
// Stand-in for `python -m fxpipe` in the Playwright run (PYTHON_PATH points here): same arguments and JSON answers as
// the real package, quick pictures made with sharp instead of the real conversion.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const [, , dashM, mod, cmd, ...rest] = process.argv;
if (dashM !== '-m' || mod !== 'fxpipe') {
  console.error('expected -m fxpipe');
  process.exit(1);
}
const opt = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const out = (v) => process.stdout.write(JSON.stringify(v) + '\n');

if (cmd === 'texture') {
  const [input, output] = rest;
  const kind = opt('kind', 'glow');
  // a touch darker, so it never has the bytes of its grey picture (the same bytes answer the stored asset)
  await sharp(input).resize(256, 256, { fit: 'contain', background: '#0000' }).greyscale().linear(0.98, 0).ensureAlpha().png().toFile(output);
  out({ kind, bg: kind === 'smoke' ? 'magenta' : 'black', vlo: Number(opt('vlo', '0.42')), vhi: Number(opt('vhi', '1')), width: 256, height: 256 });
} else if (cmd === 'flipbook') {
  const [input, outDir] = rest;
  const name = opt('name', 'flipbook');
  const cell = await sharp(input).resize(64, 64).greyscale().ensureAlpha().png().toBuffer();
  const tiles = [];
  for (let i = 0; i < 64; i++) tiles.push({ input: cell, left: (i % 8) * 64, top: Math.floor(i / 8) * 64 });
  await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0000' } }).composite(tiles).png().toFile(join(outDir, `${name}.png`));
  writeFileSync(join(outDir, `${name}_preview.webp`), await sharp(input).resize(80, 80).webp().toBuffer());
  out({ name, kind: opt('kind', 'burst'), mode: opt('mode', 'sheet'), grid: [8, 8], cells: 64, cell_px: 64, grid_found: '4x4 (gutters)' });
} else if (cmd === 'bake3d') {
  const kind = opt('kind', 'burst');
  const seed = Number(opt('seed', '1'));
  if (rest.includes('--describe')) {
    out({ available: true, kinds: [{ kind, what: 'stand-in', anchor: 'center', ground: false, defaults: { lumps: 9 } }], params: [] });
  } else {
    // a disc per cell that grows, greyscale value + alpha like the real sheet
    const cell = (i) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="${4 + (i * 26) / 63}" fill="rgb(${120 + seed},${120 + seed},${120 + seed})"/></svg>`)).png().toBuffer();
    const tiles = [];
    for (let i = 0; i < 64; i++) tiles.push({ input: await cell(i), left: (i % 8) * 64, top: Math.floor(i / 8) * 64 });
    await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0000' } }).composite(tiles).png().toFile(opt('out'));
    writeFileSync(opt('webp'), await sharp(await cell(40)).resize(80, 80).webp().toBuffer());
    out({ kind, seed, frames: 64, grid: 8, cell: 64, anchor: kind === 'dust' || kind === 'column' ? 'bottom' : 'center', ground: kind === 'ring', params: { lumps: 9 }, seconds: 0.1 });
  }
} else if (cmd === 'procedural') {
  // the free local drawing (spec 95b): a grey disc on black
  const kind = opt('kind', 'glow');
  const seed = Number(opt('seed', '1'));
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#000"/><circle cx="128" cy="128" r="${40 + (seed % 40)}" fill="#ccc"/></svg>`)).png().toFile(opt('out'));
  out({ out: opt('out'), kind, seed, width: 256, height: 256, background: 'black' });
} else if (cmd === 'brief') {
  const kind = opt('kind', 'glow');
  const subject = rest[rest.indexOf('--') + 1] ?? '';
  out({
    for: 'texture', kind, label: `Stand-in ${kind}`, canvas: { width: 1024, height: 1024, aspect: '1:1', preset: 'square_hd' },
    background: { colour: '#000000', name: 'black', why: 'stand-in' }, colour: 'greyscale only', element: 'one element', tileable: false,
    avoid: [], converts_to: { size: '512x512', vlo: 0.4, vhi: 1, encoding: 'RGB = ramp value' }, prompt_template: '{subject}', example: subject, checks: [],
  });
} else if (cmd === 'prompt') {
  out({ prompt: `stand-in prompt ${rest.join(' ')}`, image_size: 'square_hd' });
} else {
  console.error(JSON.stringify({ error: `unknown command ${cmd}` }));
  process.exit(2);
}
