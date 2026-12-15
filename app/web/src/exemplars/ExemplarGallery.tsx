import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { HUMANOID, NO_CHARACTER, type Effect, type EffectVersion, type Move } from '@fx/shared';
import { api, errorMessage, type ExemplarItem, type ExemplarPalette, type StylePackItem } from '../api';
import { bestMove } from '../characters/RetargetDialog';
import { Modal } from '../components/Dialog';
import dialogCss from '../components/Dialog.module.css';
import ui from '../components/ui.module.css';
import css from './Exemplars.module.css';

const words = (s: string) => s.replaceAll('_', ' ');
const STYLES = [
  { id: 'all', label: 'All' },
  { id: 'realistic', label: 'Realistic' },
  { id: 'stylized', label: 'Stylized' },
  { id: 'packs', label: 'Style packs' },
] as const;
type StyleFilter = (typeof STYLES)[number]['id'];
const BASE_STYLES = ['realistic', 'stylized'];
const inFilter = (e: ExemplarItem, f: StyleFilter) => f === 'all' || (f === 'packs' ? !BASE_STYLES.includes(e.style) : e.style === f);

/** The exemplar's title without the style in brackets ("Spin lightning strike (stylized)" -> "Spin lightning strike"). */
export const plainTitle = (e: Pick<ExemplarItem, 'title'>) => e.title.replace(/\s*\([^()]*\)$/, '');

/** The style's name as people say it: a pack's title, else the word. */
const styleName = (style: string, packs: StylePackItem[]) => packs.find((p) => p.id === style)?.title ?? style;

/** The card's "What." sentence, else its first line of text. */
export function cardWhat(card: string): string {
  const m = /\*\*What\.\*\*\s*([^\n]+)/.exec(card);
  if (m) return m[1]!.trim();
  return card.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim() ?? '';
}

/** The card's "Why it works." paragraph, when it has one. */
export function cardWhy(card: string): string {
  return /\*\*Why it works\.\*\*\s*([^\n]+)/.exec(card)?.[1]?.trim() ?? '';
}

/** True when the user asked the system for less motion: clips then play only on hover or when picked. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * One exemplar's looping clip. It loads only once the tile is on screen; an exemplar whose clip the server renders on
 * request (it changed since the shipped clips) loads only when picked, so the gallery never starts a render per tile.
 */
function Clip({ item, play, large = false }: { item: ExemplarItem; play: boolean; large?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  // without IntersectionObserver (old browsers, tests) every clip counts as seen
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== 'function');
  const [failed, setFailed] = useState(false);
  const allowed = item.clipState === 'ready' || (item.clipState === 'on_request' && large);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((list) => {
      if (list.some((e) => e.isIntersecting)) setSeen(true);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !seen || !allowed) return;
    if (play) void el.play().catch(() => undefined);
    else el.pause();
  }, [play, seen, allowed]);
  if (item.clipState === 'unavailable' || failed) {
    return (
      <div className={`${css.clip} ${css.noClip}`} data-testid="exemplar-no-clip">
        {failed ? 'The preview could not be loaded' : 'No preview on this server yet'}
      </div>
    );
  }
  return (
    <div className={css.clip}>
      <video
        ref={ref}
        className={css.video}
        src={seen && allowed ? item.clip : undefined}
        poster={item.clipState === 'ready' ? item.poster : undefined}
        muted
        loop
        playsInline
        preload={seen && allowed ? 'auto' : 'none'}
        aria-label={`${item.title}, looping preview`}
        onError={() => setFailed(seen && allowed)}
      />
      {item.clipState === 'on_request' && (
        <span className={css.clipNote}>{large ? 'Rendering the preview, about half a minute' : 'Preview renders when picked'}</span>
      )}
    </div>
  );
}

function Swatch({ palette }: { palette: ExemplarPalette }) {
  return (
    <span className={css.swatch} aria-hidden="true">
      {(palette.colors.length ? palette.colors : ['#888']).map((c) => (
        <span key={c} style={{ background: c }} />
      ))}
    </span>
  );
}

