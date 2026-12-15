import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { REFERENCE_KINDS, type Asset } from '@fx/shared';
import { api, errorMessage, uploadAsset } from '../api';
import { CharacterPanel } from '../components/CharacterPanel';
import { ConfirmDialog } from '../components/Dialog';
import { GeneratePanel } from '../components/GeneratePanel';
import ui from '../components/ui.module.css';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { formatBytes, formatDateTime, formatDuration } from '../format';
import { FileIcon, PictureIcon, SparkIcon, UploadIcon, VideoIcon } from '../icons';
import css from './LibraryTab.module.css';

// The Library holds references only: what the user collects to show the AI what they mean (spec 13). Textures,
// flipbooks and sounds are made by the AI and show in the studio under "Made for this effect".
type RefKind = (typeof REFERENCE_KINDS)[number];
const KIND_LABELS: Record<RefKind, string> = {
  picture: 'Pictures',
  video: 'Videos',
  keyframe: 'Keyframes',
  generated: 'Generated',
  character: 'Characters',
};
const KIND_SINGULAR: Record<string, string> = {
  picture: 'Picture',
  video: 'Video',
  keyframe: 'Keyframe',
  generated: 'Generated',
  character: 'Character',
};
const PROVIDER_LABELS: Record<string, string> = { fal: 'fal.ai', elevenlabs: 'ElevenLabs' };
const ACCEPT = 'image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.mov,model/gltf-binary,.glb,.fbx';
const PARALLEL_UPLOADS = 2;

type UploadItem = {
  key: string;
  name: string;
  progress: number;
  state: 'waiting' | 'uploading' | 'done' | 'duplicate' | 'error';
  message?: string;
};

