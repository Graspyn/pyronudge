import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { REFERENCE_IMAGE_USES, type Asset, type GenerationJob, type ModelInfo, type ModelKind } from '@fx/shared';
import { api, errorMessage } from '../api';
import { ModelPicker, unusableReason } from './ModelPicker';
import ui from './ui.module.css';
import css from './GeneratePanel.module.css';

// References only (spec 13): pictures and videos that show what the user means. Sounds and textures are made by
// the AI for an effect.
const KINDS: { kind: ModelKind; label: string; purpose: string }[] = [
  { kind: 'image', label: 'Picture', purpose: 'Generate a picture to use as a reference' },
  { kind: 'video', label: 'Video', purpose: 'Generate a video to use as a reference' },
];
type Use = (typeof REFERENCE_IMAGE_USES)[number];
const USE_LABELS: Record<Use, string> = {
  reference: 'Reference (as written)',
  keyframe: 'Keyframe (one effect frame on black)',
};
const LAST_MODEL_KEY = (kind: ModelKind) => `fx.generate.model.${kind}`;

export function remembered(kind: ModelKind): string | null {
  try {
    return localStorage.getItem(LAST_MODEL_KEY(kind));
  } catch {
    return null;
  }
}
export function remember(kind: ModelKind, id: string) {
  try {
    localStorage.setItem(LAST_MODEL_KEY(kind), id);
  } catch {
    // private window: the choice is just not remembered
  }
}

const dollars = (n: number) => `$${n.toFixed(2)}`;
/** "about $0.04", "under $0.01": rounded up to the cent like the server's estimate. */
export const costWords = (amount: number) =>
  amount > 0 && amount < 0.01 ? 'under $0.01' : `about ${dollars(Math.ceil(amount * 100 - 1e-9) / 100)}`;

/** What one generation costs with these settings, from the model's price. Null when it cannot be worked out. */
export function costFor(m: ModelInfo, seconds: number): number | null {
  if (!m.price || !m.estimate) return null;
  const unit = m.price.unit.toLowerCase();
  if (m.kind !== 'image' && (unit === 'seconds' || unit === 'second')) return m.price.amount * seconds;
  if (m.kind !== 'image' && (unit === 'minutes' || unit === 'minute')) return (m.price.amount * seconds) / 60;
  return m.estimate.amount;
}

