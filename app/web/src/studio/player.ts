// The live preview. The only module that talks to the player iframe (the Godot web build served from /player/,
// see docs/browser-player-test.md). Everything else uses the FxPlayer interface, and tests use MockPlayer.

import { assetCharactersOf, assetUsesOf, libraryTexturesOf, withPreviewStage, type CharacterPlayerOptions, type FxGraph } from '@fx/shared';
import { fetchCharacter, type CharacterPlayer, type CharacterReport } from '../player-characters';
import { clampCamera, DEFAULT_CAMERA, viewCamera, type CameraState, type CameraView } from './camera';

export type PlayerStatus = 'loading' | 'ready' | 'missing' | 'failed';

export type PlayerState = {
  status: PlayerStatus;
  /** Download progress 0..1 while loading. */
  progress: number;
  /** Error the player reported for the last load ("" when none). */
  error: string;
  fps: number;
  firstFrameMs: number | null;
  loads: number;
  /** The player build is older than engine/ (hash in build-info.json differs or is missing) or lacks camera calls. */
  outdated: boolean;
  /** The build lacks the camera calls (made before the free camera): the camera controls stay off. */
  noCamera: boolean;
  /** The effect's own camera track plays instead of the free camera (the viewer picked "Effect camera"). */
  effectCamera: boolean;
};

/** Lines and dots drawn over the stage in effect space (the character page: the weapon tip's arc, the events). */
export type PlayerGuide = {
  lines?: { points: [number, number, number][]; color: string }[];
  markers?: { p: [number, number, number]; color: string }[];
};

export interface FxPlayer {
  load(graph: FxGraph): void;
  restart(): void;
  /** Holds the effect at `seconds` until play() or restart(). */
  seek(seconds: number): void;
  play(): void;
  getState(): PlayerState;
  /** Time in the effect, in seconds. Estimated from the calls made, as the player does not report it yet. */
  currentTime(length: number): number;
  isHeld(): boolean;
  /** The free camera. The player keeps it across graph loads, restarts, seeks and plays. */
  getCamera(): CameraState;
  /** Missing fields keep their value; values are clamped to the limits. */
  setCamera(patch: Partial<CameraState>): void;
  setView(view: CameraView): void;
  /** The player can frame the stage (`setView('fit')`). False for a player build that predates it: `fit` then does nothing. */
  canFit(): boolean;
  /** Back to the game view. */
  resetCamera(): void;
  /** The player can play the graph's `camera` track. False for a player build that predates it. */
  canEffectCamera(): boolean;
  /**
   * Plays the graph's camera track instead of the free camera (off by default). Any move of the free camera turns it
   * off again; the free camera comes back as it was. The state is `effectCamera` in getState().
   */
  setEffectCamera(on: boolean): void;
  /** The camera changed: `user` when moved in the viewport, `api` after a call above. Returns the unsubscribe function. */
  onCamera(listener: (camera: CameraState, source: 'user' | 'api') => void): () => void;
  subscribe(listener: () => void): () => void;
  /**
   * Gives the player a user character (`asset:<id>`). Null when the player build has no characters yet: the stage then
   * shows the default figure, as it does for a character it does not know.
   */
  addCharacter(id: string, glb: ArrayBuffer, options: CharacterPlayerOptions): CharacterReport | null;
  /** The characters the player was given, with what it found (anchors, warnings) or why it could not load one. */
  characters(): Record<string, CharacterReport>;
  /** Draws guides over the stage until replaced; null clears them. A player build without guides ignores it. */
  setGuide(guide: PlayerGuide | null): void;
}

/** Fields of the player state that change all the time while an effect plays. */
const RESTLESS = new Set<keyof PlayerState>(['fps', 'firstFrameMs']);

/** Pause between two loops in the player (`LOOP_GAP` in engine/player.gd). */
export const LOOP_GAP = 0.4;

