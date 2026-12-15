import { and, eq, isNull } from 'drizzle-orm';
import type { McpImageEvent, StudioRequest } from '@fx/shared';
import type { PictureMaker } from '../mcp/presence';
import type { Composer } from '../compose';
import type { Db } from '../db';
import type { LibraryOptions } from '../library/config';
import type { MotionAnalyser } from '../characters/analyse';
import type { FbxConverter } from '../characters/fbx';
import type { TurntableRenderer } from '../characters/turntable';
import type { Catalogue } from '../models';
import { effects, projects } from '../db/schema';
import { ApiError, notFound } from '../errors';
import { isId } from '../ids';
import type { MediaTools } from '../media';
import type { Pipeline } from '../pipeline';
import type { SoundEngine } from '../sound/engine';
import type { Storage } from '../storage';

/** What the tool functions need. The API and (later) the MCP server build one and call the same functions. */
import type { Forge } from '../forge';
import type { PerfMeter } from '../agent/perf';
import type { SpaceMeter } from '../agent/space';

export type ToolDeps = {
  db: Db;
  storage: Storage;
  /** Uploads are written here first, to hash, check and measure them. */
  tmpDir: string;
  media: MediaTools;
  /** Text to effect. Absent in setups without an engine (some tests). */
  composer?: Composer | undefined;
  /** Generation models of all providers that have a key. Absent: generation answers 503. */
  catalogue?: Catalogue | undefined;
  /** Spending guard: what generations may cost per user and UTC day, in USD. Default 5. */
  generationLimitUsd?: number | undefined;
  /** Sound (spec 31): cue sheets (Godot), preparing generated sounds and the mix (Python). Absent in some tests. */
  sound?: SoundEngine | undefined;
  /** The starter sound library (engine/sfx, `lib:<name>`). Default: the repository's. */
  soundLibraryDir?: string | undefined;
  /** Measures the moves of uploaded characters (Godot, spec 50). Absent: they are measured once the engine is there. */
  motion?: MotionAnalyser | undefined;
  /** Converts an uploaded .fbx character to .glb (Godot). Absent: FBX uploads are refused with a hint. */
  fbx?: FbxConverter | undefined;
  /** renders a character's turntable picture (engine/tools/turntable.gd); missing: characters show without one */
  turntable?: TurntableRenderer | undefined;
  /** Texture conversion and flipbooks (Python). Absent in some tests. */
  pipeline?: Pipeline | undefined;
  /**
   * 3D flipbooks: bakes at once per server (default 2, more queue), seconds before a bake is stopped (default 120),
   * and how long a request waits before the bake becomes a job (default 5000 ms).
   */
  bake3d?: { concurrency?: number | undefined; timeoutS?: number | undefined; syncMs?: number | undefined } | undefined;
  /** The bundled asset library (spec 80a): its manifest and the folder of its files. Default: the repository's. */
  libraryFile?: string | undefined;
  libraryTexDir?: string | undefined;
  /** The shared library's reading side: its embedder and thresholds. Absent: the shared library is not searched. */
  libraryOptions?: Partial<LibraryOptions> | undefined;
  /** The hero exemplars (spec 80a), effects/exemplars/<style>/. Default: the repository's. */
  exemplarsDir?: string | undefined;
  /** import_image by URL. Default: the guarded https download of imports.ts; tests put a stand-in here. */
  fetchImage?: ((url: string) => Promise<{ bytes: Buffer; fileName: string }>) | undefined;
  /** The engine's make tools (spec 92d): shader code checks and procedural meshes. Absent: those tools answer 503. */
  forge?: Forge | undefined;
  /** The perf meter (spec 92d). Absent: measure_perf answers 503 and finish skips the budget check. */
  perf?: PerfMeter | undefined;
  /** The space meter: where an effect is in 3D and how big it reads from every camera, no pictures. Absent: measure_space answers 503. */
  space?: SpaceMeter | undefined;
  /** The bar's calibration from the owner's picks (spec 92e), DATA_DIR/judge/bar.json. Absent: the shipped rubric and north stars. */
  barFile?: string | undefined;
  /** DATA_DIR/usage/agent-runs.jsonl: the token ledger of the effect agent, one line of counts per run. Absent: not kept. */
  usageLog?: string | undefined;
  /** DATA_DIR/look-checks (spec 96b): the answers of the look check, one file per effect. Absent: they are not kept. */
  lookCheckDir?: string | undefined;
  /** The element kits (plan workstream B), effects/elements/. Default: the repository's. */
  elementsDir?: string | undefined;
  /**
   * DATA_DIR/knowledge (spec 94c): the applied knowledge pack (its exemplars, recipe statistics and lessons). Absent:
   * only what ships with the repository.
   */
  knowledgeDir?: string | undefined;
  /** Called after every change of a studio request (spec 94a): the API sends it to the studio's live stream. */
  onStudioRequest?: ((userId: string, request: StudioRequest) => void) | undefined;
  /**
   * The connected AI that can paint a picture for this caller now (spec 95b), asked over MCP sampling. Absent or
   * null: make_texture and make_flipbook go on with the image key, then the free local drawing.
   */
  pictureMaker?: ((user: CurrentUser) => PictureMaker | null) | undefined;
  /** The MCP client behind a caller (its name from initialize), for "made by" on what it makes. */
  clientName?: ((user: CurrentUser) => string | null) | undefined;
  /** A picture being made for an effect (spec 95b): the API sends it to the studio's live stream. */
  onImageEvent?: ((userId: string, image: McpImageEvent) => void) | undefined;
};

/** The signed-in user. Until accounts exist this is always the local development user. */
export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  /** The studio tab a request came from (X-Studio-Tab); a version saved in it is that tab's own. Absent for the AI. */
  studioTab?: string | undefined;
  /** Who acts (spec 94a): an MCP client, or the in-app effect agent. A version saved by the request remembers it. */
  via?: 'mcp' | 'agent' | undefined;
  /** The MCP session the request came from, so a tool call is counted for the right client. */
  mcpSession?: string | undefined;
};

export const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/**
 * The project with this id if it belongs to the user; 404 otherwise (also for ids that are not UUIDs), so ids of
 * other users' rows do not leak.
 */
export async function ownedProject(
  deps: ToolDeps,
  user: CurrentUser,
  id: unknown,
  opts: { forWriting?: boolean } = {},
) {
  if (!isId(id)) throw notFound('Project');
  const [row] = await deps.db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, user.id)));
  if (!row) throw notFound('Project');
  if (opts.forWriting && row.archivedAt) {
    throw new ApiError(409, 'project_archived', 'This project is archived. Restore it to change it.');
  }
  return row;
}

/**
 * For AI assets: the effect they are made for, which must be an effect of the user in this project. Null when no
 * effect is named; 404 when the id does not fit.
 */
export async function effectInProject(deps: ToolDeps, user: CurrentUser, effectId: unknown, projectId: string): Promise<string | null> {
  if (effectId === undefined || effectId === null || effectId === '') return null;
  if (!isId(effectId)) throw notFound('Effect');
  const [row] = await deps.db
    .select({ id: effects.id })
    .from(effects)
    .where(and(eq(effects.id, effectId), eq(effects.ownerId, user.id), eq(effects.projectId, projectId), isNull(effects.deletedAt)));
  if (!row) throw notFound('Effect');
  return row.id;
}

export async function touchProject(deps: ToolDeps, projectId: string) {
  await deps.db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));
}

export { and, eq, isNull };
