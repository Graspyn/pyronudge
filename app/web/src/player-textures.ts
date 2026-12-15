import { assetTexturesOf, libraryTexturesOf } from '@fx/shared';

/** The part of window.fxPlayer (engine/player.gd) that takes project textures. */
export type TexturePlayer = { addTexture(name: string, png: ArrayBuffer): void };

/**
 * Hands the project textures a graph names (`asset:<id>`) to the player. Call it before `load(graph)`: the engine looks
 * these names up before its own textures. Resolves with the names it added.
 */
export async function addGraphTextures(player: TexturePlayer, graph: unknown, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const ids = assetTexturesOf(graph);
  // library textures (lib_..., spec 80a) ship inside the engine; an engine built before they existed gets them here.
  // A library texture that cannot be loaded is left to the engine (it has it, or draws its missing-texture stand-in).
  const lib = libraryTexturesOf(graph);
  const added: string[] = [];
  await Promise.all([
    ...ids.map(async (id) => {
      const res = await fetchFn(`/api/assets/${id}/file`);
      if (!res.ok) throw new Error(`Texture asset:${id} could not be loaded (${res.status}).`);
      player.addTexture(`asset:${id}`, await res.arrayBuffer());
      added.push(`asset:${id}`);
    }),
    ...lib.map(async (name) => {
      const res = await fetchFn(`/api/library/${name}.png`).catch(() => null);
      if (!res?.ok) return;
      player.addTexture(name, await res.arrayBuffer());
      added.push(name);
    }),
  ]);
  return [...ids.map((id) => `asset:${id}`), ...lib.filter((n) => added.includes(n))];
}