/** Keeps the time of the effect from the calls made: playing since a moment, or held at a time. */
export class PlayClock {
  private startedAt: number;
  private heldAt: number | null = null;
  constructor(private readonly now: () => number = () => performance.now()) {
    this.startedAt = now();
  }
  restart() {
    this.startedAt = this.now();
    this.heldAt = null;
  }
  hold(t: number) {
    this.heldAt = Math.max(0, t);
  }
  play() {
    if (this.heldAt === null) return;
    this.startedAt = this.now() - this.heldAt * 1000;
    this.heldAt = null;
  }
  get held() {
    return this.heldAt !== null;
  }
  time(length: number): number {
    if (this.heldAt !== null) return Math.min(this.heldAt, length);
    const t = (this.now() - this.startedAt) / 1000;
    const loop = length + LOOP_GAP;
    const inLoop = loop > 0 ? t % loop : 0;
    return Math.min(inLoop, length);
  }
}

abstract class BasePlayer implements FxPlayer {
  protected state: PlayerState = {
    status: 'loading',
    progress: 0,
    error: '',
    fps: 0,
    firstFrameMs: null,
    loads: 0,
    outdated: false,
    noCamera: false,
    effectCamera: false,
  };
  /** The state as of the last change to a field other than RESTLESS ones (see getCalmState). */
  protected calm: PlayerState = this.state;
  protected clock = new PlayClock();
  private listeners = new Set<() => void>();
  protected camera: CameraState = DEFAULT_CAMERA;
  private cameraListeners = new Set<(c: CameraState, source: 'user' | 'api') => void>();

  abstract load(graph: FxGraph): void;
  abstract restart(): void;
  abstract seek(seconds: number): void;
  abstract play(): void;
  abstract addCharacter(id: string, glb: ArrayBuffer, options: CharacterPlayerOptions): CharacterReport | null;
  abstract characters(): Record<string, CharacterReport>;
  abstract setGuide(guide: PlayerGuide | null): void;

