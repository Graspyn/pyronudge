import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useId, useState } from 'react';
import { assetTexturesOf, type Asset, type FoundAsset, type FxLayer, type McpImageEvent } from '@fx/shared';
import { api, errorMessage } from '../api';
import { ConfirmDialog } from '../components/Dialog';
import { MiddleText } from '../components/MiddleText';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon } from '../icons';
import { layerName } from './graph';
import { imageStepText, sourceBadge, sourceWords } from './mcp/label';
import { useMcpImages, useOnMcpImage } from './mcp/mcpStore';
import ui from '../components/ui.module.css';
import { TextureMaker } from './TextureMaker';
import css from './Studio.module.css';

// "Made for this effect" (spec 13): the textures, flipbooks and sounds the AI made for the open effect, read-only,
// with the layers that use each. The user looks, plays and deletes, makes textures with New texture and puts one on the
// selected layer with Use.

const KIND_TEXT: Record<string, string> = { texture: 'Texture', flipbook: 'Flipbook', sound: 'Sound', generated: 'Picture' };

/** Project assets the open effect knows, by id: the Inspector names `asset:<id>` textures with them. */
export const EffectAssetsContext = createContext<ReadonlyMap<string, Asset>>(new Map());
export const useEffectAsset = (id: string) => useContext(EffectAssetsContext).get(id.toLowerCase()) ?? null;

export function useEffectAssets(effectId: string) {
  return useQuery({ queryKey: ['effect-assets', effectId], queryFn: () => api.effectAssets(effectId) });
}

/** Where an asset's picture came from (spec 95b), as a small badge: MCP (with the client), the image key's provider, or local. */
export function SourceBadge({ asset }: { asset: Pick<Asset, 'madeFrom'> }) {
  const source = asset.madeFrom?.imageSource;
  if (!source) return null;
  const words = sourceWords(source, asset.madeFrom?.client, asset.madeFrom?.model);
  return (
    <span className={css.sourceBadge} data-source={source} title={words} data-testid="made-source">
      {source === 'mcp' && asset.madeFrom?.client ? `MCP · ${asset.madeFrom.client}` : sourceBadge(source, asset.madeFrom?.model)}
    </span>
  );
}

/** How long a finished picture's card stays (the tile in the list stays). */
const MADE_CARD_MS = 30_000;

/**
 * Pictures on their way for this effect (spec 95b), live from the MCP stream: "Your AI is making a texture" with the
 * brief, the step it is at, the picture when it arrives, and a failure inline.
 */
function LiveImages({ effectId }: { effectId: string }) {
  const events = useMcpImages(effectId);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  // made: a short while; brief and making: until a newer word or ten minutes; failed: until dismissed or ten minutes
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const shown = events.filter((e) => {
    if (dismissed.has(e.id)) return false;
    // a brief is answered by the picture that came after it (from the same client): its card gives way
    if (e.stage === 'brief' && events.some((x) => x.at > e.at && x.client === e.client && (x.stage === 'made' || x.stage === 'failed'))) return false;
    const age = now - Date.parse(e.at);
    return e.stage === 'made' ? age < MADE_CARD_MS : age < 10 * 60_000;
  });
  if (!shown.length) return null;
  return (
    <ul className={css.liveImages} aria-live="polite" data-testid="mcp-images-live">
      {shown.slice(0, 4).map((e) => (
        <LiveImage key={e.id} e={e} onDismiss={() => setDismissed((d) => new Set([...d, e.id]))} />
      ))}
    </ul>
  );
}

