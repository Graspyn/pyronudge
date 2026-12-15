import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { HUMANOID, NO_CHARACTER, stageCharacterOf, type FxGraph, type Move, type MoveAnalysis } from '@fx/shared';
import { api, ApiRequestError, errorMessage } from '../api';
import { RowMenu } from '../components/Menu';
import { Shell } from '../components/Shell';
import ui from '../components/ui.module.css';
import { ErrorState } from '../components/States';
import { PauseIcon, PlayIcon, PlusIcon } from '../icons';
import { NotFoundPage } from '../pages/NotFoundPage';
import type { FxPlayer, PlayerGuide } from '../studio/player';
import { useFollowPlay } from '../studio/Timeline';
import { usePlayer } from '../studio/usePlayer';
import css from './Characters.module.css';
import { RetargetDialog } from './RetargetDialog';
import { Turntable } from './Turntable';

// The character page (docs/archive/specs/50-character-first.md, section 4): the moves on the left, the selected move playing on
// the stage in the middle with its measured events as markers (drag one to correct it) and the weapon tip's arc as a
// thin line, and on the right the effects made for that move.

const EVENT_COLORS: Record<string, string> = {
  windup: '#e8c547',
  contact: '#e5534b',
  release: '#e5534b',
  recover: '#57c27a',
  land: '#4aa3df',
  step_l: '#8b95a5',
  step_r: '#8b95a5',
  turn: '#b48ee0',
};
const ARC_COLOR = '#f2f2f2';
/** The target stands where the measurement put it (fx_motion.gd TARGET_DISTANCE). */
const TARGET_DISTANCE = 1.1;
/** From the side, level with the swing: the arc lies in the picture's plane for most moves. */
const SIDE_CAMERA = { yaw: 0, pitch: 8, distance: 38, target: [0.4, 1.3, 0] as [number, number, number] };

const words = (s: string) => s.replaceAll('_', ' ');
const colorOf = (event: string) => EVENT_COLORS[event] ?? '#4aa3df';
const seconds = (t: number) => `${t.toFixed(2)} s`;

/** The graph that shows a move on the stage: no layers, the character at the origin facing +X, the target in front. */
export function moveGraph(source: string, move: Pick<Move, 'animation' | 'length' | 'loop'>, events: Record<string, number>): FxGraph {
  const length = Math.max(0.2, move.length || 1);
  return {
    format: 'fxgraph',
    version: '0.2',
    name: 'Move preview',
    length,
    impact: 0,
    role: 'buff',
    layers: [],
    stage: {
      performer: { character: stageCharacterOf(source), animation: move.animation, start: 0, position: [0, 0, 0], facing: 0, events },
      target: { character: 'default:target', animation: 'idle', start: 0, position: [TARGET_DISTANCE, 0, 0], facing: 180 },
    },
  } as FxGraph;
}

/** The weapon tip's arc as a line and a dot at every event the arc passes, in the stage's space. */
export function moveGuide(a: MoveAnalysis | null): PlayerGuide | null {
  const arc = a?.shape.arc;
  if (!a || !arc || arc.points.length < 2) return null;
  const points = arc.points.map((p) => [p[1], p[2], p[3]] as [number, number, number]);
  const markers: NonNullable<PlayerGuide['markers']> = [];
  for (const [name, e] of Object.entries(a.events)) {
    const i = arc.points.findIndex((p) => p[0] >= e.t);
    if (i < 0 || (i === 0 && arc.points[0]![0] > e.t + 1e-6)) continue;
    const p = arc.points[i]!;
    markers.push({ p: [p[1], p[2], p[3]], color: colorOf(name) });
  }
  return { lines: [{ points, color: ARC_COLOR }], markers };
}