  getState() {
    return this.state;
  }
  /**
   * The state, renewed only when a field other than `fps` and `firstFrameMs` changes. The player reports its frame
   * rate ten times a second; pages that keep this state instead of getState() do not re-render as often.
   */
  getCalmState() {
    return this.calm;
  }
  currentTime(length: number) {
    return this.clock.time(length);
  }
  isHeld() {
    return this.clock.held;
  }
  abstract setCamera(patch: Partial<CameraState>): void;
  abstract setView(view: CameraView): void;
  abstract resetCamera(): void;
  abstract canFit(): boolean;
  abstract canEffectCamera(): boolean;
  abstract setEffectCamera(on: boolean): void;
  getCamera() {
    return this.camera;
  }
  onCamera(listener: (c: CameraState, source: 'user' | 'api') => void) {
    this.cameraListeners.add(listener);
    return () => {
      this.cameraListeners.delete(listener);
    };
  }
  /** Keeps `next` as the camera (the same object when nothing changed) and tells the listeners. */
  protected takeCamera(next: CameraState, source: 'user' | 'api') {
    const same = JSON.stringify(next) === JSON.stringify(this.camera);
    if (same && source === 'api') return;
    if (!same) this.camera = next;
    for (const l of this.cameraListeners) l(this.camera, source);
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  protected setState(patch: Partial<PlayerState>) {
    const next = { ...this.state, ...patch };
    if ((Object.keys(patch) as (keyof PlayerState)[]).every((k) => next[k] === this.state[k])) return;
    this.state = next;
    if ((Object.keys(next) as (keyof PlayerState)[]).some((k) => !RESTLESS.has(k) && next[k] !== this.calm[k])) this.calm = next;
    for (const l of this.listeners) l();
  }
}

export type PlayerCall =
  | { fn: 'load'; graph: FxGraph }
  | { fn: 'restart' }
  | { fn: 'seek'; seconds: number }
  | { fn: 'play' }
  | { fn: 'setCamera'; patch: Partial<CameraState> }
  | { fn: 'setView'; view: CameraView }
  | { fn: 'resetCamera' }
  | { fn: 'setEffectCamera'; on: boolean }
  | { fn: 'addCharacter'; id: string; options: CharacterPlayerOptions }
  | { fn: 'setGuide'; guide: PlayerGuide | null };

/** Records every call. Used in unit tests and when the player build is missing. */
export class MockPlayer extends BasePlayer {
  readonly calls: PlayerCall[] = [];
  constructor(status: PlayerStatus = 'ready', now?: () => number) {
    super();
    this.state = { ...this.state, status, progress: status === 'ready' ? 1 : 0 };
    this.calm = this.state;
    if (now) this.clock = new PlayClock(now);
  }
  load(graph: FxGraph) {
    this.calls.push({ fn: 'load', graph });
    this.clock.restart();
    this.setState({ loads: this.state.loads + 1 });
  }
  restart() {
    this.calls.push({ fn: 'restart' });
    this.clock.restart();
  }
  seek(seconds: number) {
    this.calls.push({ fn: 'seek', seconds });
    this.clock.hold(seconds);
  }
  play() {
    this.calls.push({ fn: 'play' });
    this.clock.play();
  }
  setCamera(patch: Partial<CameraState>) {
    this.calls.push({ fn: 'setCamera', patch });
    this.setState({ effectCamera: false });
    this.takeCamera(clampCamera(patch, this.camera), 'api');
  }
  setView(view: CameraView) {
    this.calls.push({ fn: 'setView', view });
    this.setState({ effectCamera: false });
    this.takeCamera(viewCamera(view, this.camera), 'api');
  }
  canEffectCamera() {
    return true;
  }
  setEffectCamera(on: boolean) {
    this.calls.push({ fn: 'setEffectCamera', on });
    this.setState({ effectCamera: on });
  }
  private added: Record<string, CharacterReport> = {};
  addCharacter(id: string, _glb: ArrayBuffer, options: CharacterPlayerOptions) {
    this.calls.push({ fn: 'addCharacter', id, options });
    const key = id.startsWith('asset:') ? id : `asset:${id}`;
    const report: CharacterReport = { id: key, ok: true, animations: Object.keys(options.loop), bones: 0, height: 0, anchors: { ...options.mapping }, warnings: [] };
    this.added[key] = report;
    return report;
  }
  characters() {
    return { ...this.added };
  }
  canFit() {
    return true;
  }
  setGuide(guide: PlayerGuide | null) {
    this.calls.push({ fn: 'setGuide', guide });
  }
  resetCamera() {
    this.calls.push({ fn: 'resetCamera' });
    this.setState({ effectCamera: false });
    this.takeCamera(DEFAULT_CAMERA, 'api');
  }
  /** Test helper: the user moved the camera in the viewport. */
  userMove(patch: Partial<CameraState>) {
    this.setState({ effectCamera: false });
    this.takeCamera(clampCamera(patch, this.camera), 'user');
  }
  get loads() {
    return this.calls.filter((c) => c.fn === 'load').length;
  }
}

/** What the player build puts on its window (engine/player.gd, `_setup_js`). */
type PlayerWindowApi = CharacterPlayer & {
  load(json: string): void;
  restart(): void;
  seek(seconds: number): void;
  play(): void;
  // The camera calls are missing in a player build made before the free camera existed.
  getCamera?(): unknown;
  setCamera?(camera: Partial<CameraState>): void;
  setView?(view: CameraView): void;
  /** Missing in a player build made before the character page. */
  setGuide?(guide: PlayerGuide): void;
  /** Project and library textures by name (engine/player.gd); the engine looks them up before its own. */
  addTexture?(name: string, png: Uint8Array): void;
  /** Shader code and meshes by name (spec 92d); missing in older builds. */
  addCode?(name: string, code: string): void;
  addMesh?(name: string, glb: Uint8Array): void;
  resetCamera?(): void;
  /** True in a player build that can frame the stage; older builds would take `fit` for the game view. */
  canFit?: boolean;
  // The effect camera (work package 33) is missing in older builds.
  setEffectCamera?(on: boolean): void;
  effectCamera?: boolean;
  hasEffectCamera?: boolean;
  ready?: boolean;
  error?: string;
  fps?: number;
  firstFrameMs?: number;
  loads?: number;
  /** build-info.json of the build (written by engine/tools/export_web.sh); absent in builds made before it existed. */
  buildInfo?: { engineHash?: string; godotVersion?: string; date?: string };
};

/** Hash of engine/ as the API's setup check sees it (GET /api/setup); null when it cannot be asked. */
async function expectedEngineHash(): Promise<string | null> {
  try {
    const res = await fetch('/api/setup');
    if (!res.ok) return null;
    const body = (await res.json()) as { engineHash?: string };
    return body.engineHash || null;
  } catch {
    return null;
  }
}

export const PLAYER_URL = '/player/player.html';

/**
 * The Godot web build in an iframe. The iframe is created once per browser tab and lives in <body>, positioned over
 * the viewport, so moving between effects or resizing panels never reloads it (moving an iframe in the DOM would).
 */
export class IframePlayer extends BasePlayer {
  readonly iframe: HTMLIFrameElement;
  private pending: string | null = null;
  private poll: number | undefined;
  private observer: ResizeObserver | null = null;
  private hooked: Window | null = null;
  private host: HTMLElement | null = null;
  private fill = false;
  /** characters asked for by the graphs loaded so far: asset id -> loading (or loaded) */
  private wanted = new Map<string, Promise<void>>();
  /** Library textures (lib_..., spec 80a) handed to the player, so a build made before them still draws them. */
  private libTextures = new Set<string>();
  /** Shader code and meshes the AI made (spec 92d) that the player was given already, by name. */
  private madeFiles = new Set<string>();
  private waiting: [string, ArrayBuffer, CharacterPlayerOptions][] = [];

