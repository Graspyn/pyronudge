import type {
  PraiseInput,
  StudioFeedback,
  AdminGlobalAsset,
  AgentRun,
  ApiErrorBody,
  Asset,
  AssetKind,
  CharacterPatchInput,
  Effect,
  EffectAsset,
  EffectReferences,
  EffectVersion,
  GenerateImageInput,
  UserTextureInput,
  FoundAsset,
  GenerationJob,
  GlobalStatus,
  ModelCatalogue,
  ModelKind,
  Project,
  PutEffectReferencesInput,
  CueSheet,
  Character,
  Move,
  MoveAnalysis,
  JudgeModelVersion,
  JudgePair,
  JudgeScore,
  JudgePickInput,
  JudgeSettings,
  JudgeStatus,
  LibraryConsentInput,
  CandidateItem,
  ContributeDeleteResult,
  ContributePreview,
  ContributeSettingsInput,
  ContributeStatus,
  KnowledgeStatus,
  LibrarySavings,
  LibrarySettings,
  LibraryStats,
  MyGlobalAsset,
  RateEffectInput,
  StudioReportAnswer,
  StudioStateInput,
  OnboardingState,
  OnboardingPatch,
  SampleProject,
  KeyTest,
  AppVersion,
  McpPingResult,
  McpStatus,
  StudioRequest,
  KeyName,
  KeysStatus,
  KeyTestResult,
} from '@fx/shared';
// from the constants file, not the package index, so the first screen does not load zod and every schema
import { KEYS_WRITE_HEADER, STUDIO_SEQ_HEADER, STUDIO_TAB_HEADER } from '@fx/shared/constants';

/**
 * This page's tab id, sent with every request: a version saved from here is this tab's own, one saved elsewhere shows
 * as new (studio/presence.ts). A new one per page load, so a duplicated tab is a tab of its own.
 */
export const STUDIO_TAB: string = (() => {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
})();

/** The next number for STUDIO_SEQ_HEADER: the clock, but always more than the last one. */
let studioSeq = 0;
const nextStudioSeq = () => String((studioSeq = Math.max(Date.now(), studioSeq + 1)));

/** A hero exemplar in the gallery (GET /api/exemplars). */
export type ExemplarItem = {
  name: string;
  title: string;
  kind: string;
  /** realistic, stylized, or a style pack's id (anime, anime_manga, painterly, pixel, scifi_hologram, dark_fantasy) */
  style: string;
  role: string;
  move: string | null;
  palette: string;
  layers: number;
  peak: number;
  length: number | null;
  impact: number | null;
  card: string;
  clip: string;
  poster: string;
  /** ready: shipped or made; on_request: the server renders it when first asked (half a minute); unavailable: no clip */
  clipState: 'ready' | 'on_request' | 'unavailable';
};
export type ExemplarPalette = { name: string; description: string; colors: string[] };
/** A style pack an exemplar can be put in. */
export type StylePackItem = { id: string; title: string; description: string; base: 'stylized' | 'realistic'; palette: string };

/** GET /api/setup: the checks of `npm run doctor` (scripts/lib/setup-check.mjs); only the parts the app reads. */
export type SetupReport = {
  ready?: boolean;
  checks?: { id: string; title: string; ok: boolean; required: boolean; detail: string }[];
};

/** GET /api/agent. */
/** One sound of the starter library (GET /api/sound-library). */
export type StarterSound = { name: string; file: string; seconds: number; loop: boolean; description: string; tags: string[] };

export type AgentInfo = { available: boolean; model: string; limitUsdPerRun: number };

/** What a generated picture is for. Both are references: textures are made by the AI (spec 13). */
export type ImageUse = 'reference' | 'keyframe';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: string[] = [],
    /** On an unexpected server error: the key of the details in the server's log (spec 94d). */
    readonly ref?: string,
  ) {
    super(message);
  }
}

/** What the user reads when the server cannot be reached: what happened and what to do (spec 94d). */
export const OFFLINE_MESSAGE =
  "The app's server is not answering. Check that the terminal running npm run dev is still open (start it again if it stopped), then try again.";

