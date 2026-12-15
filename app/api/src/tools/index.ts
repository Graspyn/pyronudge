// The API's actions as plain functions of (user, input). Routes are thin wrappers around these; the MCP server
// (package 7) calls the same functions.

import { join } from 'node:path';
import { assetTools } from './assets';
import { characterTools } from './characters';
import type { ToolDeps } from './context';
import { effectTools } from './effects';
import { exemplarTools } from './exemplars';
import { generationTools } from './generation';
import { importTools } from './imports';
import { createLibraryReuse } from '../library/reuse';
import { libraryTools } from './library';
import { madeTools } from './made';
import { projectTools } from './projects';
import { recipeTools } from './recipes';
import { referenceTools } from './references';
import { remixTools } from './remix';
import { requestTools } from './requests';
import { reuseTools } from './reuse';
import { soundTools } from './sound';
import { studioTools } from './studio';
import { textureTools } from './textures';
import { variantTools } from './variants';

export type { CurrentUser, ToolDeps } from './context';
export type { AssetFile, UploadInput, UploadResult } from './assets';
export type { ImportPolicy, ImportResult } from './imports';
export { ensureDevUser, DEV_USER } from './users';

export function createTools(deps: ToolDeps) {
  const assets = assetTools(deps);
  const generation = generationTools(deps, assets);
  const effects = effectTools(deps);
  const libraryReuse = createLibraryReuse(deps, assets, deps.libraryOptions);
  const library = libraryTools(deps.libraryFile, deps.libraryTexDir);
  const textures = textureTools(deps, assets, generation, libraryReuse, library);
  const reuse = reuseTools(deps, assets, library, libraryReuse, generation.imageEstimate);
  // textures after generation: its generate (the AI's) and generateReference (the user's) replace generation's generate
  return {
    /** The shared (global) library: search by meaning, copy an entry into a project, the books on what that saved. */
    libraryReuse,
    ...projectTools(deps),
    ...characterTools(deps),
    ...assets,
    ...effects,
    ...generation,
    ...textures,
    ...importTools(deps, assets, textures),
    ...referenceTools(deps, effects, library),
    ...library,
    ...reuse,
    ...variantTools(textures, reuse),
    ...recipeTools(effects, undefined, deps.knowledgeDir),
    ...exemplarTools(effects, deps.exemplarsDir, deps.elementsDir, deps.knowledgeDir ? join(deps.knowledgeDir, 'current', 'exemplars') : undefined),
    ...remixTools(effects, deps.elementsDir),
    ...soundTools(deps, { effects, generation, reuse, textures }),
    ...studioTools(deps),
    ...requestTools(deps),
    ...madeTools(deps, assets, textures),
  };
}

export type Tools = ReturnType<typeof createTools>;