/** "$0.04", "about $0.0262 (estimate)". */
function formatCost(a: Asset): string {
  if (a.costAmount === null) return 'Unknown';
  const digits = a.costAmount < 0.1 ? 4 : 2;
  const text = `$${a.costAmount.toFixed(digits).replace(/(\.\d\d\d*?)0+$/, '$1')}`;
  return a.costEstimated ? `about ${text} (estimate)` : text;
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function LibraryTab({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const kindParam = params.get('kind');
  const kind = (REFERENCE_KINDS as readonly string[]).includes(kindParam ?? '') ? (kindParam as RefKind) : null;
  const selectedId = params.get('asset');

  const assets = useQuery({ queryKey: ['assets', projectId], queryFn: () => api.assets(projectId) });
  const all = assets.data ?? [];
  const shown = kind ? all.filter((a) => a.kind === kind) : all;
  const selected = all.find((a) => a.id === selectedId) ?? null;

  const setParam = useCallback(
    (key: string, value: string | null) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value === null) next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const [generating, setGenerating] = useState(false);

  // uploads
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const patch = (key: string, p: Partial<UploadItem>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)));

  const startUploads = (files: File[]) => {
    if (readOnly || files.length === 0) return;
    const items = files.map((f, i) => ({
      file: f,
      item: { key: `${Date.now()}-${i}-${f.name}`, name: f.name, progress: 0, state: 'waiting' } as UploadItem,
    }));
    setUploads((list) => [...list.filter((u) => u.state === 'uploading' || u.state === 'waiting'), ...items.map((x) => x.item)]);
    const queue = [...items];
    let lastDone: string | null = null;
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { file, item } = next;
        patch(item.key, { state: 'uploading' });
        try {
          const asset = await uploadAsset(projectId, file, (f) => patch(item.key, { progress: f }));
          patch(item.key, {
            progress: 1,
            state: asset.duplicate ? 'duplicate' : 'done',
            message: asset.duplicate ? 'Already in the library' : 'Uploaded',
          });
          lastDone = asset.id;
          await qc.invalidateQueries({ queryKey: ['assets', projectId] });
        } catch (err) {
          patch(item.key, { state: 'error', message: errorMessage(err) });
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, items.length) }, worker)).then(() => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      if (lastDone) setParam('asset', lastDone);
    });
  };
  const busy = uploads.some((u) => u.state === 'uploading' || u.state === 'waiting');

  // drag and drop anywhere on the tab
  const [dragDepth, setDragDepth] = useState(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const dropHandlers = readOnly
    ? {}
    : {
        onDragEnter: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragDepth((d) => d + 1);
        },
        onDragOver: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          setDragDepth((d) => Math.max(0, d - 1));
        },
        onDrop: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragDepth(0);
          startUploads(Array.from(e.dataTransfer.files));
        },
      };

  // delete
  const [confirming, setConfirming] = useState<Asset | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteAsset(id),
    onSuccess: async (_r, id) => {
      setConfirming(null);
      if (selectedId === id) setParam('asset', null);
      qc.setQueryData<Asset[]>(['assets', projectId], (list) => list?.filter((a) => a.id !== id));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['assets', projectId] }),
        qc.invalidateQueries({ queryKey: ['project', projectId] }),
        qc.invalidateQueries({ queryKey: ['projects'] }),
      ]);
    },
  });

  // an effect event, so a key pressed right after a click acts on the newly selected asset: a listener that is
  // registered again on each change can still hold the old one until React runs the effect after painting
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Delete' || !selected || readOnly || confirming || isTyping(e.target)) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    setConfirming(selected);
  });
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const counts = Object.fromEntries(REFERENCE_KINDS.map((k) => [k, all.filter((a) => a.kind === k).length])) as Record<RefKind, number>;

  const uploadButton = (
    <button type="button" className={ui.primary} onClick={() => fileInput.current?.click()} disabled={readOnly}>
      <UploadIcon />
      Upload
    </button>
  );

  return (
    <div className={css.layout} {...dropHandlers}>
      <div className={css.content}>
        <div className={ui.toolbar}>
          <div className={ui.segmented} role="group" aria-label="Filter by kind">
            <button type="button" aria-pressed={kind === null} onClick={() => setParam('kind', null)}>
              All <span className="mono">{all.length}</span>
            </button>
            {REFERENCE_KINDS.map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setParam('kind', k)}>
                {KIND_LABELS[k]} <span className="mono">{counts[k]}</span>
              </button>
            ))}
          </div>
          <div className={ui.spacer} />
          {!readOnly && (
            <button type="button" className={ui.button} aria-expanded={generating} onClick={() => setGenerating((g) => !g)}>
              <SparkIcon />
              Generate
            </button>
          )}
          {!readOnly && <span className={ui.label}>Drop files here or</span>}
          {uploadButton}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            aria-hidden="true"
            tabIndex={-1}
            data-testid="upload-input"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              startUploads(files);
            }}
          />
        </div>

        <p className={css.purpose} data-testid="library-purpose">
          References: pictures, videos and keyframes that show the AI what you mean. Attach them to an effect in the
          studio. Textures, flipbooks and sounds are made by the AI for each effect.
        </p>

        {generating && !readOnly && (
          <GeneratePanel
            projectId={projectId}
            pictures={all.filter((a) => a.mime.startsWith('image/'))}
            onCreated={(a) => setParam('asset', a.id)}
            onClose={() => setGenerating(false)}
          />
        )}

        {uploads.length > 0 && (
          <section aria-label="Uploads">
            <ul className={css.uploads}>
              {uploads.map((u) => (
                <li key={u.key} className={css.upload} data-testid="upload-row" data-state={u.state}>
                  <span className={css.uploadName} title={u.name}>
                    {u.name}
                  </span>
                  <span
                    className={css.progress}
                    role="progressbar"
                    aria-label={`Upload of ${u.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(u.progress * 100)}
                  >
                    <span style={{ width: `${Math.round(u.progress * 100)}%` }} />
                  </span>
                  <span className={css.uploadStatus} data-state={u.state} role={u.state === 'error' ? 'alert' : undefined}>
                    {u.state === 'waiting'
                      ? 'Waiting'
                      : u.state === 'uploading'
                        ? u.progress < 1
                          ? `${Math.round(u.progress * 100)} %`
                          : 'Processing'
                        : u.message}
                  </span>
                </li>
              ))}
            </ul>
            {!busy && (
              <div className={css.uploadsFoot}>
                <button type="button" className={ui.button} onClick={() => setUploads([])}>
                  Clear list
                </button>
              </div>
            )}
          </section>
        )}

        {assets.isPending ? (
          <LoadingState label="Loading the library" />
        ) : assets.isError ? (
          <ErrorState error={assets.error} what="library" onRetry={() => void assets.refetch()} />
        ) : shown.length === 0 ? (
          <EmptyState title={kind ? `No ${KIND_LABELS[kind].toLowerCase()} in this project` : 'No references yet'}>
            <p>
              {kind
                ? 'Pick All to see the other kinds, or drop files here to add some.'
                : 'Add pictures (PNG, JPEG, WebP, up to 25 MB) or videos (MP4, WebM, MOV, up to 200 MB) that show what you want: drop them here or use Upload. The AI makes the textures, flipbooks and sounds from them.'}
            </p>
          </EmptyState>
        ) : (
          <ul className={css.grid} aria-label="Assets">
            {shown.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className={css.tile}
                  aria-pressed={a.id === selectedId}
                  onClick={() => setParam('asset', a.id)}
                  data-testid="asset-tile"
                  data-kind={a.kind}
                >
                  <span className={css.thumb}>
                    {a.hasThumb ? (
                      <img src={api.assetThumbUrl(a.id)} alt="" loading="lazy" />
                    ) : a.kind === 'video' ? (
                      <VideoIcon size={24} />
                    ) : (
                      <FileIcon size={24} />
                    )}
                    {a.durationS !== null && <span className={css.duration}>{formatDuration(a.durationS)}</span>}
                  </span>
                  <span className={css.tileName} title={a.fileName}>
                    {a.fileName}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <aside className={css.detail} aria-label="Asset details">
        {selected ? (
          <>
            <div className={css.detailHead}>
              <span className={ui.capsLabel}>{KIND_SINGULAR[selected.kind] ?? selected.kind}</span>
              {selected.kind === 'video' ? <VideoIcon /> : <PictureIcon />}
            </div>
            {selected.kind === 'character' ? (
              <CharacterPanel key={selected.id} asset={selected} readOnly={readOnly} />
            ) : (
              <div className={css.preview}>
                {selected.mime.startsWith('audio/') ? (
                  <audio key={selected.id} src={api.assetFileUrl(selected.id)} controls preload="metadata" data-testid="detail-audio" />
                ) : selected.mime.startsWith('video/') ? (
                  <video
                    key={selected.id}
                    src={api.assetFileUrl(selected.id)}
                    poster={selected.hasThumb ? api.assetThumbUrl(selected.id) : undefined}
                    controls
                    loop
                    muted
                    preload="metadata"
                    data-testid="detail-video"
                  />
                ) : (
                  <img key={selected.id} src={api.assetFileUrl(selected.id)} alt={selected.fileName} />
                )}
              </div>
            )}
            <dl className={css.facts}>
              <dt>Name</dt>
              <dd className={css.factMono}>{selected.fileName}</dd>
              <dt>Type</dt>
              <dd className={css.factMono}>{selected.mime}</dd>
              <dt>Size</dt>
              <dd className={css.factMono}>{formatBytes(selected.bytes)}</dd>
              {selected.kind !== 'sound' && selected.kind !== 'character' && (
                <>
                  <dt>Dimensions</dt>
                  <dd className={css.factMono}>
                    {selected.width && selected.height ? `${selected.width} × ${selected.height} px` : 'Unknown'}
                  </dd>
                </>
              )}
              {selected.prompt && (
                <>
                  <dt>Prompt</dt>
                  <dd>{selected.prompt}</dd>
                </>
              )}
              {selected.model && (
                <>
                  <dt>Model</dt>
                  <dd className={css.factMono} data-testid="detail-model">
                    {selected.model}
                    {selected.provider ? ` (${PROVIDER_LABELS[selected.provider] ?? selected.provider})` : ''}
                  </dd>
                  <dt>Cost</dt>
                  <dd className={css.factMono} data-testid="detail-cost">
                    {formatCost(selected)}
                  </dd>
                </>
              )}
              {(selected.kind === 'video' || selected.kind === 'sound') && (
                <>
                  <dt>Duration</dt>
                  <dd className={css.factMono}>{selected.durationS !== null ? formatDuration(selected.durationS) : 'Unknown'}</dd>
                </>
              )}
              <dt>Added</dt>
              <dd className={css.factMono}>{formatDateTime(selected.createdAt)}</dd>
            </dl>
            {!readOnly && (
              <div className={css.detailActions}>
                <button type="button" className={ui.danger} onClick={() => setConfirming(selected)}>
                  Delete
                </button>
              </div>
            )}
          </>
        ) : (
          <p className={css.noSelection}>{all.length > 0 ? 'Select a file to see its details.' : 'Uploaded files show here.'}</p>
        )}
      </aside>

      {dragDepth > 0 && (
        <div className={css.drop} aria-hidden="true">
          Drop pictures, videos or characters (.glb) to upload
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="Delete file"
          body={
            <>
              Delete <span className="mono">{confirming.fileName}</span> from the library?
            </>
          }
          confirmLabel="Delete"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(confirming.id)}
          onClose={() => {
            remove.reset();
            setConfirming(null);
          }}
        />
      )}
    </div>
  );
}