  constructor(private readonly url = PLAYER_URL) {
    super();
    const f = document.createElement('iframe');
    f.title = 'Effect preview';
    f.tabIndex = -1;
    f.setAttribute('data-testid', 'player-frame');
    Object.assign(f.style, {
      position: 'fixed',
      border: '0',
      left: '0',
      top: '0',
      width: '0',
      height: '0',
      visibility: 'hidden',
      // the mouse works the camera inside the canvas (pointer events are switched on in place()); keys stay with the
      // studio (see hook())
      pointerEvents: 'none',
      zIndex: '1',
      background: 'transparent',
    } satisfies Partial<CSSStyleDeclaration>);
    this.iframe = f;
    void this.start();
  }

  private api(): PlayerWindowApi | null {
    try {
      const w = this.iframe.contentWindow as (Window & { fxPlayer?: PlayerWindowApi }) | null;
      return w?.fxPlayer ?? null;
    } catch {
      return null;
    }
  }

  private async start() {
    try {
      const res = await fetch(this.url.replace(/player\.html$/, 'player.js'), { method: 'HEAD' });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || type.includes('text/html')) {
        this.setState({ status: 'missing' });
        return;
      }
    } catch {
      this.setState({ status: 'missing' });
      return;
    }
    this.iframe.src = this.url;
    document.body.appendChild(this.iframe);
    this.poll = window.setInterval(() => this.tick(), 100);
  }