/** Prompt, model and cost for a new reference picture or video; the result lands in the library. */
export function GeneratePanel({
  projectId,
  pictures,
  onCreated,
  onClose,
}: {
  projectId: string;
  /** Library pictures, offered as a video's start frame. */
  pictures: Asset[];
  onCreated: (asset: Asset) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<ModelKind>('image');
  const [prompt, setPrompt] = useState('');
  const [use, setUse] = useState<Use>('reference');
  const [seconds, setSeconds] = useState(5);
  const [startFrame, setStartFrame] = useState('');
  const [chosen, setChosen] = useState<Partial<Record<ModelKind, string>>>({});
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const ids = { prompt: useId(), use: useId(), seconds: useId(), frame: useId() };

  const catalogue = useQuery({
    queryKey: ['models', kind],
    queryFn: () => api.models(kind),
    // prices that are still loading fill in on the next fetch
    refetchInterval: (q) => (q.state.data?.items.some((m) => m.pricePending) ? 15_000 : false),
  });
  const budget = useQuery({ queryKey: ['budget'], queryFn: api.budget });
  const models = catalogue.data?.items ?? [];
  const usable = models.filter((m) => !unusableReason(m));

  // the model picked here, else the one last used for this kind, else the first recommended one
  const model =
    usable.find((m) => m.id === chosen[kind]) ?? usable.find((m) => m.id === remembered(kind)) ?? usable[0] ?? null;
  const modelId = model?.id ?? null;
  const cost = model ? costFor(model, seconds) : null;
  const left = budget.data ? budget.data.limitUsd - budget.data.spentUsd : null;
  const tooDear = cost !== null && left !== null && cost > left + 1e-9;
  const needsFrame = kind === 'video' && model?.needsImage && !startFrame;

  const done = async (asset: Asset) => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['assets', projectId] }),
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
      qc.invalidateQueries({ queryKey: ['budget'] }),
    ]);
    onCreated(asset);
  };

  const generate = useMutation({
    mutationFn: () =>
      api.generate(projectId, {
        prompt,
        kind,
        model: modelId ?? undefined,
        ...(kind === 'image' ? { use } : { seconds }),
        ...(kind === 'video' && startFrame ? { imageAssetId: startFrame } : {}),
      }),
    onSuccess: async (made) => {
      if ('state' in made) {
        setJobs((j) => [made, ...j]);
        await qc.invalidateQueries({ queryKey: ['budget'] });
      } else {
        await done(made);
      }
    },
  });

  // follow open video jobs until they are done
  const open = jobs.filter((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (open.length === 0) return;
    const timer = setInterval(() => {
      for (const j of open) {
        void api.job(j.id).then(async (next) => {
          setJobs((list) => list.map((x) => (x.id === next.id ? next : x)));
          if (next.state === 'done' && next.asset) await done(next.asset);
          if (next.state === 'failed') await qc.invalidateQueries({ queryKey: ['budget'] });
        });
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [open.map((j) => j.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className={css.panel} aria-label="Generate">
      <div className={css.head}>
        <div className={ui.segmented} role="group" aria-label="What to generate">
          {KINDS.map((k) => (
            <button
              key={k.kind}
              type="button"
              aria-pressed={kind === k.kind}
              onClick={() => {
                setKind(k.kind);
                generate.reset();
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className={ui.spacer} />
        {budget.data && (
          <span className={ui.label} data-testid="budget">
            Today {dollars(budget.data.spentUsd)} of {dollars(budget.data.limitUsd)}
          </span>
        )}
        <button type="button" className={ui.button} onClick={onClose}>
          Close
        </button>
      </div>

      <p className={css.purpose} data-testid="generate-purpose">
        {KINDS.find((k) => k.kind === kind)?.purpose}
      </p>

      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (modelId) remember(kind, modelId);
          generate.mutate();
        }}
      >
        <div className={css.row}>
          <ModelPicker
            models={models}
            value={modelId}
            onChange={(id) => {
              setChosen((c) => ({ ...c, [kind]: id }));
              remember(kind, id);
            }}
          />
          {kind === 'image' && (
            <label className={css.field} htmlFor={ids.use}>
              <span className={ui.label}>Use</span>
              <select id={ids.use} className={ui.input} value={use} onChange={(e) => setUse(e.target.value as typeof use)}>
                {REFERENCE_IMAGE_USES.map((u) => (
                  <option key={u} value={u}>
                    {USE_LABELS[u]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind !== 'image' && (
            <label className={css.short} htmlFor={ids.seconds}>
              <span className={ui.label}>Seconds</span>
              <input
                id={ids.seconds}
                className={ui.input}
                type="number"
                min={1}
                max={10}
                step={1}
                value={seconds}
                onChange={(e) => setSeconds(Math.max(0.5, Math.min(30, Number(e.target.value) || 5)))}
              />
            </label>
          )}
          {kind === 'video' && (
            <label className={css.field} htmlFor={ids.frame}>
              <span className={ui.label}>Start frame</span>
              <select id={ids.frame} className={ui.input} value={startFrame} onChange={(e) => setStartFrame(e.target.value)}>
                <option value="">No start frame</option>
                {pictures.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fileName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label className={css.field} htmlFor={ids.prompt}>
          <span className={ui.label}>Prompt</span>
          <textarea
            id={ids.prompt}
            className={css.prompt}
            rows={3}
            maxLength={2000}
            placeholder="A bright orange slash arc with sparks"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>

        <div className={css.foot}>
          <span className={css.cost} data-testid="cost-line">
            {model && cost !== null
              ? `This will cost ${costWords(cost)}${kind !== 'image' ? ` for ${seconds} seconds` : ''}.`
              : model
                ? (unusableReason(model) ?? '')
                : ''}
            {tooDear && ` Only ${dollars(Math.max(0, left!))} of today's limit is left.`}
            {needsFrame && ` ${model?.name} animates a picture: choose a start frame.`}
          </span>
          <button
            type="submit"
            className={ui.primary}
            disabled={!model || prompt.trim().length < 3 || generate.isPending || tooDear || !!needsFrame || cost === null}
          >
            {generate.isPending ? 'Generating' : 'Generate'}
          </button>
        </div>

        {catalogue.data?.warnings.map((w) => (
          <p key={w} className={css.warning}>
            {/[.!?]$/.test(w) ? w : `${w}.`}
          </p>
        ))}
        {catalogue.isError && (
          <div className={ui.error} role="alert">
            {errorMessage(catalogue.error)}
          </div>
        )}
        {generate.isError && (
          <div className={ui.error} role="alert">
            {errorMessage(generate.error)}
          </div>
        )}
      </form>

      {jobs.length > 0 && (
        <ul className={css.jobs} aria-label="Video jobs">
          {jobs.map((j) => (
            <li key={j.id} data-testid="job-row" data-state={j.state}>
              <span className={css.jobPrompt}>{j.prompt}</span>
              <span className={ui.label}>{j.model}</span>
              <span className={css.jobState} data-state={j.state}>
                {j.state === 'queued'
                  ? 'Waiting at the provider'
                  : j.state === 'running'
                    ? 'Making the video'
                    : j.state === 'done'
                      ? 'In the library'
                      : j.error}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
