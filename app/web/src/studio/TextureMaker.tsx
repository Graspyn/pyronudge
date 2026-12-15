import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import {
  IMAGE_SOURCE_CHOICES,
  TEXTURE_KIND_LABELS,
  TEXTURE_KINDS,
  TEXTURE_LOOK_LABELS,
  TEXTURE_LOOKS,
  type Asset,
  type TextureKind,
  type TextureLook,
} from '@fx/shared';
import { api, errorMessage } from '../api';
import { costFor, costWords, remember, remembered } from '../components/GeneratePanel';
import { ModelPicker, unusableReason } from '../components/ModelPicker';
import ui from '../components/ui.module.css';
import css from './Studio.module.css';

// "New texture" in "Made for this effect": the user makes an engine texture for the open effect with the same pipeline
// the AI uses (make_texture). The picture is asked for in the kind's form (greys on a flat black or magenta
// background), checked, asked for once more when it is not a texture, and converted: grey value = ramp position,
// alpha from the background. The effect's palette colours it.

type Source = (typeof IMAGE_SOURCE_CHOICES)[number];
const SOURCE_LABELS: Record<Source, string> = {
  auto: 'Automatic: your AI, else the image key, else a free drawing',
  fal: 'Image key (pick the model)',
  mcp: 'Connected AI (over MCP)',
  local: 'Free local drawing',
};
/** The pipeline's defaults per kind (pipeline/fxpipe/texture.py KINDS): size and the value range of dark and bright. */
const KIND_DEFAULTS: Record<TextureKind, { size: string; vlo: number; vhi: number }> = {
  glow: { size: '512x512', vlo: 0.42, vhi: 1 },
  strip: { size: '1024x256', vlo: 0.42, vhi: 1 },
  smoke: { size: '512x512', vlo: 0, vhi: 0.36 },
  opaque: { size: '512x512', vlo: 0, vhi: 0.6 },
  decal: { size: '1024x1024', vlo: 0, vhi: 0.6 },
  crescent: { size: '512x512', vlo: 0.42, vhi: 1 },
};
const SIZES = ['256x256', '512x512', '1024x1024', '512x128', '1024x256', '2048x512'];
const PLACEHOLDER: Record<TextureKind, string> = {
  glow: 'A star-shaped hit flash with sharp spikes',
  strip: 'A fast slash trail with a bright leading edge',
  smoke: 'A round puff of three cloud balls',
  opaque: 'A jagged ice shard',
  decal: 'A burnt scorch mark with soot splatter',
  crescent: 'A wide swing arc',
};