function toError(status: number, body: unknown): ApiRequestError {
  const e = (body as Partial<ApiErrorBody> | null)?.error;
  if (e && typeof e.message === 'string') return new ApiRequestError(status, e.code ?? 'error', e.message, e.details ?? [], e.ref);
  // no JSON error: the dev server's proxy answers 502/504 when the API is down
  if (status === 502 || status === 503 || status === 504) return new ApiRequestError(status, 'offline', OFFLINE_MESSAGE);
  return new ApiRequestError(status, 'error', `The server answered with an unexpected status (${status}). Try again; if it keeps happening, restart the app.`);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set(STUDIO_TAB_HEADER, STUDIO_TAB);
  if (init.body !== undefined && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers });
  } catch {
    throw new ApiRequestError(0, 'offline', OFFLINE_MESSAGE);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // an HTML error page from a proxy: toError says what it means
  }
  if (!res.ok) throw toError(res.status, body);
  return body as T;
}

const json = (v: unknown) => JSON.stringify(v);

export const api = {
  projects: (includeArchived = false) =>
    request<{ items: Project[] }>(`/projects${includeArchived ? '?archived=true' : ''}`).then((r) => r.items),
  project: (id: string) => request<Project>(`/projects/${id}`),
  createProject: (name: string) => request<Project>('/projects', { method: 'POST', body: json({ name }) }),
  updateProject: (id: string, patch: { name?: string; archived?: boolean }) =>
    request<Project>(`/projects/${id}`, { method: 'PATCH', body: json(patch) }),

  /** The library: the user's references. */
  assets: (projectId: string, kind?: AssetKind) =>
    request<{ items: Asset[] }>(`/projects/${projectId}/assets${kind ? `?kind=${kind}` : ''}`).then((r) => r.items),
  /** What the AI made for an effect, with the layers (from 0) that use each. */
  /** The engine's sound cues of the latest version (spec 31); 503 when the server has no sound engine. */
  soundCues: (effectId: string) => request<CueSheet & { automatic: boolean }>(`/effects/${effectId}/sound-cues`),
  effectAssets: (effectId: string) => request<{ assets: EffectAsset[]; usedBy: Record<string, number[]> }>(`/effects/${effectId}/assets`),
  /** The AI assets of the whole project (spec 24), newest first; `query` matches description, tags and prompt. */
  projectAssets: (projectId: string, opts: { query?: string; kind?: AssetKind } = {}) => {
    const q = new URLSearchParams();
    if (opts.query) q.set('query', opts.query);
    if (opts.kind) q.set('kind', opts.kind);
    return request<{ items: FoundAsset[] }>(`/projects/${projectId}/ai-assets${q.size ? `?${q}` : ''}`).then((r) => r.items);
  },
  references: (effectId: string) => request<EffectReferences>(`/effects/${effectId}/references`),
  putReferences: (effectId: string, input: PutEffectReferencesInput) =>
    request<EffectReferences>(`/effects/${effectId}/references`, { method: 'PUT', body: json(input) }),
  generateImage: (projectId: string, prompt: string, use: ImageUse, model?: string) =>
    request<Asset>(`/projects/${projectId}/assets/generate`, { method: 'POST', body: json({ prompt, use, model }) }),
  deleteAsset: (id: string) => request<{ id: string }>(`/assets/${id}`, { method: 'DELETE' }),
  /** A character's bone mapping and animation events (docs/fxgraph-0.2.md, section 7). */
  setCharacter: (id: string, patch: CharacterPatchInput) =>
    request<Asset>(`/assets/${id}/character`, { method: 'PATCH', body: json(patch) }),
  assetFileUrl: (id: string) => `/api/assets/${id}/file`,
  /** The starter sound library (engine/sfx): one free sound per cue type, placed as `lib:<name>`. */
  soundLibrary: () => request<{ items: StarterSound[] }>('/sound-library'),
  soundLibraryUrl: (name: string) => `/api/sound-library/${encodeURIComponent(name)}.wav`,
  assetThumbUrl: (id: string) => `/api/assets/${id}/thumb`,
  assetPreviewUrl: (id: string) => `/api/assets/${id}/preview`,

  models: (kind: ModelKind) => request<ModelCatalogue>(`/models?kind=${kind}`),
  budget: () => request<{ spentUsd: number; limitUsd: number; currency: string }>('/generation/budget'),
  /** Pictures and sounds answer the new asset; videos a job to follow with `job`. */
  generate: (projectId: string, input: GenerateImageInput) =>
    request<Asset | GenerationJob>(`/projects/${projectId}/assets/generate`, { method: 'POST', body: json(input) }),
  job: (id: string) => request<GenerationJob>(`/jobs/${id}`),
  /** A texture for the open effect, made like the AI's make_texture; `notes` says what is still not right. */
  makeTexture: (projectId: string, effectId: string, input: UserTextureInput) =>
    request<Asset & { notes?: string[] }>(`/projects/${projectId}/effects/${effectId}/textures`, { method: 'POST', body: json(input) }),

  /** The effect agent (spec 14): whether it is set up, a run (a job), its cancel. */
  agent: () => request<AgentInfo>('/agent'),
  generateEffect: (effectId: string, task?: string, feedback?: StudioFeedback) =>
    request<AgentRun>(`/effects/${effectId}/generate`, { method: 'POST', body: json({ ...(task ? { task } : {}), ...(feedback ? { feedback } : {}) }) }),
  agentRun: (id: string) => request<AgentRun>(`/jobs/${id}`),
  agentRuns: (effectId: string) => request<{ items: AgentRun[] }>(`/effects/${effectId}/runs`).then((r) => r.items),
  cancelJob: (id: string) => request<AgentRun>(`/jobs/${id}/cancel`, { method: 'POST' }),
  /** The steps of a run as they come: GET /api/jobs/:id/events (server-sent events). */
  jobEventsUrl: (id: string) => `/api/jobs/${id}/events`,

  /** MCP in the studio (spec 94a): who is connected, live at mcpStreamUrl; a ping round trip; studio requests. */
  mcpStatus: () => request<McpStatus>('/mcp/status'),
  mcpStreamUrl: '/api/mcp/stream',
  mcpPing: () => request<McpPingResult>('/mcp/ping', { method: 'POST' }),
  /** Asks the connected clients again whether they make pictures (spec 95b). */
  mcpRecheckImages: () => request<McpStatus>('/mcp/images/recheck', { method: 'POST' }),
  /** Settings > Keys (spec 95a): whether each key is set and from where; never the key itself. */
  keys: () => request<KeysStatus>('/settings/keys'),
  setKey: (name: KeyName, value: string) =>
    request<KeysStatus>(`/settings/keys/${name}`, { method: 'PUT', body: json({ value }), headers: { [KEYS_WRITE_HEADER]: '1' } }),
  removeKey: (name: KeyName) => request<KeysStatus>(`/settings/keys/${name}`, { method: 'DELETE', headers: { [KEYS_WRITE_HEADER]: '1' } }),
  checkKey: (name: KeyName) => request<KeyTestResult>(`/settings/keys/${name}/test`, { method: 'POST', headers: { [KEYS_WRITE_HEADER]: '1' } }),
  /** A new MCP token: saved, and shown this once. */
  makeMcpToken: () =>
    request<{ token: string; status: KeysStatus }>('/settings/keys/mcpToken/generate', { method: 'POST', headers: { [KEYS_WRITE_HEADER]: '1' } }),
  studioRequests: (effectId: string) =>
    request<{ items: StudioRequest[] }>(`/effects/${effectId}/requests`).then((r) => r.items),
  sendStudioRequest: (effectId: string, text: string, baseVersion?: number, feedback?: StudioFeedback) =>
    request<StudioRequest>(`/effects/${effectId}/requests`, {
      method: 'POST',
      body: json({ text, ...(baseVersion !== undefined ? { baseVersion } : {}), ...(feedback ? { feedback } : {}) }),
    }),
  /** Praise only (spec 97a): nothing goes to the AI; recorded when the user shares what they make. */
  leavePraise: (effectId: string, input: PraiseInput) =>
    request<{ queued: number }>(`/effects/${effectId}/feedback`, { method: 'POST', body: json(input) }),
  cancelStudioRequest: (id: string) => request<StudioRequest>(`/requests/${id}/cancel`, { method: 'POST' }),
  jobs: (projectId: string) => request<{ items: GenerationJob[] }>(`/projects/${projectId}/jobs`).then((r) => r.items),

  /** The characters of a project (spec 50): the humanoid and "none" first, then uploaded ones. */
  characters: (projectId: string) => request<{ items: Character[] }>(`/projects/${projectId}/characters`).then((r) => r.items),
  character: (id: string) => request<Character & { moves: Move[] }>(`/characters/${id}`),
  /** The turntable picture of an uploaded character (8 views side by side); the humanoid's ships with the app. */
  characterTurntableUrl: (id: string) => `/api/characters/${id}/turntable`,
  /** The measured motion of a move, with the anchors' tracks over the whole move when `tracks` is set. */
  moveAnalysis: (id: string, tracks = false) =>
    request<{ move: Move; character: { id: string; name: string; source: string }; analysis: MoveAnalysis | null }>(
      `/moves/${id}/analysis${tracks ? '?tracks=true' : ''}`,
    ),
  /** Event times set by hand: they win over the measurement; null takes one back. */
  setMoveEvents: (id: string, events: Record<string, number | null>) =>
    request<Move>(`/moves/${id}/events`, { method: 'PATCH', body: json({ events }) }),

  effects: (projectId: string) => request<{ items: Effect[] }>(`/projects/${projectId}/effects`).then((r) => r.items),
  effect: (id: string) => request<Effect>(`/effects/${id}`),
  /** What this tab shows, for get_open_effect; the answer names the newest saved version of the effect. */
  reportStudio: (tab: string, state: StudioStateInput) =>
    request<StudioReportAnswer>(`/studio/tabs/${tab}`, { method: 'PUT', body: json(state), headers: { [STUDIO_SEQ_HEADER]: nextStudioSeq() } }),
  /** The tab closes: keepalive, so it still goes out while the page unloads. */
  closeStudio: (tab: string) => {
    void fetch(`/api/studio/tabs/${tab}`, {
      method: 'DELETE',
      keepalive: true,
      headers: { [STUDIO_TAB_HEADER]: tab, [STUDIO_SEQ_HEADER]: nextStudioSeq() },
    }).catch(() => undefined);
  },
  latestVersion: (effectId: string) => request<EffectVersion>(`/effects/${effectId}/versions/latest`),
  versions: (effectId: string) =>
    request<{ items: EffectVersion[] }>(`/effects/${effectId}/versions`).then((r) => r.items),
  version: (effectId: string, number: number) => request<EffectVersion>(`/effects/${effectId}/versions/${number}`),
  createVersion: (effectId: string, graph: unknown, note = '') =>
    request<EffectVersion>(`/effects/${effectId}/versions`, { method: 'POST', body: json({ graph, note }) }),
  createEffect: (projectId: string, input: { name: string; description?: string; target?: string; moveId?: string }) =>
    request<{ effect: Effect; version: EffectVersion }>(`/projects/${projectId}/effects`, { method: 'POST', body: json(input) }),
  renameEffect: (id: string, name: string) => request<Effect>(`/effects/${id}`, { method: 'PATCH', body: json({ name }) }),
  duplicateEffect: (id: string) => request<{ effect: Effect; version: EffectVersion }>(`/effects/${id}/duplicate`, { method: 'POST' }),
  /** "Use on another character" (spec 50): a new effect on that move; `warnings` names anchors it has no bone for. */
  retargetEffect: (id: string, moveId: string) =>
    request<{ effect: Effect; version: EffectVersion; warnings: string[] }>(`/effects/${id}/retarget`, {
      method: 'POST',
      body: json({ moveId }),
    }),
  /** The hero exemplars (spec 80a) with their clips, and the palettes they can be played in. */
  exemplars: () => request<{ items: ExemplarItem[]; palettes: ExemplarPalette[]; stylePacks: StylePackItem[] }>('/exemplars'),
  /** A new effect from an exemplar, in a palette, set up on a move; `warnings` names anchors the character lacks. */
  createFromExemplar: (
    projectId: string,
    input: { exemplar: string; name?: string; description?: string; palette?: string; moveId?: string; stylePack?: string },
  ) =>
    request<{ effect: Effect; version: EffectVersion; warnings: string[] }>(`/projects/${projectId}/effects/from-exemplar`, {
      method: 'POST',
      body: json(input),
    }),
  /** An exemplar as the effect's next version (older versions stay). */
  useExemplar: (effectId: string, input: { exemplar: string; palette?: string; moveId?: string; stylePack?: string }) =>
    request<{ version: EffectVersion; effect: Effect; warnings: string[] }>(`/effects/${effectId}/exemplar`, {
      method: 'POST',
      body: json(input),
    }),
  deleteEffect: (id: string) => request<{ id: string }>(`/effects/${id}`, { method: 'DELETE' }),
  /** Download link of a version's graph file (spec 60: a download counts as a weak "good" for the judge). */
  exportUrl: (id: string, version?: number) => `/api/effects/${id}/export${version ? `?version=${version}` : ''}`,
  /** Thumbs or 1 to 5 on a version, and "not what I asked for" (spec 60). */
  rateEffect: (id: string, input: RateEffectInput) =>
    request<{ version: number; stored: boolean }>(`/effects/${id}/rating`, { method: 'POST', body: json(input) }),

  /** The judge model (spec 60): the user's switch and the admins' rating page. */
  judgeSettings: () => request<JudgeSettings>('/me/judge'),
  setJudgeSettings: (patch: Partial<JudgeSettings>) => request<JudgeSettings>('/me/judge', { method: 'PATCH', body: json(patch) }),
  judgeStatus: () => request<JudgeStatus>('/judge/status'),
  /** The next pair to rate; with `bar` (a look) two exemplars of that look, to calibrate the bar (spec 92e). */
  judgePair: (exclude: string[] = [], bar?: string | null) => {
    const q = [exclude.length ? `exclude=${exclude.join(',')}` : '', bar ? `bar=${encodeURIComponent(bar)}` : ''].filter(Boolean).join('&');
    return request<{ pair: JudgePair }>(`/judge/pair${q ? `?${q}` : ''}`).then((r) => r.pair);
  },
  /** The bar's north stars and weights from the admins' picks between exemplars (spec 92e). */
  judgeCalibrateBar: () => request<{ at: string; report: string[] }>('/judge/calibrate-bar', { method: 'POST' }),
  /** Now and then in the studio: two of the effect's versions to compare, or null (spec 60, active learning). */
  studioJudgePair: (effectId: string) => request<{ pair: JudgePair }>(`/effects/${effectId}/judge-pair`).then((r) => r.pair),
  judgePick: (input: JudgePickInput) => request<{ stored: boolean }>('/judge/picks', { method: 'POST', body: json(input) }),
  judgeTrain: () => request<JudgeModelVersion>('/judge/train', { method: 'POST' }),
  judgeRollback: (version?: number) =>
    request<JudgeModelVersion>('/judge/rollback', { method: 'POST', body: json(version ? { version } : {}) }),
  /** score_render: the judge's scores of a version (default the latest) next to the rule scorer's. */
  scoreRender: (effectId: string, version?: number) => request<JudgeScore>(`/effects/${effectId}/score${version ? `?version=${version}` : ''}`),
  judgeImportEffects: () => request<{ effects: number; samples: number; queued: number }>('/judge/import-effects', { method: 'POST' }),
  judgeImportBench: () => request<{ imported: number; reports: number }>('/judge/import-bench', { method: 'POST' }),

  /** Contributions (spec 94c): the switch, what would be sent, sending now and deleting what was sent. */
  contributeStatus: () => request<ContributeStatus>('/me/contribute'),
  setContribute: (input: ContributeSettingsInput) => request<ContributeStatus>('/me/contribute', { method: 'PATCH', body: json(input) }),
  contributePreview: () => request<ContributePreview>('/me/contribute/preview'),
  contributeSend: () =>
    request<{ sent: number; bundles: number; error: string | null; status: ContributeStatus }>('/me/contribute/send', { method: 'POST' }),
  contributeDelete: () => request<ContributeDeleteResult>('/me/contribute/data', { method: 'DELETE' }),
  /** The knowledge pack (spec 94c): status, the switch, "check now"; the exemplar review for admins. */
  knowledgeStatus: () => request<KnowledgeStatus>('/knowledge'),
  setKnowledge: (check: boolean) => request<KnowledgeStatus>('/knowledge', { method: 'PATCH', body: json({ check }) }),
  knowledgeCheck: () => request<KnowledgeStatus>('/knowledge/check', { method: 'POST' }),
  knowledgeCandidates: () => request<{ items: CandidateItem[]; decisionsFile: string }>('/knowledge/candidates'),
  decideCandidate: (id: string, decision: 'approve' | 'reject') =>
    request<CandidateItem>(`/knowledge/candidates/${id}`, { method: 'POST', body: json({ decision }) }),
  openCandidate: (id: string) => request<{ projectId: string; effectId: string }>(`/knowledge/candidates/${id}/open`, { method: 'POST' }),

  /** The shared asset library: the user's switch and terms, their contributions, withdrawing, keep private. */
  librarySettings: () => request<LibrarySettings>('/me/library'),
  setLibrarySettings: (input: LibraryConsentInput) =>
    request<LibrarySettings>('/me/library', { method: 'PATCH', body: json(input) }),
  myLibraryAssets: () => request<{ items: MyGlobalAsset[] }>('/me/library/assets').then((r) => r.items),
  withdrawLibraryAsset: (id: string) => request<unknown>(`/me/library/assets/${id}`, { method: 'DELETE' }),
  /** What reuse saved: this user's, and everyone's as counts only. */
  librarySavings: () => request<LibrarySavings>('/me/library/savings'),
  libraryStats: () => request<LibraryStats>('/library/stats'),
  withdrawAllLibraryAssets: () => request<{ withdrawn: number }>('/me/library/assets', { method: 'DELETE' }),
  setKeepPrivate: (assetId: string, priv: boolean) =>
    request<{ id: string; keepPrivate: boolean }>(`/assets/${assetId}/private`, { method: 'PATCH', body: json({ private: priv }) }),
  /** Admins only (403 otherwise): the review list, held entries first, and approve or remove. */
  adminLibrary: (status?: GlobalStatus) =>
    request<{ items: AdminGlobalAsset[] }>(`/admin/library${status ? `?status=${status}` : ''}`).then((r) => r.items),
  adminReviewLibrary: (id: string, action: 'approve' | 'remove') =>
    request<unknown>(`/admin/library/${id}`, { method: 'PATCH', body: json({ action }) }),
  /** Undo of deleteEffect (spec 94d). */
  restoreEffect: (id: string) => request<Effect>(`/effects/${id}/restore`, { method: 'POST' }),

  /** First run (spec 94d): the user's progress, the sample project, the key test, the version check. */
  onboarding: () => request<OnboardingState>('/me/onboarding'),
  setOnboarding: (patch: OnboardingPatch) => request<OnboardingState>('/me/onboarding', { method: 'PATCH', body: json(patch) }),
  sampleProject: () => request<SampleProject>('/onboarding/sample-project', { method: 'POST' }),
  testKey: () => request<KeyTest>('/onboarding/test-key', { method: 'POST' }),
  appVersion: () => request<AppVersion>('/app/version'),
  /** What `npm run doctor` checks (Godot, the player build, keys), as JSON. Takes a few seconds. */
  setupCheck: () => request<SetupReport>('/setup'),

  importEffect: (projectId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return request<{ effect: Effect; version: EffectVersion }>(`/projects/${projectId}/effects/import`, {
      method: 'POST',
      body: form,
    });
  },
};

export type UploadedAsset = Asset & { duplicate: boolean };

/** Uploads one file with progress (fetch cannot report upload progress, XMLHttpRequest can). */
export function uploadAsset(
  projectId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  kind?: AssetKind,
): Promise<UploadedAsset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/projects/${projectId}/assets${kind ? `?kind=${kind}` : ''}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as UploadedAsset);
      else reject(toError(xhr.status, xhr.response));
    };
    xhr.onerror = () => reject(new ApiRequestError(0, 'offline', 'The upload was interrupted.'));
    xhr.onabort = () => reject(new ApiRequestError(0, 'aborted', 'Upload cancelled.'));
    signal?.addEventListener('abort', () => xhr.abort());
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

/** The message to show for a failed request or action: always says what happened and, where it can, what to do. */
export const errorMessage = (err: unknown): string =>
  err instanceof Error && err.message
    ? err.message
    : 'That did not work, and the app got no reason for it. Try again; if it keeps happening, reload the page.';