  private tick() {
    const api = this.api();
    if (this.state.status === 'loading') {
      if (api?.ready) {
        this.setState({ status: 'ready', progress: 1, outdated: typeof api.getCamera !== 'function', noCamera: typeof api.getCamera !== 'function' });
        void this.checkBuild();
        this.hook();
        this.place();
        for (const [id, glb, options] of this.waiting.splice(0)) this.addCharacter(id, glb, options);
        if (this.guide) api.setGuide?.(this.guide);
        if (this.pending !== null) {
          const json = this.pending;
          this.pending = null;
          this.send(json);
        }
      } else {
        try {
          const bar = this.iframe.contentDocument?.getElementById('status-progress') as HTMLProgressElement | null;
          if (bar && bar.max > 0 && bar.value > 0) this.setState({ progress: Math.min(0.99, bar.value / bar.max) });
          const notice = this.iframe.contentDocument?.getElementById('status-notice');
          if (notice && notice.textContent && notice.offsetParent !== null) {
            this.setState({ status: 'failed', error: notice.textContent.trim() });
          }
        } catch {
          // not readable yet
        }
      }
      return;
    }
    if (!api) return;
    // the host can move or settle without a resize the observer sees (panels around it, a page that is still laying
    // out): keep the player over it. Cheap when nothing moved (place() writes only what changed).
    this.place();
    this.setState({
      error: String(api.error ?? ''),
      fps: Number(api.fps ?? 0),
      firstFrameMs: typeof api.firstFrameMs === 'number' ? api.firstFrameMs : null,
      loads: Number(api.loads ?? 0),
      effectCamera: api.effectCamera === true,
    });
  }

  /**
   * Compares the hash of the player build (build-info.json, shown by the player as fxPlayer.buildInfo) with the hash of
   * engine/ from the API. A build without build-info.json is older than the feature and counts as outdated. Without an
   * answer from the API nothing changes (the camera-call check stays).
   */
  private async checkBuild() {
    const expected = await expectedEngineHash();
    if (!expected) return;
    // the player fetches build-info.json after it is ready
    for (let i = 0; i < 30 && !this.api()?.buildInfo; i++) await new Promise((r) => setTimeout(r, 100));
    const actual = this.api()?.buildInfo?.engineHash;
    if (this.state.status === 'ready') this.setState({ outdated: this.state.outdated || actual !== expected });
  }

  private send(json: string) {
    const api = this.api();
    if (!api || this.state.status !== 'ready') {
      this.pending = json;
      return;
    }
    api.load(json);
    this.clock.restart();
  }

