import type { Asset, EffectReference, EffectReferences, FxGraph, ReferenceRole } from '@fx/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiRequestError, errorMessage, uploadAsset, type ImageUse } from '../api';
import { costFor, costWords, remember, remembered } from '../components/GeneratePanel';
import { MiddleText } from '../components/MiddleText';
import { ModelPicker, unusableReason } from '../components/ModelPicker';
import { plural } from '../format';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../icons';
import { composeEffect, composeTarget, type ComposeResult } from './compose';
import type { SectionId } from './layout';
import css from './Studio.module.css';

// Left panel (spec 13): what the user collects for this effect. The description, pictures, videos and keyframes are
// stored with the effect (PUT /api/effects/:id/references); everything the effect is built from is made by the AI.

export const NEXT_STYLE_PACK = 'Comes with the next style pack';
/** Said under "Generate effect" until the effect agent (package 14) reads the references. */
export const REFERENCES_NOT_READ =
  'Pictures, video and keyframes are stored with the effect. The generator reads them once the effect agent is switched on.';

/** One attached reference as the panel keeps it. */
type Ref = Omit<EffectReference, 'position'>;

const PICTURE_TYPES = 'image/png,image/jpeg,image/webp';
const VIDEO_TYPES = 'video/mp4,video/webm,video/quicktime';