export type ExemplarDone =
  | { mode: 'create'; effect: Effect; warnings: string[] }
  | { mode: 'use'; effect: Effect; version: EffectVersion; warnings: string[] };

/**
 * The hero exemplars as a gallery (spec 80a): every one as a looping clip, filtered by style and kind. Pick one, then its
 * colour and the character and move it is set up on (none for an effect of a place, such as a torch), and either make a new effect from it ("create", the Effects tab) or save it
 * as the open effect's next version ("use", the studio).
 */
export function ExemplarGallery({
  projectId,
  mode,
  effect,
  onClose,
  onDone,
}: {
  projectId: string;
  mode: 'create' | 'use';
  /** the open effect ("use"): its character is the default */
  effect?: Pick<Effect, 'id' | 'name' | 'characterId'> | undefined;
  onClose: () => void;
  onDone: (done: ExemplarDone) => void;
}) {
  const qc = useQueryClient();
  const reduced = useReducedMotion();
  const ids = { name: useId(), character: useId(), move: useId(), palette: useId(), look: useId() };
  const list = useQuery({ queryKey: ['exemplars'], queryFn: api.exemplars, staleTime: 60_000 });
  const [style, setStyle] = useState<StyleFilter>('all');
  const [kind, setKind] = useState('');
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const kinds = useMemo(() => [...new Set((list.data?.items ?? []).map((e) => e.kind))], [list.data]);
  const items = useMemo(
    () => (list.data?.items ?? []).filter((e) => inFilter(e, style) && (!kind || e.kind === kind)),
    [list.data, style, kind],
  );
  const picked = list.data?.items.find((e) => e.name === pickedName) ?? items[0] ?? null;
  // an effect of a place (torch, campfire, waterfall mist) is made with no character: it is not set up on a move
  const onPlace = picked !== null && !picked.move;

  // look: the exemplar's own, or a style pack it is put in (its grade, palette, shading and outlines)
  const packs = list.data?.stylePacks ?? [];
  const [look, setLook] = useState('');
  const lookPack = look && look !== picked?.style ? (packs.find((p) => p.id === look) ?? null) : null;
  // colour: the exemplar's own (or the pack's) until the user picks one
  const [palette, setPalette] = useState<string | null>(null);
  const defaultPalette = lookPack?.palette ?? picked?.palette ?? '';
  const paletteName = palette ?? defaultPalette;

  // character and move: the open effect's character, else the humanoid; the move the exemplar is made on, else the nearest
  const characters = useQuery({ queryKey: ['characters', projectId], queryFn: () => api.characters(projectId) });
  const choices = (characters.data ?? []).filter((c) => c.source !== NO_CHARACTER);
  const [pickedCharacter, setPickedCharacter] = useState<string | null>(null);
  const characterId =
    pickedCharacter ??
    choices.find((c) => c.id === effect?.characterId)?.id ??
    choices.find((c) => c.source === HUMANOID)?.id ??
    choices[0]?.id ??
    null;
  const character = useQuery({ queryKey: ['character', characterId], queryFn: () => api.character(characterId!), enabled: characterId !== null });
  const moves = (character.data?.moves ?? []).filter((m) => m.animation);
  const [pickedMove, setPickedMove] = useState<{ characterId: string; exemplar: string; id: string } | null>(null);
  const asMade = (m: Move) => character.data?.source === HUMANOID && m.animation === picked?.move;
  const defaultMove = picked
    ? (moves.find(asMade) ?? bestMove(moves, { name: picked.move ?? '', role: picked.role === 'shot' ? 'shot' : picked.role === 'buff' ? 'cast' : 'strike' }))
    : null;
  const moveId = onPlace
    ? null
    : pickedMove && pickedMove.characterId === characterId && pickedMove.exemplar === picked?.name
      ? pickedMove.id
      : (defaultMove?.id ?? null);

  const [name, setName] = useState<string | null>(null);
  const effectName = name ?? (picked ? plainTitle(picked) : '');
  const [warnings, setWarnings] = useState<{ done: ExemplarDone; list: string[] } | null>(null);

  const run = useMutation({
    mutationFn: async (): Promise<ExemplarDone> => {
      const input = {
        exemplar: picked!.name,
        ...(lookPack ? { stylePack: lookPack.id } : {}),
        ...(paletteName && paletteName !== defaultPalette ? { palette: paletteName } : {}),
        ...(moveId ? { moveId } : {}),
      };
      if (mode === 'create') {
        const made = await api.createFromExemplar(projectId, { ...input, name: effectName.trim() || plainTitle(picked!) });
        return { mode, effect: made.effect, warnings: made.warnings };
      }
      const used = await api.useExemplar(effect!.id, input);
      return { mode, effect: used.effect, version: used.version, warnings: used.warnings };
    },
    onSuccess: (done) => {
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['characters', projectId] });
      void qc.invalidateQueries({ queryKey: ['character'] });
      if (done.warnings.length > 0) setWarnings({ done, list: done.warnings });
      else onDone(done);
    },
  });

  if (warnings) {
    return (
      <Modal
        title="Made, with stand-ins"
        onClose={() => onDone(warnings.done)}
        onSubmit={() => onDone(warnings.done)}
        actions={
          <button type="submit" className={ui.primary} autoFocus>
            {mode === 'create' ? 'Open the new effect' : 'Show it'}
          </button>
        }
      >
        <ul className={dialogCss.body} data-testid="exemplar-warnings">
          {warnings.list.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </Modal>
    );
  }

  const palettes = list.data?.palettes ?? [];
  const busy = run.isPending;
  const submitLabel = mode === 'create' ? 'Create effect' : 'Use this exemplar';
  return (
    <Modal
      wide
      title={mode === 'create' ? 'New effect from a hero exemplar' : 'Start from a hero exemplar'}
      onClose={onClose}
      onSubmit={() => {
        if (picked && !busy && (mode === 'use' || effectName.trim())) run.mutate();
      }}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.primary} disabled={!picked || busy || (mode === 'create' && !effectName.trim())}>
            {busy ? 'Working' : submitLabel}
          </button>
        </>
      }
    >
      <p className={dialogCss.body}>
        {mode === 'create'
          ? `${list.data?.items.length ?? 'The'} finished effects, one per common kind and style, each worked until it holds up next to its reference. Pick one, set its colour and the character it plays on, and it becomes a new effect you can change.`
          : `The exemplar becomes the next version of ${effect?.name ?? 'this effect'}: its layers, timing, stage and camera, in the colour and on the move you pick. Older versions stay; the sounds of this effect stay.`}
      </p>
      {list.isPending ? (
        <p className={dialogCss.body}>Loading the exemplars</p>
      ) : list.isError ? (
        <div className={ui.error} role="alert">
          {errorMessage(list.error)}
        </div>
      ) : (
        <div className={css.layout}>
          <div className={css.browse}>
            <div className={ui.segmented} role="group" aria-label="Style">
              {STYLES.map((s) => (
                <button key={s.id} type="button" aria-pressed={style === s.id} onClick={() => setStyle(s.id)}>
                  {s.label} {(list.data?.items ?? []).filter((e) => inFilter(e, s.id)).length}
                </button>
              ))}
            </div>
            <select className={ui.input} aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="exemplar-kind">
              <option value="">Every kind</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {words(k)}
                </option>
              ))}
            </select>
            <ul className={css.grid} aria-label="Hero exemplars" data-testid="exemplar-grid">
              {items.map((e) => (
                <li key={e.name}>
                  <button
                    type="button"
                    className={css.tile}
                    aria-pressed={picked?.name === e.name}
                    data-testid={`exemplar-${e.name}`}
                    onClick={() => {
                      setPickedName(e.name);
                      setPalette(null);
                      setLook('');
                      setName(null);
                    }}
                    onMouseEnter={() => setHover(e.name)}
                    onMouseLeave={() => setHover((h) => (h === e.name ? null : h))}
                    onFocus={() => setHover(e.name)}
                    onBlur={() => setHover((h) => (h === e.name ? null : h))}
                  >
                    <Clip item={e} play={!reduced || hover === e.name} />
                    <span className={css.tileTitle}>{plainTitle(e)}</span>
                    <span className={css.tileMeta}>
                      {styleName(e.style, packs)} · {words(e.kind)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {picked && (
            <div className={css.detail} data-testid="exemplar-detail">
              <Clip key={picked.name} item={picked} play large />
              <div>
                <h3 className={css.detailTitle}>{plainTitle(picked)}</h3>
                <div className={css.tileMeta}>
                  {styleName(picked.style, packs)} · {words(picked.kind)}
                  {picked.move ? ` · on ${words(picked.move)}` : ''} · {picked.layers} layers
                  {picked.length ? ` · ${picked.length.toFixed(1)} s` : ''}
                </div>
              </div>
              <p className={css.what}>{cardWhat(picked.card)}</p>
              {cardWhy(picked.card) && <p className={css.why}>{cardWhy(picked.card)}</p>}
              {mode === 'create' && (
                <div className={dialogCss.field}>
                  <label htmlFor={ids.name} className={ui.label}>
                    Name
                  </label>
                  <input id={ids.name} className={ui.input} value={effectName} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </div>
              )}
              {packs.length > 0 && (
                <div className={dialogCss.field}>
                  <label htmlFor={ids.look} className={ui.label}>
                    Look
                  </label>
                  <select
                    id={ids.look}
                    className={ui.input}
                    value={lookPack ? look : ''}
                    onChange={(e) => {
                      setLook(e.target.value);
                      setPalette(null);
                    }}
                    data-testid="exemplar-look"
                  >
                    <option value="">{styleName(picked.style, packs)} (as made)</option>
                    {packs
                      .filter((p) => p.id !== picked.style)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                  </select>
                  {lookPack && <p className={css.hint}>{lookPack.description}</p>}
                </div>
              )}
              <div className={dialogCss.field}>
                <span id={ids.palette} className={ui.label}>
                  Colour
                </span>
                <div className={css.palettes} role="radiogroup" aria-labelledby={ids.palette}>
                  {palettes.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      role="radio"
                      aria-checked={paletteName === p.name}
                      className={css.palette}
                      title={`${words(p.name)}: ${p.description}${p.name === picked.palette ? ' (as made)' : ''}`}
                      onClick={() => setPalette(p.name)}
                    >
                      <Swatch palette={p} />
                      <span>{words(p.name)}</span>
                    </button>
                  ))}
                </div>
              </div>
              {onPlace ? (
                <p className={css.hint}>Plays on its own, with no character: an effect of a place.</p>
              ) : (
                <>
                  <div className={css.pair}>
                    <div className={dialogCss.field}>
                      <label htmlFor={ids.character} className={ui.label}>
                        Character
                      </label>
                      <select id={ids.character} className={ui.input} value={characterId ?? ''} onChange={(e) => setPickedCharacter(e.target.value)}>
                        {choices.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={dialogCss.field}>
                      <label htmlFor={ids.move} className={ui.label}>
                        Move
                      </label>
                      <select
                        id={ids.move}
                        className={ui.input}
                        value={moveId ?? ''}
                        disabled={moves.length === 0}
                        onChange={(e) => characterId && setPickedMove({ characterId, exemplar: picked.name, id: e.target.value })}
                      >
                        {moves.length === 0 && <option value="">{character.isPending ? 'Loading moves' : 'No moves'}</option>}
                        {moves.map((m) => (
                          <option key={m.id} value={m.id}>
                            {words(m.name)}
                            {asMade(m) ? ' (as made)' : ''}
                            {m.events?.contact ? ` · contact ${m.events.contact.t.toFixed(2)} s` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className={css.hint}>
                    {moveId && defaultMove && moveId === defaultMove.id && asMade(defaultMove)
                      ? 'Plays on the move it was made on.'
                      : 'Set up on this move: impact at its contact, the trail on its swing, sizes by its reach.'}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {(run.isError || characters.isError) && (
        <div className={ui.error} role="alert">
          {errorMessage(run.error ?? characters.error)}
        </div>
      )}
    </Modal>
  );
}
