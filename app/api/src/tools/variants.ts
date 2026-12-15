// Variants (plan workstream A): one call makes 2 to 4 textures or flipbooks with the seeds seed, seed + 1, ... and
// answers them on one numbered sheet, so the agent looks once and picks.

import sharp from 'sharp';
import { MAX_VARIANTS, type Asset } from '@fx/shared';
import { badRequest } from '../errors';
import type { reuseTools } from './reuse';
import type { CurrentUser } from './context';
import type { textureTools } from './textures';

export type VariantTool = 'make_texture' | 'make_flipbook' | 'edit_texture';
export type Variants = { variants: { n: number; seed: number; asset: Asset }[]; sheet: Buffer; stopped?: string };

const TILE = 512;
const LABEL = 36;
const PLATE = { r: 22, g: 22, b: 28 };

/** Tiles in two columns, each headed by its number and seed. */
export async function variantSheet(tiles: { n: number; seed: number; image: Buffer | null }[]): Promise<Buffer> {
  const cols = tiles.length > 1 ? 2 : 1;
  const rows = Math.ceil(tiles.length / cols);
  const fitted = await Promise.all(
    tiles.map(async (t) =>
      t.image
        ? sharp(t.image).resize({ width: TILE, height: TILE, fit: 'contain', background: PLATE }).flatten({ background: PLATE }).png().toBuffer()
        : sharp({ create: { width: TILE, height: TILE, channels: 3, background: PLATE } }).png().toBuffer(),
    ),
  );
  const parts = tiles.flatMap((t, i) => {
    const left = (i % cols) * TILE;
    const top = Math.floor(i / cols) * (TILE + LABEL);
    const label = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${LABEL}"><rect width="100%" height="100%" fill="#0e0e12"/>` +
        `<text x="12" y="25" font-family="sans-serif" font-size="20" fill="#e8e8ee">${t.n}  ·  seed ${t.seed}</text></svg>`,
    );
    return [
      { input: label, left, top },
      { input: fitted[i]!, left, top: top + LABEL },
    ];
  });
  return sharp({ create: { width: cols * TILE, height: rows * (TILE + LABEL), channels: 3, background: PLATE } })
    .composite(parts)
    .png()
    .toBuffer();
}

export function variantTools(textures: ReturnType<typeof textureTools>, reuse: ReturnType<typeof reuseTools>) {
  return {
    /**
     * Calls make_texture, make_flipbook or edit_texture `count` times with the seeds seed, seed + 1, ... (seed
     * default 1). A failure after the first variant (for example the spending limit) stops the run and is answered
     * with the variants made so far.
     */
    async makeVariants(
      user: CurrentUser,
      input: { tool: VariantTool; count: number; args: { projectId: string } & Record<string, unknown> },
    ): Promise<Variants> {
      const { tool, count, args } = input;
      if (!Number.isInteger(count) || count < 2 || count > MAX_VARIANTS) throw badRequest(`variants is 2 to ${MAX_VARIANTS}.`);
      if (tool === 'make_texture' && args.prompt === undefined) {
        throw badRequest('Variants of make_texture need a prompt: a converted picture comes out the same every time.');
      }
      const base = typeof args.seed === 'number' ? args.seed : 1;
      const made: Variants['variants'] = [];
      let stopped: string | undefined;
      for (let i = 0; i < count; i++) {
        const seed = (base + i) % 100000;
        try {
          let asset: Asset;
          // fresh: a variant is made, never answered from the shared library (that would answer the same one each time)
          if (tool === 'make_texture') asset = await textures.makeTexture(user, { ...args, seed, fresh: true });
          else if (tool === 'edit_texture') asset = await textures.editTexture(user, { ...args, seed });
          else {
            const paintPrompt = args.source !== 'render3d' && args.imageAssetId === undefined;
            asset = (await textures.makeFlipbook(user, { ...args, seed, ...(paintPrompt ? { fresh: true } : {}) }, { wait: true })).asset!;
          }
          made.push({ n: i + 1, seed, asset });
        } catch (err) {
          if (made.length === 0) throw err;
          stopped = `Stopped after ${made.length} of ${count}: ${err instanceof Error ? err.message : 'an error'}`;
          break;
        }
      }
      const tiles = await Promise.all(
        made.map(async (v) => ({ n: v.n, seed: v.seed, image: (await reuse.viewAsset(user, { assetId: v.asset.id })).image })),
      );
      return { variants: made, sheet: await variantSheet(tiles), ...(stopped ? { stopped } : {}) };
    },
  };
}
