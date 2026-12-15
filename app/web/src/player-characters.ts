import { characterPlayerOptions, type Asset, type CharacterPlayerOptions } from '@fx/shared';

/** What the player reports for a character it was given (fxPlayer.characters, engine/fx/fx_stage.gd). */
export type CharacterReport =
  | { id: string; ok: true; animations: string[]; bones: number; height: number; anchors: Record<string, string>; warnings: string[] }
  | { id: string; ok: false; error: string };

/** The part of window.fxPlayer that takes user characters. Both calls are missing in a player build made before them. */
export type CharacterPlayer = {
  addCharacter?(id: string, glb: ArrayBuffer | Uint8Array, options: CharacterPlayerOptions): CharacterReport | undefined;
  characters?: Record<string, CharacterReport>;
};

/** The file and the player options of a character asset (its mapping, loops and events from the asset meta). */
export async function fetchCharacter(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ glb: ArrayBuffer; options: CharacterPlayerOptions }> {
  const [meta, file] = await Promise.all([fetchFn(`/api/assets/${id}`), fetchFn(`/api/assets/${id}/file`)]);
  if (!meta.ok || !file.ok) throw new Error(`Character asset:${id} could not be loaded (${meta.ok ? file.status : meta.status}).`);
  const asset = (await meta.json()) as Asset;
  const info = asset.meta?.character;
  if (!info) throw new Error(`asset:${id} is not a character.`);
  return { glb: await file.arrayBuffer(), options: characterPlayerOptions(info) };
}