  load(graph: FxGraph) {
    this.send(JSON.stringify(withPreviewStage(graph)));
    // user characters come after the graph: until they are in, the stage shows the default figures, then the player
    // restarts the effect with them
    for (const id of assetCharactersOf(graph)) {
      if (this.wanted.has(id)) continue;
      const loading = fetchCharacter(id)
        .then(({ glb, options }) => void this.addCharacter(id, glb, options))
        .catch(() => void this.wanted.delete(id));
      this.wanted.set(id, loading);
    }
    this.addLibraryTextures(graph);
    this.addMadeFiles(graph);
  }
  /**
   * Gives the player the shader code (`code`) and meshes (`glb`) the AI made for the project that a graph names
   * (spec 92d), then loads the graph again so the layers pick them up. A build without addCode or addMesh, or a file
   * that cannot be loaded, leaves the layer to draw its plain stack or nothing.
   */
  private addMadeFiles(graph: FxGraph) {
    const wanted = [...assetUsesOf(graph)].flatMap(([id, uses]) =>
      [...uses].filter((u) => u === 'code' || u === 'mesh').map((u) => ({ id, use: u, name: `asset:${id}` })),
    ).filter((w) => !this.madeFiles.has(`${w.use}:${w.name}`));
    if (wanted.length === 0) return;
    for (const w of wanted) this.madeFiles.add(`${w.use}:${w.name}`);
    void Promise.all(
      wanted.map(async (w) => {
        const res = await fetch(`/api/assets/${w.id}/file`).catch(() => null);
        if (!res?.ok) return false;
        const api = this.api();
        if (w.use === 'code') {
          if (!api || typeof api.addCode !== 'function') return false;
          api.addCode(w.name, await res.text());
          return true;
        }
        if (!api || typeof api.addMesh !== 'function') return false;
        const glb = await res.arrayBuffer();
        const Bytes = (this.iframe.contentWindow as (Window & { Uint8Array?: Uint8ArrayConstructor }) | null)?.Uint8Array ?? Uint8Array;
        const bytes = new Bytes(glb.byteLength);
        bytes.set(new Uint8Array(glb));
        api.addMesh(w.name, bytes);
        return true;
      }),
    ).then((added) => {
      if (added.some(Boolean) && this.state.status === 'ready') this.send(JSON.stringify(graph));
    });
  }
  /**
   * Gives the player the library textures a graph names that it was not given yet, then loads the graph again so the
   * layers pick them up. A build that has them already draws the same picture; a missing file is left to the player.
   */
  private addLibraryTextures(graph: FxGraph) {
    const names = libraryTexturesOf(graph).filter((n) => !this.libTextures.has(n));
    if (names.length === 0) return;
    for (const n of names) this.libTextures.add(n);
    void Promise.all(
      names.map(async (name) => {
        const res = await fetch(`/api/library/${name}.png`).catch(() => null);
        if (!res?.ok) return false;
        const png = await res.arrayBuffer();
        const api = this.api();
        if (!api || typeof api.addTexture !== 'function') return false;
        const Bytes = (this.iframe.contentWindow as (Window & { Uint8Array?: Uint8ArrayConstructor }) | null)?.Uint8Array ?? Uint8Array;
        const bytes = new Bytes(png.byteLength);
        bytes.set(new Uint8Array(png));
        api.addTexture(name, bytes);
        return true;
      }),
    ).then((added) => {
      if (added.some(Boolean) && this.state.status === 'ready') this.send(JSON.stringify(graph));
    });
  }
  addCharacter(id: string, glb: ArrayBuffer, options: CharacterPlayerOptions) {
    const api = this.api();
    if (!api || this.state.status !== 'ready') {
      this.waiting.push([id, glb, options]);
      return null;
    }
    if (typeof api.addCharacter !== 'function') return null;
    // the bytes go over as an array of the player's own window: Godot does not take a buffer of another window
    const Bytes = (this.iframe.contentWindow as (Window & { Uint8Array?: Uint8ArrayConstructor }) | null)?.Uint8Array ?? Uint8Array;
    const bytes = new Bytes(glb.byteLength);
    bytes.set(new Uint8Array(glb));
    return api.addCharacter(id, bytes, options) ?? null;
  }
  characters() {
    const all = this.api()?.characters;
    return all && typeof all === 'object' ? { ...all } : {};
  }
  /** Loads the character again on the next graph that names it (after its mapping or events changed). */
  forgetCharacter(id: string) {
    this.wanted.delete(id);
  }
  restart() {
    this.api()?.restart();
    this.clock.restart();
  }
  seek(seconds: number) {
    this.api()?.seek(seconds);
    this.clock.hold(seconds);
  }
  play() {
    this.api()?.play();
    this.clock.play();
  }

  /** Listens to the player's window: the camera events, and a click in the canvas hands the keys back to the studio. */
  private hook() {
    const w = this.iframe.contentWindow;
    if (!w || this.hooked === w) return;
    this.hooked = w;
    w.addEventListener('fxplayercamera', () => {
      this.readEffectCamera();
      this.takeCamera(this.readCamera(), 'user');
    });
    w.addEventListener('pointerup', () => window.focus());
    // adopt the player's camera without telling the listeners: it is the default, and the studio is about to restore
    // the stored one
    this.camera = this.readCamera();
  }

  private readCamera(): CameraState {
    return clampCamera(this.api()?.getCamera?.(), this.camera);
  }