function LiveImage({ e, onDismiss }: { e: McpImageEvent; onDismiss: () => void }) {
  const busy = e.stage === 'brief' || e.stage === 'making';
  return (
    <li className={css.liveImage} data-stage={e.stage} data-testid="mcp-image-card">
      {busy ? (
        <span className={css.spinner} aria-hidden="true" />
      ) : e.assetId && e.stage === 'made' ? (
        <span className={css.madePreview}>
          <img src={api.assetThumbUrl(e.assetId)} alt={e.subject} data-testid="mcp-image-thumb" onError={(ev) => (ev.currentTarget.src = api.assetFileUrl(e.assetId!))} />
        </span>
      ) : null}
      <span className={css.liveImageText}>
        <span>
          {imageStepText(e)}
          {e.source && e.stage === 'made' && (
            <span className={css.sourceBadge} data-source={e.source} title={sourceWords(e.source, e.client)}>
              {e.source === 'mcp' && e.client ? `MCP · ${e.client}` : sourceBadge(e.source)}
            </span>
          )}
        </span>
        {e.stage === 'brief' && e.brief && <span className={css.liveImageNote}>Brief: {e.brief}</span>}
        {e.stage === 'failed' && <span className={css.liveImageNote} role="alert">Nothing was changed. Ask your AI to try again, or add an image key in Settings.</span>}
        {e.stage === 'made' && e.note && <span className={css.liveImageNote}>{e.note}</span>}
      </span>
      {!busy && (
        <button type="button" className={css.miniButton} aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
          <CloseIcon size={12} />
        </button>
      )}
    </li>
  );
}

function Tile({
  asset,
  usedBy,
  layers,
  onDelete,
  use,
}: {
  asset: Asset;
  usedBy: number[];
  layers: FxLayer[];
  onDelete: () => void;
  /** Put this texture on the selected layer; null when no layer is selected or it takes no texture. */
  use: { label: string; run: (a: Asset) => void } | null;
}) {
  const used = usedBy.map((i) => `${i + 1} ${layers[i] ? layerName(layers[i]) : ''}`.trim());
  return (
    <li className={css.madeTile} data-testid="made-asset" data-kind={asset.kind}>
      <div className={css.madePreview}>
        {asset.kind === 'sound' ? (
          <audio src={api.assetFileUrl(asset.id)} controls preload="none" aria-label={`Play ${asset.fileName}`} />
        ) : asset.kind === 'flipbook' && asset.hasPreview ? (
          <img src={api.assetPreviewUrl(asset.id)} alt={`${asset.fileName}, playing`} data-testid="made-flipbook-playing" />
        ) : (
          <img src={asset.hasThumb ? api.assetThumbUrl(asset.id) : api.assetFileUrl(asset.id)} alt={asset.fileName} />
        )}
      </div>
      <div className={css.madeBody}>
        <MiddleText className={css.madeName} text={asset.fileName} />
        <span className={css.madeMeta}>
          {asset.meta?.flipbook?.source === 'render3d' ? (
            <>
              3D render{' '}
              <span className="mono" data-testid="made-render3d">
                {asset.meta.flipbook.kind} · seed {asset.meta.flipbook.seed ?? 1}
              </span>
            </>
          ) : (
            (KIND_TEXT[asset.kind] ?? asset.kind)
          )}
          {asset.meta?.texture ? `, ${asset.meta.texture.kind}` : ''}
          <SourceBadge asset={asset} />
          {asset.kind !== 'sound' && (
            <span data-testid="made-used-by">{used.length ? ` · layer ${used.join(', ')}` : ' · not used'}</span>
          )}
        </span>
      </div>
      {use && asset.kind === 'texture' && (
        <button type="button" className={ui.button} title={use.label} aria-label={`${use.label}: ${asset.fileName}`} onClick={() => use.run(asset)}>
          Use
        </button>
      )}
      <button type="button" className={css.miniButton} aria-label={`Delete ${asset.fileName}`} title="Delete" onClick={onDelete}>
        <CloseIcon size={12} />
      </button>
    </li>
  );
}