function Section({
  id,
  title,
  summary,
  folded,
  onFold,
  children,
  aside,
}: {
  id: SectionId;
  title: string;
  summary: string;
  folded: boolean;
  onFold: (id: SectionId) => void;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const bodyId = `section-${id}`;
  return (
    <section className={css.section} data-section={id} aria-label={title}>
      <h3 className={css.sectionHead}>
        <button
          type="button"
          className={css.sectionToggle}
          aria-expanded={!folded}
          aria-controls={bodyId}
          onClick={() => onFold(id)}
        >
          {folded ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
          <span className={css.sectionTitle}>{title}</span>
          <span className={css.sectionSummary} data-testid={`summary-${id}`}>
            {folded ? summary : (aside ?? '')}
          </span>
        </button>
      </h3>
      {!folded && (
        <div className={css.sectionBody} id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}

const FIT_TEXT = { close: 'Close fit', partial: 'Partial fit', poor: 'Poor fit' } as const;

/** A drop target for files, plus a hidden file input. Uploads go to the library and are attached to the effect. */
function useDropUpload(
  projectId: string,
  accept: string,
  kind: 'picture' | 'keyframe' | 'video',
  onUploaded: (assets: Asset[]) => void,
) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    const done: Asset[] = [];
    try {
      for (const file of files) {
        done.push(await uploadAsset(projectId, file, () => {}, undefined, kind === 'video' ? undefined : kind));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      await qc.invalidateQueries({ queryKey: ['assets', projectId] });
      if (done.length) onUploaded(done);
    }
  };
  const picker = (
    <input
      ref={input}
      type="file"
      hidden
      multiple={kind !== 'video'}
      accept={accept}
      data-testid={`upload-${kind}`}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        void upload(files);
      }}
    />
  );
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const dropProps = {
    'data-drop': over ? 'over' : undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(false);
      void upload(Array.from(e.dataTransfer.files));
    },
  };
  return { open: () => input.current?.click(), picker, uploading, error, dropProps };
}

/** "Add from library": the library's references that fit the role and are not attached yet. */
function LibraryPicker({
  candidates,
  onPick,
  onClose,
  label,
}: {
  candidates: Asset[];
  onPick: (a: Asset) => void;
  onClose: () => void;
  label: string;
}) {
  return (
    <div className={css.libraryPicker} role="dialog" aria-label={label}>
      <div className={css.libraryPickerHead}>
        <span>{label}</span>
        <button type="button" className={css.miniButton} aria-label="Close" onClick={onClose}>
          <CloseIcon size={12} />
        </button>
      </div>
      {candidates.length === 0 ? (
        <p className={css.sectionNote}>Nothing else in the library fits. Upload or drop a file here.</p>
      ) : (
        <ul className={css.libraryPickerList}>
          {candidates.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onPick(a)} title={a.fileName} data-testid="library-pick">
                {a.hasThumb ? <img src={api.assetThumbUrl(a.id)} alt="" loading="lazy" /> : <span className={css.noThumb} />}
                <MiddleText text={a.fileName} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A short note, stored when the field is left. Keyed by the stored value, so a new value resets it. */
function NoteInput(props: { value: string; onChange: (v: string) => void; label: string }) {
  return <NoteField key={props.value} {...props} />;
}
function NoteField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [text, setText] = useState(value);
  return (
    <input
      className={css.noteInput}
      aria-label={label}
      placeholder="What to take from it"
      maxLength={200}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value && onChange(text.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** The labels of the keyframe slots: First, Centre, End, and numbers in between when there are more. */
export function keyframeLabels(count: number): string[] {
  const n = Math.max(3, count);
  return Array.from({ length: n }, (_, i) => (i === 0 ? 'First' : i === n - 1 ? 'End' : n === 3 ? 'Centre' : `Keyframe ${i + 1}`));
}

const pct = (t: number | null) => (t === null ? '' : String(Math.round(t * 100)));

/** The video with the part that matters marked: start and end in seconds. */
function VideoRef({
  r,
  onChange,
  onRemove,
}: {
  r: Ref;
  onChange: (patch: Partial<Ref>) => void;
  onRemove: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState<number | null>(r.asset.durationS);
  const max = duration ?? 10;
  const start = r.startS ?? 0;
  const end = r.endS ?? max;
  const step = 0.1;
  const set = (s: number, e: number) => {
    const ns = Math.max(0, Math.min(s, max - step));
    const ne = Math.max(ns + step, Math.min(e, max));
    onChange({ startS: Math.round(ns * 10) / 10, endS: Math.round(ne * 10) / 10 });
  };
  // the player shows the chosen part: it starts at the trim start and loops back there at the trim end
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const onTime = () => {
      if (v.currentTime > end || v.currentTime < start - 0.05) v.currentTime = start;
    };
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, [start, end]);
  useEffect(() => {
    if (video.current && Math.abs(video.current.currentTime - start) > 0.05) video.current.currentTime = start;
  }, [start]);
  return (
    <li className={css.videoRef} data-testid="video-ref">
      <div className={css.videoRefHead}>
        <MiddleText className={css.videoName} text={r.asset.fileName} />
        <button type="button" className={css.miniButton} aria-label={`Remove ${r.asset.fileName}`} onClick={onRemove}>
          <CloseIcon size={12} />
        </button>
      </div>
      <video
        ref={video}
        src={api.assetFileUrl(r.asset.id)}
        poster={r.asset.hasThumb ? api.assetThumbUrl(r.asset.id) : undefined}
        muted
        loop
        controls
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
      />
      <div className={css.trim} role="group" aria-label="The part that matters">
        <label>
          <span>From</span>
          <input
            type="range"
            min={0}
            max={max}
            step={step}
            value={start}
            aria-label="Trim start"
            onChange={(e) => set(Number(e.target.value), end)}
          />
        </label>
        <label>
          <span>To</span>
          <input
            type="range"
            min={0}
            max={max}
            step={step}
            value={end}
            aria-label="Trim end"
            onChange={(e) => set(start, Number(e.target.value))}
          />
        </label>
        <span className={css.trimText} data-testid="trim-text">
          {start.toFixed(1)} s to {end.toFixed(1)} s
        </span>
      </div>
      <NoteInput value={r.note} label={`Note for ${r.asset.fileName}`} onChange={(note) => onChange({ note })} />
    </li>
  );
}

/** A prompt becomes a reference picture in the project library (POST /api/projects/:id/assets/generate). */
function GenerateImage({ projectId, generated }: { projectId: string; generated: Asset[] }) {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [use, setUse] = useState<ImageUse>('reference');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const catalogue = useQuery({
    queryKey: ['models', 'image'],
    queryFn: () => api.models('image'),
    refetchInterval: (q) => (q.state.data?.items.some((m) => m.pricePending) ? 15_000 : false),
  });
  const models = catalogue.data?.items ?? [];
  const usable = models.filter((m) => !unusableReason(m));
  // the model picked here, else the one last used for pictures (here or in the library), else the first recommended
  const model = usable.find((m) => m.id === chosen) ?? usable.find((m) => m.id === remembered('image')) ?? usable[0] ?? null;
  const cost = model ? costFor(model, 5) : null;
  const generate = async () => {
    const p = prompt.trim();
    if (!p || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (model) remember('image', model.id);
      await api.generateImage(projectId, p, use, model?.id);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['assets', projectId] }),
        qc.invalidateQueries({ queryKey: ['budget'] }),
      ]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p className={css.sectionNote}>Generate a picture to use as a reference. It lands in the library; add it above.</p>
      <form
        className={css.generateRow}
        onSubmit={(e) => {
          e.preventDefault();
          void generate();
        }}
      >
        <label htmlFor="studio-generate" className="visually-hidden">
          Image prompt
        </label>
        <input
          id="studio-generate"
          className={css.text}
          placeholder="rune circle, top view, blue on black"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={busy}
        />
        <button type="submit" className={css.smallButton} disabled={busy || prompt.trim().length < 3}>
          {busy ? 'Generating…' : 'Generate'}
        </button>
      </form>
      <ModelPicker
        models={models}
        value={model?.id ?? null}
        onChange={(id) => {
          setChosen(id);
          remember('image', id);
        }}
        disabled={busy}
      />
      {model && cost !== null && (
        <p className={css.costLine} data-testid="studio-cost-line">
          This will cost {costWords(cost)}.
        </p>
      )}
      <div className={css.useRow} role="group" aria-label="Use the picture as">
        {(
          [
            { value: 'reference', label: 'Reference' },
            { value: 'keyframe', label: 'Keyframe' },
          ] as const
        ).map((u) => (
          <label key={u.value}>
            <input type="radio" name="studio-image-use" checked={use === u.value} onChange={() => setUse(u.value)} />
            {u.label}
          </label>
        ))}
      </div>
      {busy && (
        <div className={css.busyLine} role="status">
          <span />
          Generating the picture.
        </div>
      )}
      {error && <p className={css.sectionError}>{error}</p>}
      {generated.length > 0 && (
        <div className={css.assetGrid} style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          {generated.map((a) => (
            <figure key={a.id} className={css.assetTile} title={a.fileName}>
              {a.hasThumb ? <img src={api.assetThumbUrl(a.id)} alt="" loading="lazy" /> : null}
              <figcaption>
                <MiddleText text={a.fileName} />
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Left panel: the description and the references of this effect, stored with the effect, and one "Generate effect"
 * button under them, and the Stage section (StagePanel.tsx).
 */
type PanelProps = {
  projectId: string;
  effectId: string;
  target: string;
  /** Viewing an old version: the effect cannot be regenerated, references can still be collected. */
  readOnly: boolean;
  folded: Record<SectionId, boolean>;
  onFold: (id: SectionId) => void;
  onHide: () => void;
  onComposed: (graph: FxGraph) => void;
  /** Whether the effect agent is set up (undefined: not known yet). Without it Generate builds from the catalogue. */
  agentAvailable?: boolean | undefined;
  agentRunning?: boolean;
  /** Starts the effect agent on this effect; 'unavailable' falls back to the catalogue compose. */
  onGenerate?: () => Promise<'started' | 'unavailable' | 'error'>;
  /** The Stage section's controls and its folded summary (StagePanel.tsx). */
  stage?: { body: ReactNode; summary: string } | undefined;
};

export function ReferencesPanel(props: PanelProps) {
  const stored = useQuery({ queryKey: ['references', props.effectId], queryFn: () => api.references(props.effectId) });
  if (stored.data) return <Panel {...props} initial={stored.data} />;
  return (
    <aside className={css.leftPanel} aria-label="References">
      <div className={css.panelHead}>
        <span className={css.caps}>References</span>
        <button type="button" className={css.miniButton} onClick={props.onHide} aria-label="Hide references (1)" title="Hide (1)">
          <CloseIcon size={12} />
        </button>
      </div>
      <div className={css.panelScroll}>
        {stored.isError ? (
          <p className={css.sectionError} role="alert">
            {errorMessage(stored.error)}
          </p>
        ) : (
          <p className={css.sectionNote}>Loading the references</p>
        )}
      </div>
    </aside>
  );
}

function Panel({
  projectId,
  effectId,
  target,
  readOnly,
  folded,
  onFold,
  onHide,
  onComposed,
  agentAvailable,
  agentRunning = false,
  onGenerate,
  stage,
  initial,
}: PanelProps & { initial: EffectReferences }) {
  const qc = useQueryClient();
  const library = useQuery({ queryKey: ['assets', projectId], queryFn: () => api.assets(projectId) });

  // ---- references: kept here, every change is stored right away (the whole list, in order) ----
  const [refs, setRefs] = useState<Ref[]>(() => initial.references.map(({ position: _p, ...r }) => r));
  const [description, setDescription] = useState(initial.description);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savedDescription = useRef(initial.description);

  // one save at a time, the latest wins
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const persist = (body: { description?: string; references?: Ref[] }) => {
    const payload = {
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.references
        ? {
            references: body.references.map((r) => ({
              assetId: r.assetId,
              role: r.role,
              ...(r.role === 'keyframe' ? { time: r.time } : {}),
              ...(r.note ? { note: r.note } : {}),
              ...(r.role === 'motion' ? { startS: r.startS, endS: r.endS } : {}),
            })),
          }
        : {}),
    };
    setSaving(true);
    const run = queue.current.then(async () => {
      try {
        const saved = await api.putReferences(effectId, payload);
        if (body.description !== undefined) savedDescription.current = body.description;
        qc.setQueryData(['references', effectId], saved);
        setSaveError(null);
      } catch (err) {
        setSaveError(errorMessage(err));
      }
    });
    queue.current = run;
    void run.finally(() => {
      if (queue.current === run) setSaving(false);
    });
    return run;
  };
  const change = (next: Ref[]) => {
    setRefs(next);
    void persist({ references: next });
  };
  const all = refs;
  const ofRole = (role: ReferenceRole) => all.filter((r) => r.role === role);
  const attach = (assets: Asset[], role: ReferenceRole) => {
    const have = new Set(ofRole(role).map((r) => r.assetId));
    const add: Ref[] = assets
      .filter((a) => !have.has(a.id))
      .map((a) => ({ assetId: a.id, role, time: null, note: '', startS: null, endS: null, asset: a }));
    if (add.length) change([...all, ...add]);
  };
  const patch = (target: Ref, p: Partial<Ref>) => change(all.map((r) => (r === target ? { ...r, ...p } : r)));
  const remove = (target: Ref) => change(all.filter((r) => r !== target));
  const moveKeyframe = (target: Ref, by: -1 | 1) => {
    const keys = ofRole('keyframe');
    const i = keys.indexOf(target);
    const j = i + by;
    if (i < 0 || j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j]!, keys[i]!];
    change([...all.filter((r) => r.role !== 'keyframe'), ...keys]);
  };

  const saveDescription = async () => {
    if (savedDescription.current !== description) await persist({ description });
  };
  useEffect(() => {
    if (savedDescription.current === description) return;
    const t = setTimeout(() => void persist({ description }), 800);
    return () => clearTimeout(t);
  }, [description]); // eslint-disable-line react-hooks/exhaustive-deps

  const pictures = ofRole('style');
  const videos = ofRole('motion');
  const keyframes = ofRole('keyframe');
  const libPictures = (library.data ?? []).filter((a) => a.mime.startsWith('image/'));
  const libVideos = (library.data ?? []).filter((a) => a.mime.startsWith('video/'));
  const generated = (library.data ?? []).filter((a) => a.kind === 'generated');

  const pictureUpload = useDropUpload(projectId, PICTURE_TYPES, 'picture', (a) => attach(a, 'style'));
  const videoUpload = useDropUpload(projectId, VIDEO_TYPES, 'video', (a) => attach(a, 'motion'));
  const keyframeUpload = useDropUpload(projectId, PICTURE_TYPES, 'keyframe', (a) => attach(a, 'keyframe'));
  const [picking, setPicking] = useState<ReferenceRole | null>(null);
  const count = (n: number, word: string) => (n === 0 ? 'none' : plural(n, word));

  // ---- generate effect ----
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ComposeResult | null>(null);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [agentOff, setAgentOff] = useState(false);
  const useAgent = agentAvailable !== false && !agentOff && onGenerate !== undefined;
  const generate = async () => {
    if (busy || agentRunning) return;
    if (useAgent) {
      if (!description.trim() && all.length === 0) return;
      setResult(null);
      setError(null);
      await saveDescription();
      const r = await onGenerate();
      if (r !== 'unavailable') return;
      setAgentOff(true);
    }
    await compose();
  };
  const compose = async () => {
    const t = description.trim();
    if (!t || busy) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError(null);
    try {
      await saveDescription();
      const r = await composeEffect(projectId, { text: t, target: composeTarget(target) }, { signal: ctrl.signal });
      setResult(r);
      onComposed(r.graph);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setResult(null);
      setError({ message: errorMessage(err), details: err instanceof ApiRequestError ? err.details : [] });
    } finally {
      if (abort.current === ctrl) {
        abort.current = null;
        setBusy(false);
      }
    }
  };

  const descSummary = description.trim() ? description.trim().slice(0, 28) + (description.trim().length > 28 ? '…' : '') : 'empty';

  return (
    <aside className={css.leftPanel} aria-label="References">
      <div className={css.panelHead}>
        <span className={css.caps}>References</span>
        <span className={css.headCount} data-testid="references-saved">
          {saving ? 'Saving…' : ''}
        </span>
        <button type="button" className={css.miniButton} onClick={onHide} aria-label="Hide references (1)" title="Hide (1)">
          <CloseIcon size={12} />
        </button>
      </div>
      <div className={css.panelScroll}>
        {saveError && (
          <p className={css.sectionError} role="alert">
            Not saved: {saveError}
          </p>
        )}
        <Section id="description" title="Description" summary={descSummary} folded={folded.description} onFold={onFold}>
          <label htmlFor="studio-description" className="visually-hidden">
            Describe the effect
          </label>
          <textarea
            id="studio-description"
            className={css.textarea}
            rows={4}
            maxLength={4000}
            placeholder="A pillar of blue energy rises from a rune circle, one sharp ring at the base on impact."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => void saveDescription()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void generate();
              }
            }}
            disabled={busy}
          />
        </Section>

        <Section
          id="pictures"
          title="Pictures"
          summary={count(pictures.length, 'picture')}
          aside={pictures.length ? plural(pictures.length, 'picture') : ''}
          folded={folded.pictures}
          onFold={onFold}
        >
          <div className={css.dropZone} {...pictureUpload.dropProps} data-testid="drop-pictures">
            {pictureUpload.picker}
            {pictures.length > 0 && (
              <ul className={css.refList}>
                {pictures.map((r) => (
                  <li key={r.assetId} className={css.refRow} data-testid="picture-ref">
                    {r.asset.hasThumb ? <img src={api.assetThumbUrl(r.assetId)} alt="" /> : <span className={css.noThumb} />}
                    <div className={css.refBody}>
                      <MiddleText className={css.refName} text={r.asset.fileName} />
                      <NoteInput value={r.note} label={`Note for ${r.asset.fileName}`} onChange={(note) => patch(r, { note })} />
                    </div>
                    <button type="button" className={css.miniButton} aria-label={`Remove ${r.asset.fileName}`} onClick={() => remove(r)}>
                      <CloseIcon size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className={css.refActions}>
              <button type="button" className={css.smallButton} onClick={() => setPicking('style')}>
                Add from library
              </button>
              <button type="button" className={css.smallButton} onClick={pictureUpload.open} disabled={pictureUpload.uploading}>
                {pictureUpload.uploading ? 'Uploading…' : 'Upload'}
              </button>
              <span className={css.dropHint}>or drop pictures here</span>
            </div>
            {picking === 'style' && (
              <LibraryPicker
                label="Add a picture"
                candidates={libPictures.filter((a) => !pictures.some((r) => r.assetId === a.id))}
                onPick={(a) => attach([a], 'style')}
                onClose={() => setPicking(null)}
              />
            )}
            {pictureUpload.error && <p className={css.sectionError}>{pictureUpload.error}</p>}
          </div>
        </Section>

        <Section id="video" title="Video" summary={count(videos.length, 'video')} folded={folded.video} onFold={onFold}>
          <div className={css.dropZone} {...videoUpload.dropProps} data-testid="drop-video">
            {videoUpload.picker}
            {videos.length > 0 && (
              <ul className={css.refList}>
                {videos.map((r) => (
                  <VideoRef key={r.assetId} r={r} onChange={(p) => patch(r, p)} onRemove={() => remove(r)} />
                ))}
              </ul>
            )}
            <div className={css.refActions}>
              <button type="button" className={css.smallButton} onClick={() => setPicking('motion')}>
                Add from library
              </button>
              <button type="button" className={css.smallButton} onClick={videoUpload.open} disabled={videoUpload.uploading}>
                {videoUpload.uploading ? 'Uploading…' : 'Upload'}
              </button>
              <span className={css.dropHint}>or drop a video here</span>
            </div>
            {picking === 'motion' && (
              <LibraryPicker
                label="Add a video"
                candidates={libVideos.filter((a) => !videos.some((r) => r.assetId === a.id))}
                onPick={(a) => attach([a], 'motion')}
                onClose={() => setPicking(null)}
              />
            )}
            {videoUpload.error && <p className={css.sectionError}>{videoUpload.error}</p>}
          </div>
        </Section>

        <Section id="keyframes" title="Keyframes" summary={count(keyframes.length, 'keyframe')} folded={folded.keyframes} onFold={onFold}>
          <div className={css.dropZone} {...keyframeUpload.dropProps} data-testid="drop-keyframes">
            {keyframeUpload.picker}
            <ol className={css.keyStrip} aria-label="Keyframes in order">
              {keyframeLabels(keyframes.length).map((label, i) => {
                const r = keyframes[i];
                if (!r) {
                  return (
                    <li key={`empty-${i}`} className={css.keySlot} data-testid="keyframe-slot" data-empty="true">
                      <span className={css.keyLabel}>{label}</span>
                      <button
                        type="button"
                        className={css.addTile}
                        aria-label={`Add the ${label.toLowerCase()} keyframe`}
                        onClick={() => setPicking('keyframe')}
                       
                      >
                        <PlusIcon />
                      </button>
                    </li>
                  );
                }
                return (
                  <li key={r.assetId} className={css.keySlot} data-testid="keyframe-slot">
                    <span className={css.keyLabel}>{label}</span>
                    <figure className={css.assetTile} title={r.asset.fileName}>
                      {r.asset.hasThumb ? <img src={api.assetThumbUrl(r.assetId)} alt={r.asset.fileName} /> : null}
                      <button
                        type="button"
                        className={css.keyRemove}
                        aria-label={`Remove ${r.asset.fileName}`}
                        onClick={() => remove(r)}
                      >
                        <CloseIcon size={10} />
                      </button>
                    </figure>
                    <div className={css.keyMove}>
                      <button type="button" aria-label={`Move ${r.asset.fileName} earlier`} disabled={i === 0} onClick={() => moveKeyframe(r, -1)}>
                        ‹
                      </button>
                      <label>
                        <input
                          className={css.keyTime}
                          type="number"
                          min={0}
                          max={100}
                          step={5}
                          placeholder="–"
                          aria-label={`Time of ${r.asset.fileName} in percent`}
                          value={pct(r.time)}
                          onChange={(e) => {
                            const v = e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) / 100;
                            patch(r, { time: v });
                          }}
                        />
                        %
                      </label>
                      <button
                        type="button"
                        aria-label={`Move ${r.asset.fileName} later`}
                        disabled={i === keyframes.length - 1}
                        onClick={() => moveKeyframe(r, 1)}
                      >
                        ›
                      </button>
                    </div>
                    <NoteInput value={r.note} label={`Note for ${r.asset.fileName}`} onChange={(note) => patch(r, { note })} />
                  </li>
                );
              })}
              <li className={css.keySlot}>
                <span className={css.keyLabel}>More</span>
                <button type="button" className={css.addTile} aria-label="Add a keyframe" onClick={() => setPicking('keyframe')}>
                  <PlusIcon />
                </button>
              </li>
            </ol>
            <div className={css.refActions}>
              <button type="button" className={css.smallButton} onClick={keyframeUpload.open} disabled={keyframeUpload.uploading}>
                {keyframeUpload.uploading ? 'Uploading…' : 'Upload'}
              </button>
              <span className={css.dropHint}>or drop pictures here; time is optional, 0 % to 100 % of the effect</span>
            </div>
            {picking === 'keyframe' && (
              <LibraryPicker
                label="Add a keyframe"
                candidates={libPictures.filter((a) => !keyframes.some((r) => r.assetId === a.id))}
                onPick={(a) => attach([a], 'keyframe')}
                onClose={() => setPicking(null)}
              />
            )}
            {keyframeUpload.error && <p className={css.sectionError}>{keyframeUpload.error}</p>}
          </div>
        </Section>

        <Section id="generate" title="Generate image" summary={count(generated.length, 'image')} folded={folded.generate} onFold={onFold}>
          <GenerateImage projectId={projectId} generated={generated} />
        </Section>
        <Section id="stage" title="Stage" summary={stage?.summary ?? 'meadow, fixed'} folded={folded.stage} onFold={onFold}>
          {stage?.body}
          <div className={css.stageRow} title={NEXT_STYLE_PACK}>
            {!stage && (
              <>
                <span>Stage</span>
                <button type="button" className={css.smallButton} disabled>
                  Meadow
                </button>
              </>
            )}
            <span>Bloom</span>
            <button type="button" className={css.smallButton} disabled>
              Off
            </button>
            <span>Camera</span>
            <button type="button" className={css.smallButton} disabled>
              Gameplay
            </button>
          </div>
          <p className={css.sectionNote}>{NEXT_STYLE_PACK}.</p>
        </Section>
      </div>

      <div className={css.generateEffect} data-testid="generate-effect">
        <div className={css.composeRow}>
          <span className={css.composeTarget} title="The effect's target">
            {target}
          </span>
          {busy && (
            <button type="button" className={css.smallButton} onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          )}
          <button
            type="button"
            className={css.smallPrimary}
            onClick={() => void generate()}
            disabled={busy || agentRunning || readOnly || (useAgent ? !description.trim() && all.length === 0 : !description.trim())}
            title={
              agentRunning
                ? 'The agent is working on this effect'
                : readOnly
                  ? 'Go back to the latest version to generate'
                  : useAgent
                    ? !description.trim() && all.length === 0
                      ? 'Write a description or attach references first'
                      : 'The agent reads the description and references and builds the effect (Ctrl+Enter)'
                    : !description.trim()
                      ? 'Write a description first'
                      : 'Make the effect from the description (Ctrl+Enter)'
            }
          >
            {busy ? 'Generating…' : agentRunning ? 'Working…' : 'Generate effect'}
          </button>
        </div>
        {all.length > 0 && !useAgent && <p className={css.sectionNote} data-testid="references-not-read">{REFERENCES_NOT_READ}</p>}
        {busy && (
          <div className={css.busyLine} role="status">
            <span />
            Composing the effect. This takes up to 15 seconds.
          </div>
        )}
        {error && (
          <div className={css.composeError} role="alert">
            {error.message}
            {error.details.length > 0 && (
              <ul>
                {error.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {result && !busy && (
          <div className={css.composeResult} data-testid="compose-result">
            <div className={css.composeHead}>
              {result.plan && (
                <span className={`${css.fit} ${css[`fit_${result.plan.fit}`] ?? ''}`} data-testid="compose-fit">
                  {FIT_TEXT[result.plan.fit] ?? result.plan.fit}
                </span>
              )}
              {result.mock && <span className={css.mockTag}>Sample, not generated</span>}
              <span className={css.composeLayers}>{plural(result.graph.layers.length, 'layer')}</span>
              <button type="button" className={css.miniButton} aria-label="Close the result" onClick={() => setResult(null)}>
                <CloseIcon size={12} />
              </button>
            </div>
            {result.plan?.note && <p>{result.plan.note}</p>}
            {result.notes.filter((n) => n !== result.plan?.note).length > 0 && (
              <ul>
                {result.notes
                  .filter((n) => n !== result.plan?.note)
                  .map((n) => (
                    <li key={n}>{n}</li>
                  ))}
              </ul>
            )}
            <p className={css.composeHint}>Loaded into the player. Undo (Ctrl+Z) brings back the effect before.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