  /** The player turns its effect camera off on any free camera move: read it back. */
  private readEffectCamera() {
    this.setState({ effectCamera: this.api()?.effectCamera === true });
  }
  setCamera(patch: Partial<CameraState>) {
    this.api()?.setCamera?.(patch);
    this.readEffectCamera();
    this.takeCamera(this.readCamera(), 'api');
  }
  canEffectCamera() {
    return typeof this.api()?.setEffectCamera === 'function';
  }
  setEffectCamera(on: boolean) {
    if (!this.canEffectCamera()) return;
    this.api()?.setEffectCamera?.(on);
    this.readEffectCamera();
  }
  canFit() {
    return this.api()?.canFit === true;
  }
  private guide: PlayerGuide | null = null;
  setGuide(guide: PlayerGuide | null) {
    this.guide = guide;
    this.api()?.setGuide?.(guide ?? {});
  }
  setView(view: CameraView) {
    if (view === 'fit' && !this.canFit()) return;
    this.api()?.setView?.(view);
    this.readEffectCamera();
    this.takeCamera(this.readCamera(), 'api');
  }
  resetCamera() {
    this.api()?.resetCamera?.();
    this.readEffectCamera();
    this.takeCamera(this.readCamera(), 'api');
  }

  /**
   * Shows the player over `el`: as the largest square that fits (letterboxed on the stage colour around it), or with
   * `fill` over the whole of `el` (the character page; the camera keeps its height, so a wide panel shows more stage).
   */
  attach(el: HTMLElement, { fill = false }: { fill?: boolean } = {}) {
    this.host = el;
    this.fill = fill;
    this.observer?.disconnect();
    this.observer = new ResizeObserver(() => this.place());
    this.observer.observe(el);
    window.addEventListener('resize', this.onWindowResize);
    this.place();
  }

  detach(el: HTMLElement) {
    if (this.host !== el) return;
    this.observer?.disconnect();
    this.observer = null;
    this.host = null;
    window.removeEventListener('resize', this.onWindowResize);
    this.iframe.style.visibility = 'hidden';
    this.iframe.style.pointerEvents = 'none';
  }

  private onWindowResize = () => this.place();

  /** Positions the iframe over the host. Called on every size change; it never reloads the player. */
  place() {
    const el = this.host;
    if (!el || this.state.status !== 'ready') {
      this.iframe.style.visibility = 'hidden';
      this.iframe.style.pointerEvents = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    const side = Math.max(0, Math.floor(Math.min(r.width, r.height)));
    const w = this.fill ? Math.max(0, Math.floor(r.width)) : side;
    const h = this.fill ? Math.max(0, Math.floor(r.height)) : side;
    const shown = w > 0 && h > 0;
    const next = {
      left: `${Math.round(r.left + (r.width - w) / 2)}px`,
      top: `${Math.round(r.top + (r.height - h) / 2)}px`,
      width: `${w}px`,
      height: `${h}px`,
      visibility: shown ? 'visible' : 'hidden',
      pointerEvents: shown ? 'auto' : 'none',
    } as const;
    const style = this.iframe.style;
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (style[k] !== next[k]) style[k] = next[k];
  }

  dispose() {
    window.clearInterval(this.poll);
    this.observer?.disconnect();
    this.iframe.remove();
  }
}

let shared: IframePlayer | null = null;

/** The one player of this browser tab. */
export function sharedPlayer(): IframePlayer {
  shared ??= new IframePlayer();
  return shared;
}

/**
 * Sends graphs to the player after `delay` ms without further edits (120 ms in the studio). Only the last graph of
 * a burst of edits is loaded.
 */
export function createGraphSender(player: Pick<FxPlayer, 'load'>, delay = 120) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: FxGraph | null = null;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (next) {
      const g = next;
      next = null;
      player.load(g);
    }
  };
  return {
    send(graph: FxGraph) {
      next = graph;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    /** Loads now (first open of an effect). */
    now(graph: FxGraph) {
      next = graph;
      flush();
    },
    flush,
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      next = null;
    },
  };
}