export function MadeForEffect({
  effectId,
  projectId,
  layers,
  readOnly = false,
  useTexture = null,
}: {
  effectId: string;
  projectId: string;
  layers: FxLayer[];
  readOnly?: boolean;
  /** "Use on layer 3 spark": puts a texture on the selected layer. Null: no layer selected that takes one. */
  useTexture?: { label: string; run: (a: Asset) => void } | null;
}) {
  const [making, setMaking] = useState(false);
  const qc = useQueryClient();
  const made = useEffectAssets(effectId);
  const [confirming, setConfirming] = useState<Asset | null>(null);
  // a picture that arrives over MCP (spec 95b) shows in the list at once, not on the next version or reload
  useOnMcpImage(
    useCallback(
      (e: McpImageEvent) => {
        if (e.stage !== 'made' && e.stage !== 'failed') return;
        if (e.effectId === effectId || e.effectId === null) void qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
        if (e.projectId === projectId) void qc.invalidateQueries({ queryKey: ['project', projectId] });
      },
      [qc, effectId, projectId],
    ),
  );
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteAsset(id),
    onSuccess: async () => {
      setConfirming(null);
      await qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
      await qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
  // which layers use each asset: from the graph as it is open now, unsaved edits included
  const usedBy: Record<string, number[]> = {};
  layers.forEach((l, i) => assetTexturesOf(l).forEach((id) => (usedBy[id] ??= []).push(i)));
  // the pictures a texture was made from are kept with it, but are not shown as tiles of their own
  const items = (made.data?.assets ?? []).filter((a) => a.kind !== 'generated' || usedBy[a.id]);

  return (
    <section className={css.made} aria-label="Made for this effect" data-testid="made-for-effect">
      <div className={css.madeHead}>
        <span className={css.caps}>Made for this effect</span>
        <span className={css.headCount}>{items.length}</span>
        <span className={ui.spacer} />
        {!readOnly && !making && (
          <button type="button" className={ui.button} data-testid="new-texture" onClick={() => setMaking(true)}>
            New texture
          </button>
        )}
      </div>
      {making && <TextureMaker projectId={projectId} effectId={effectId} onMade={() => undefined} onClose={() => setMaking(false)} />}
      <LiveImages effectId={effectId} />
      {made.isError ? (
        <p className={css.sectionError}>{errorMessage(made.error)}</p>
      ) : items.length === 0 ? (
        <p className={css.sectionNote}>
          The textures, flipbooks and sounds made for this effect show here: the AI's, and textures you make with New texture.
        </p>
      ) : (
        <ul className={css.madeList}>
          {items.map((a) => (
            <Tile key={a.id} asset={a} usedBy={usedBy[a.id] ?? []} layers={layers} onDelete={() => setConfirming(a)} use={readOnly ? null : useTexture} />
          ))}
        </ul>
      )}
      <ProjectAssets effectId={effectId} projectId={projectId} />
      {confirming && (
        <ConfirmDialog
          title="Delete what the AI made"
          body={
            <>
              Delete <span className="mono">{confirming.fileName}</span>? Layers that use it fall back to the engine's
              texture.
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
    </section>
  );
}

/** The AI assets of the whole project (spec 24), read-only: look, search, and delete the ones no effect uses. */
function ProjectAssets({ effectId, projectId }: { effectId: string; projectId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [confirming, setConfirming] = useState<FoundAsset | null>(null);
  const fieldId = useId();
  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  // under the key of the effect's assets, so everything that refreshes those refreshes this list too
  const found = useQuery({
    queryKey: ['effect-assets', effectId, 'project', projectId, query],
    queryFn: () => api.projectAssets(projectId, { query }),
    enabled: open,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteAsset(id),
    onSuccess: async () => {
      setConfirming(null);
      await qc.invalidateQueries({ queryKey: ['effect-assets', effectId] });
      await qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
  const items = found.data ?? [];

  return (
    <section className={css.projectAssets} aria-label="AI assets in this project" data-testid="project-assets">
      <button
        type="button"
        className={css.projectAssetsHead}
        aria-expanded={open}
        data-testid="project-assets-toggle"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        <span className={css.caps}>AI assets in this project</span>
        {open && !found.isPending && <span className={css.headCount}>{items.length}</span>}
      </button>
      {open && (
        <>
          <label htmlFor={fieldId} className="visually-hidden">
            Search AI assets
          </label>
          <input
            id={fieldId}
            className={css.text}
            type="search"
            placeholder="Search description and tags"
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-testid="project-assets-search"
          />
          {found.isError ? (
            <p className={css.sectionError}>{errorMessage(found.error)}</p>
          ) : found.isPending ? null : items.length === 0 ? (
            <p className={css.sectionNote}>
              {query ? 'Nothing matches.' : 'What the AI makes for any effect of this project shows up here, and can be used again.'}
            </p>
          ) : (
            <ul className={css.projectAssetList}>
              {items.map((a) => (
                <ProjectTile key={a.id} asset={a} onDelete={() => setConfirming(a)} />
              ))}
            </ul>
          )}
        </>
      )}
      {confirming && (
        <ConfirmDialog
          title="Delete what the AI made"
          body={
            <>
              Delete <span className="mono">{confirming.fileName}</span>? No effect uses it.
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
    </section>
  );
}

function ProjectTile({ asset, onDelete }: { asset: FoundAsset; onDelete: () => void }) {
  const qc = useQueryClient();
  // textures and flipbooks can be shared with everyone (the shared asset library); this keeps one out
  const canShare = asset.kind === 'texture' || asset.kind === 'flipbook';
  const [withdrew, setWithdrew] = useState(false);
  const keep = useMutation({
    mutationFn: (priv: boolean) => api.setKeepPrivate(asset.id, priv),
    onSuccess: async (_r, priv) => {
      setWithdrew(priv && asset.shared === true);
      await qc.invalidateQueries({ queryKey: ['effect-assets'] });
      await qc.invalidateQueries({ queryKey: ['library-settings'] });
      await qc.invalidateQueries({ queryKey: ['library-assets'] });
    },
  });
  const wasShared = asset.shared === true;
  return (
    <li className={css.madeTile} data-testid="project-asset" data-kind={asset.kind}>
      <div className={css.madePreview}>
        {asset.kind === 'sound' ? (
          <audio src={api.assetFileUrl(asset.id)} controls preload="none" aria-label={`Play ${asset.fileName}`} />
        ) : asset.kind === 'flipbook' && asset.hasPreview ? (
          <img src={api.assetPreviewUrl(asset.id)} alt={`${asset.fileName}, playing`} />
        ) : (
          <img src={asset.thumb ?? api.assetFileUrl(asset.id)} alt={asset.fileName} />
        )}
      </div>
      <div className={css.madeBody}>
        <span className={css.madeName} title={asset.description || asset.fileName} data-testid="project-asset-description">
          {asset.description || asset.fileName}
        </span>
        {asset.tags.length > 0 && (
          <span className={`${css.madeMeta} mono`} data-testid="project-asset-tags">
            {asset.tags.join(' ')}
          </span>
        )}
        <span className={css.madeMeta} data-testid="project-asset-used-by">
          {KIND_TEXT[asset.kind] ?? asset.kind} · used by {asset.useCount} {asset.useCount === 1 ? 'effect' : 'effects'}
          <SourceBadge asset={asset} />
          {wasShared && (
            <span className={css.sharedBadge} data-testid="project-asset-shared">
              Shared
            </span>
          )}
        </span>
        {canShare && (
          <label
            className={css.keepPrivate}
            title={wasShared ? 'This asset is in the shared library. Keeping it private also withdraws the library copy.' : undefined}
          >
            <input
              type="checkbox"
              checked={asset.keepPrivate === true}
              disabled={keep.isPending}
              onChange={(e) => keep.mutate(e.target.checked)}
              data-testid="project-asset-private"
            />
            Keep private
          </label>
        )}
        {canShare && wasShared && asset.keepPrivate !== true && (
          <span className={css.madeMeta} data-testid="project-asset-private-note">
            Keeping it private also withdraws the library copy.
          </span>
        )}
        {withdrew && (
          <span className={css.madeMeta} role="status" data-testid="project-asset-withdrawn">
            Kept private. The library copy was withdrawn.
          </span>
        )}
        {keep.isError &&<span className={css.sectionError}>{errorMessage(keep.error)}</span>}
      </div>
      {asset.useCount === 0 && (
        <button type="button" className={css.miniButton} aria-label={`Delete ${asset.fileName}`} title="Delete" onClick={onDelete}>
          <CloseIcon size={12} />
        </button>
      )}
    </li>
  );
}