export function TextureMaker({
  projectId,
  effectId,
  onMade,
  onClose,
}: {
  projectId: string;
  effectId: string;
  onMade: (asset: Asset) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<TextureKind>('glow');
  const [look, setLook] = useState<TextureLook>('painted');
  const [source, setSource] = useState<Source>('auto');
  const [size, setSize] = useState('');
  const [vlo, setVlo] = useState('');
  const [vhi, setVhi] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const id = { prompt: useId(), kind: useId(), look: useId(), source: useId(), size: useId(), vlo: useId(), vhi: useId() };

  const catalogue = useQuery({ queryKey: ['models', 'image'], queryFn: () => api.models('image'), enabled: source === 'fal' });
  const usable = (catalogue.data?.items ?? []).filter((m) => !unusableReason(m));
  const model = usable.find((m) => m.id === chosen) ?? usable.find((m) => m.id === remembered('image')) ?? usable[0] ?? null;
  const cost = source === 'fal' && model ? costFor(model, 5) : null;
  const d = KIND_DEFAULTS[kind];
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const lo = num(vlo);
  const hi = num(vhi);
  const rangeBad = (lo !== undefined && !(lo >= 0 && lo <= 1)) || (hi !== undefined && !(hi >= 0 && hi <= 1)) || (lo ?? d.vlo) >= (hi ?? d.vhi);

  const make = useMutation({
    mutationFn: () =>
      api.makeTexture(projectId, effectId, {
        prompt,
        kind,
        look,
        imageSource: source,
        ...(source === 'fal' && model ? { model: model.id } : {}),
        ...(size ? { size } : {}),
        ...(lo !== undefined ? { vlo: lo } : {}),
        ...(hi !== undefined ? { vhi: hi } : {}),
      }),
    onSuccess: async (asset) => {
      setNotes(asset.notes ?? []);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['effect-assets', effectId] }),
        qc.invalidateQueries({ queryKey: ['project', projectId] }),
        qc.invalidateQueries({ queryKey: ['budget'] }),
      ]);
      onMade(asset);
    },
  });

  return (
    <form
      className={css.textureMaker}
      aria-label="New texture"
      data-testid="texture-maker"
      onSubmit={(e) => {
        e.preventDefault();
        if (source === 'fal' && model) remember('image', model.id);
        setNotes([]);
        make.mutate();
      }}
    >
      <p className={css.sectionNote}>
        Painted in greys on a flat background, checked, and turned into an engine texture: white is the hottest part, the
        effect's colours paint it. When the picture is not a proper texture it is asked for once more.
      </p>
      <label className={ui.label} htmlFor={id.prompt}>
        What it shows
      </label>
      <textarea
        id={id.prompt}
        className={ui.input}
        rows={2}
        value={prompt}
        placeholder={PLACEHOLDER[kind]}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <div className={css.textureMakerRow}>
        <span>
          <label className={ui.label} htmlFor={id.kind}>
            Kind
          </label>
          <select id={id.kind} className={ui.input} value={kind} onChange={(e) => setKind(e.target.value as TextureKind)}>
            {TEXTURE_KINDS.map((k) => (
              <option key={k} value={k}>
                {TEXTURE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </span>
        <span>
          <label className={ui.label} htmlFor={id.look}>
            Look
          </label>
          <select id={id.look} className={ui.input} value={look} onChange={(e) => setLook(e.target.value as TextureLook)}>
            {TEXTURE_LOOKS.map((l) => (
              <option key={l} value={l}>
                {TEXTURE_LOOK_LABELS[l]}
              </option>
            ))}
          </select>
        </span>
      </div>
      <label className={ui.label} htmlFor={id.source}>
        Who paints it
      </label>
      <select id={id.source} className={ui.input} value={source} onChange={(e) => setSource(e.target.value as Source)}>
        {IMAGE_SOURCE_CHOICES.map((s) => (
          <option key={s} value={s}>
            {SOURCE_LABELS[s]}
          </option>
        ))}
      </select>
      {source === 'fal' &&
        (catalogue.isError ? (
          <p className={css.sectionError}>{errorMessage(catalogue.error)}</p>
        ) : (
          <ModelPicker models={usable} value={model?.id ?? null} onChange={setChosen} />
        ))}
      <details className={css.textureMakerMore}>
        <summary>Size and brightness</summary>
        <div className={css.textureMakerRow}>
          <span>
            <label className={ui.label} htmlFor={id.size}>
              Size
            </label>
            <select id={id.size} className={ui.input} value={size} onChange={(e) => setSize(e.target.value)}>
              <option value="">Kind default ({d.size.replace('x', ' x ')})</option>
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s.replace('x', ' x ')}
                </option>
              ))}
            </select>
          </span>
          <span>
            <label className={ui.label} htmlFor={id.vlo}>
              Darkest grey
            </label>
            <input id={id.vlo} className={ui.input} inputMode="decimal" value={vlo} placeholder={String(d.vlo)} onChange={(e) => setVlo(e.target.value)} />
          </span>
          <span>
            <label className={ui.label} htmlFor={id.vhi}>
              Brightest grey
            </label>
            <input id={id.vhi} className={ui.input} inputMode="decimal" value={vhi} placeholder={String(d.vhi)} onChange={(e) => setVhi(e.target.value)} />
          </span>
        </div>
        <p className={css.sectionNote}>
          Darkest and brightest grey are where the picture lands on the effect's colour ramp, from 0 (the dark end) to 1
          (white-hot). Glows sit high, smoke and debris low.
        </p>
      </details>
      {rangeBad && <p className={css.sectionError}>Darkest and brightest grey are numbers from 0 to 1, the darkest below the brightest.</p>}
      {make.isError && <p className={css.sectionError}>{errorMessage(make.error)}</p>}
      {notes.length > 0 && (
        <ul className={css.textureMakerNotes} data-testid="texture-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <div className={css.textureMakerRow}>
        <span className={css.sectionNote}>
          {source === 'local'
            ? 'Costs nothing.'
            : cost !== null
              ? `This will cost ${costWords(cost)}, twice that when it is asked for again.`
              : source === 'mcp'
                ? 'Your AI paints it; nothing is charged here.'
                : 'Uses your AI or image key when one is set, else a free drawing.'}
        </span>
        <span className={ui.spacer} />
        <button type="button" className={ui.button} onClick={onClose}>
          Close
        </button>
        <button type="submit" className={ui.primary} disabled={make.isPending || prompt.trim().length < 3 || rangeBad || (source === 'fal' && !model)}>
          {make.isPending ? 'Making…' : 'Make texture'}
        </button>
      </div>
    </form>
  );
}