export function CharacterPage() {
  const { projectId = '', characterId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => api.project(projectId) });
  const character = useQuery({ queryKey: ['character', characterId], queryFn: () => api.character(characterId) });
  const effects = useQuery({ queryKey: ['effects', projectId], queryFn: () => api.effects(projectId) });

  const moves = character.data?.moves ?? [];
  const asked = params.get('move');
  const move = moves.find((m) => m.id === asked) ?? moves.find((m) => m.role === 'strike') ?? moves[0] ?? null;
  const select = (m: Move) => setParams({ move: m.id }, { replace: true });

  const analysis = useQuery({
    queryKey: ['move-analysis', move?.id],
    queryFn: () => api.moveAnalysis(move!.id),
    enabled: !!move && character.data?.source !== NO_CHARACTER,
  });
  const a = analysis.data?.analysis ?? null;

  const readOnly = !!project.data?.archivedAt;
  const create = useMutation({
    mutationFn: () =>
      api.createEffect(projectId, { name: `${character.data!.name} ${words(move!.name)}`.slice(0, 120), moveId: move!.id }),
    onSuccess: ({ effect }) => {
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['characters', projectId] });
      void qc.invalidateQueries({ queryKey: ['character', characterId] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void navigate(`/p/${projectId}/e/${effect.id}`);
    },
  });
  const [retarget, setRetarget] = useState<string | null>(null);
  const duplicate = useMutation({
    mutationFn: (id: string) => api.duplicateEffect(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['character', characterId] });
    },
  });
  const correct = useMutation({
    mutationFn: (events: Record<string, number | null>) => api.setMoveEvents(move!.id, events),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['move-analysis', move?.id] });
      void qc.invalidateQueries({ queryKey: ['character', characterId] });
    },
  });

  if (character.error instanceof ApiRequestError && character.error.status === 404) return <NotFoundPage what="character" />;

  const c = character.data;
  const crumbs = [
    { label: 'Projects', to: '/' },
    { label: project.data?.name ?? '', to: `/p/${projectId}` },
    { label: c?.name ?? '' },
  ];
  const mine = (effects.data ?? []).filter((e) => move && e.moveId === move.id);
  const retargeting = mine.find((e) => e.id === retarget) ?? null;

  return (
    <Shell crumbs={crumbs}>
      {character.isError ? (
        <ErrorState error={character.error} what="character" onRetry={() => void character.refetch()} />
      ) : (
        <div className={css.page}>
          <aside className={css.side} aria-label="Moves">
            <div className={css.sideHead}>
              {c && <Turntable character={c} size="small" />}
              <span className={ui.capsLabel}>Moves</span>
            </div>
            <ul className={css.moves} role="listbox" aria-label="Moves">
              {moves.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={m.id === move?.id}
                    className={css.move}
                    onClick={() => select(m)}
                    data-testid="move"
                  >
                    <span className={css.moveName}>{m.animation ? words(m.name) : m.name}</span>
                    {m.length > 0 && <span className={css.moveMeta}>{m.length.toFixed(2)} s</span>}
                    <span className={css.moveMeta} title="Effects">
                      {m.effectCount}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <section className={css.centre} aria-label="Preview">
            {c && move ? (
              <MovePreview
                key={move.id}
                source={c.source}
                move={move}
                analysis={a}
                readOnly={readOnly || correct.isPending}
                onCorrect={(events) => correct.mutate(events)}
              />
            ) : (
              <div className={css.viewport} />
            )}
            {correct.isError && (
              <div className={ui.error} role="alert">
                {errorMessage(correct.error)}
              </div>
            )}
            {analysis.isError && (
              <div className={ui.error} role="alert">
                {errorMessage(analysis.error)}
              </div>
            )}
          </section>

          <aside className={css.side} aria-label="Effects of this move">
            <div className={css.sideHead}>
              <span className={ui.capsLabel}>Effects{move ? ` · ${words(move.name)}` : ''}</span>
            </div>
            <div className={css.sideAction}>
              <button type="button" className={ui.primary} disabled={!move || readOnly || create.isPending} onClick={() => create.mutate()}>
                <PlusIcon />
                New effect for this move
              </button>
              {create.isError && (
                <div className={ui.error} role="alert">
                  {errorMessage(create.error)}
                </div>
              )}
            </div>
            {mine.length === 0 ? (
              <p className={css.sideNote}>No effects for this move yet.</p>
            ) : (
              <ul className={css.effects}>
                {mine.map((e) => (
                  <li key={e.id} className={css.effect}>
                    <Link to={`/p/${projectId}/e/${e.id}`} className={`${ui.rowLink} mono`}>
                      {e.name}
                    </Link>
                    <span className={css.moveMeta}>v{e.latestVersion}</span>
                    {!readOnly && (
                      <RowMenu
                        label={`Actions for ${e.name}`}
                        items={[
                          { label: 'Open', onSelect: () => void navigate(`/p/${projectId}/e/${e.id}`) },
                          { label: 'Duplicate', onSelect: () => duplicate.mutate(e.id) },
                          { label: 'Use on another character', onSelect: () => setRetarget(e.id) },
                        ]}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      )}
      {retargeting && (
        <RetargetDialog
          projectId={projectId}
          effect={retargeting}
          from={move ?? null}
          onClose={() => setRetarget(null)}
          onDone={(id) => {
            setRetarget(null);
            void navigate(`/p/${projectId}/e/${id}`);
          }}
        />
      )}
    </Shell>
  );
}

/** The selected move on the stage, the arc toggle, and its time line with the event markers. */
function MovePreview({
  source,
  move,
  analysis,
  readOnly,
  onCorrect,
}: {
  source: string;
  move: Move;
  analysis: MoveAnalysis | null;
  readOnly: boolean;
  onCorrect: (events: Record<string, number | null>) => void;
}) {
  const { player, state, iframe } = usePlayer();
  const host = useRef<HTMLDivElement>(null);
  const [arcOn, setArcOn] = useState(true);
  const [held, setHeld] = useState(false);
  const none = source === NO_CHARACTER;
  const length = Math.max(0.2, move.length || 1);
  const events = useMemo(() => Object.fromEntries(Object.entries(move.events ?? {}).map(([k, e]) => [k, e.t])), [move.events]);

  useEffect(() => {
    if (none) return;
    const el = host.current;
    if (!el) return;
    iframe.attach(el, { fill: true });
    return () => {
      iframe.detach(el);
      iframe.setGuide(null);
    };
  }, [iframe, none]);

  // from the side once the player runs (the studio puts its own camera back when it opens)
  useEffect(() => {
    if (!none && state.status === 'ready') player.setCamera(SIDE_CAMERA);
  }, [player, state.status, none]);

  useEffect(() => {
    if (none) return;
    player.load(moveGraph(source, move, events));
  }, [player, source, move, events, none]);

  useEffect(() => {
    if (none) return;
    player.setGuide(arcOn ? moveGuide(analysis) : null);
  }, [player, analysis, arcOn, none]);

  if (none) {
    return (
      <div className={css.viewport}>
        <p className={css.viewportNote}>
          No character: effects here play without a body, so there is nothing to preview. They are listed on the right.
        </p>
      </div>
    );
  }

  const seek = (t: number) => {
    player.seek(Math.min(length, Math.max(0, t)));
    setHeld(true);
  };

  return (
    <>
      <div className={css.viewport} ref={host} data-testid="character-viewport">
        {state.status === 'missing' && (
          <p className={css.viewportNote}>The preview needs the player build. Run npm run setup.</p>
        )}
        {state.status === 'loading' && <p className={css.viewportNote}>Loading player</p>}
      </div>
      <div className={css.controls}>
        <button
          type="button"
          className={ui.iconButton}
          aria-label={held ? 'Play' : 'Pause'}
          onClick={() => {
            if (held) {
              player.play();
              setHeld(false);
            } else seek(player.currentTime(length));
          }}
        >
          {held ? <PlayIcon /> : <PauseIcon />}
        </button>
        <MoveTime player={player} length={length} />
        <div className={ui.spacer} />
        {source === HUMANOID || analysis?.shape.arc ? (
          <label className={ui.label}>
            <input type="checkbox" checked={arcOn} onChange={(e) => setArcOn(e.target.checked)} /> Arc
          </label>
        ) : null}
      </div>
      <EventTrack
        length={length}
        player={player}
        move={move}
        readOnly={readOnly}
        onSeek={seek}
        onMove={(name, t) => onCorrect({ [name]: Math.round(t * 1000) / 1000 })}
        onReset={(name) => onCorrect({ [name]: null })}
      />
    </>
  );
}

/** The move's time line: phases, a playhead, and a marker per event. Drag a marker to set its time by hand. */
function EventTrack({
  length,
  player,
  move,
  readOnly,
  onSeek,
  onMove,
  onReset,
}: {
  length: number;
  player: FxPlayer;
  move: Move;
  readOnly: boolean;
  onSeek: (t: number) => void;
  onMove: (event: string, t: number) => void;
  onReset: (event: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ name: string; t: number } | null>(null);
  const at = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.min(length, Math.max(0, ((clientX - r.left) / Math.max(1, r.width)) * length));
  };
  const pct = (t: number) => `${(Math.min(length, Math.max(0, t)) / length) * 100}%`;
  const list = Object.entries(move.events ?? {}).sort((x, y) => x[1].t - y[1].t);
  // labels of events close together go on alternating rows
  const row = new Map<string, number>();
  list.forEach(([name, e], i) => {
    const prev = list[i - 1];
    row.set(name, prev && (e.t - prev[1].t) / length < 0.09 ? 1 - (row.get(prev[0]) ?? 0) : 0);
  });

  return (
    <div className={css.controls} style={{ display: 'block' }}>
      <div
        ref={box}
        className={css.track}
        data-testid="event-track"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          onSeek(at(e.clientX));
        }}
      >
        <div className={css.trackLine} />
        {(move.phases ?? []).map((p) => (
          <span key={p.name} className={css.phase} style={{ left: pct(p.start), width: `calc(${pct(p.end)} - ${pct(p.start)})` }}>
            {words(p.name)}
          </span>
        ))}
        <MovePlayhead player={player} length={length} />
        {list.map(([name, e]) => {
          const t = drag?.name === name ? drag.t : e.t;
          return (
            <button
              key={name}
              type="button"
              className={`${css.marker} ${e.source === 'user' ? css.markerUser : ''}`}
              style={{ left: pct(t) }}
              disabled={readOnly}
              data-testid={`marker-${name}`}
              aria-label={`${words(name)} at ${seconds(t)}${e.source === 'user' ? ', set by hand' : ''}. Drag to correct it.`}
              title={e.source === 'user' ? 'Set by hand. Double-click to go back to the measurement.' : 'Measured. Drag to correct it.'}
              onPointerDown={(ev) => {
                ev.currentTarget.setPointerCapture(ev.pointerId);
                setDrag({ name, t: e.t });
              }}
              onPointerMove={(ev) => {
                if (drag?.name !== name) return;
                const next = at(ev.clientX);
                setDrag({ name, t: next });
                onSeek(next);
              }}
              onPointerUp={() => {
                if (drag?.name === name && Math.abs(drag.t - e.t) > 0.0005) onMove(name, drag.t);
                setDrag(null);
              }}
              onDoubleClick={() => e.source === 'user' && onReset(name)}
              onKeyDown={(ev) => {
                if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
                ev.preventDefault();
                const step = ev.shiftKey ? 0.1 : 1 / 60;
                onMove(name, Math.min(length, Math.max(0, e.t + (ev.key === 'ArrowRight' ? step : -step))));
              }}
            >
              <span className={css.markerLabel} style={{ top: row.get(name) ? 14 : 0 }}>
                {words(name)}
              </span>
              <span className={css.markerDot} style={{ background: colorOf(name) }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The move's time readout. It follows the player on its own: were the page to hold the time, the whole character page
 * would re-render 20 times a second, on the thread the player runs on (and a page change could wait behind it).
 */
function MoveTime({ player, length }: { player: FxPlayer; length: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useFollowPlay(
    player,
    length,
    (time) => {
      const text = `${seconds(time)} / ${seconds(length)}`;
      if (el.current && el.current.textContent !== text) el.current.textContent = text;
    },
    20,
  );
  return <span ref={el} className={css.time} data-testid="move-time" />;
}

/** The playhead of the move's time line, following the player on its own. */
function MovePlayhead({ player, length }: { player: FxPlayer; length: number }) {
  const el = useRef<HTMLDivElement>(null);
  useFollowPlay(player, length, (time) => {
    const left = `${(Math.min(length, Math.max(0, time)) / length) * 100}%`;
    if (el.current && el.current.style.left !== left) el.current.style.left = left;
  });
  return <div ref={el} className={css.playhead} />;
}
