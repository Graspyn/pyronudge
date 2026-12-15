import type { FxGraph } from '@fx/shared';
import { useEffect, useRef, useState } from 'react';
import { ContextMenu, type ContextItem } from '../components/Menu';
import { CloseIcon, PauseIcon, PlayIcon } from '../icons';
import { graphLength, groupStarts, layerLife, layerName, layerStart, num, round6, snapTime } from './graph';
import type { FxPlayer } from './player';
import type { StageMarker } from './StagePanel';
import css from './Studio.module.css';

export type BarChange = (index: number, patch: { life?: number }, group: string) => void;
/** How a click changes the selection: replace it, toggle one bar (Ctrl/Cmd), extend a range (Shift). */
export type SelectMode = 'one' | 'toggle' | 'range';

let gesture = 0;

/** Ticks for the ruler: every 0.1 s up to 2 s, every 0.5 s above. */
function ticks(length: number): number[] {
  const step = length <= 2 ? 0.1 : length <= 6 ? 0.5 : 1;
  const out: number[] = [];
  for (let t = 0; t <= length + 1e-9; t += step) out.push(round6(t));
  return out;
}

/**
 * Calls `apply` with the time in the effect `fps` times a second while the page shows it, without a React update:
 * the playheads and time readouts write their element directly. A React update 20 or 30 times a second would compete
 * with the player for the thread and could hold back a page change (a transition waiting behind the updates).
 */
export function useFollowPlay(player: FxPlayer, length: number, apply: (t: number) => void, fps = 30) {
  const latest = useRef(apply);
  useEffect(() => {
    latest.current = apply;
  });
  useEffect(() => {
    let raf = 0;
    let last = -Infinity;
    const loop = (now: number) => {
      if (now - last >= 1000 / fps) {
        last = now;
        latest.current(player.currentTime(length));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [player, length, fps]);
}

/** Whether the player holds the effect, re-rendering only when that changes. */
export function useHeld(player: FxPlayer): boolean {
  const [held, setHeld] = useState(() => player.isHeld());
  useFollowPlay(player, 1, () => setHeld(player.isHeld()), 10);
  return held;
}

/**
 * One bar per layer from `start` for `life` seconds on a time axis of `graph.length`, a marker at `graph.impact`,
 * and a playhead. Dragging a bar moves `start`, dragging its right end changes `life` (snapped to 1/60 s, Alt for
 * no snapping).
 */
export function Timeline({
  graph,
  ids,
  hidden,
  selected,
  selection,
  readOnly,
  player,
  time,
  onSelect,
  onBarChange,
  onBarsMove,
  onCommit,
  onDelete,
  onDuplicate,
  onToggleHidden,
  onInspect,
  markers = [],
  below,
}: {
  graph: FxGraph;
  /** The characters' animation events (windup, contact, release, recover) as thin marks on the ruler. */
  markers?: StageMarker[];
  ids: string[];
  hidden: ReadonlySet<string>;
  selected: string | null;
  /** Every selected layer, `selected` included. */
  selection: ReadonlySet<string>;
  readOnly: boolean;
  player: FxPlayer;
  /** Draws the playhead at this time instead of following the player (tests). */
  time?: number;
  onSelect: (id: string, mode?: SelectMode) => void;
  onBarChange: BarChange;
  /** Moves `start` of one or several bars (index to new start); one drag shares one `group`. */
  onBarsMove: (starts: Map<number, number>, group: string) => void;
  onCommit: () => void;
  onDelete: (ids: string[]) => void;
  onDuplicate: (ids: string[]) => void;
  onToggleHidden: (ids: string[]) => void;
  onInspect: (id: string) => void;
  /** More rows under the layers on the same time axis (the Sound group), with the axis length and its end time. */
  below?: { node: (axis: number) => React.ReactNode; end: number };
}) {
  const length = graphLength(graph);
  // the axis also shows bars that run past the effect's length
  const axis = Math.max(
    length,
    ...graph.layers.map((l) => layerStart(l) + (layerLife(l) ?? 0)),
    below?.end ?? 0,
    0.1,
  );
  const impact = num(graph.impact, -1);
  const area = useRef<HTMLDivElement>(null);
  const scrub = useRef(false);
  const pct = (t: number) => `${(Math.max(0, t) / axis) * 100}%`;

  const timeAt = (clientX: number) => {
    const r = area.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return Math.min(length, Math.max(0, ((clientX - r.left) / r.width) * axis));
  };

  const scrubTo = (clientX: number) => player.seek(round6(timeAt(clientX)));

  const [menu, setMenu] = useState<{ x: number; y: number; id: string; from: HTMLElement | null } | null>(null);

  const openMenu = (id: string, x: number, y: number, from: HTMLElement | null) => {
    if (!selection.has(id)) onSelect(id, 'one');
    setMenu({ x, y, id, from });
  };

  /** The layers a menu action applies to: the whole selection when the bar belongs to it. */
  const targets = (id: string) => (selection.has(id) ? ids.filter((x) => selection.has(x)) : [id]);

  const menuItems = (id: string): ContextItem[] => {
    const t = targets(id);
    const many = t.length > 1;
    const allHidden = t.every((x) => hidden.has(x));
    return [
      { label: many ? `Delete ${t.length} layers` : 'Delete', onSelect: () => onDelete(t), disabled: readOnly },
      { label: many ? `Duplicate ${t.length} layers` : 'Duplicate', onSelect: () => onDuplicate(t), disabled: readOnly },
      { label: allHidden ? 'Show' : 'Hide', onSelect: () => onToggleHidden(t) },
      { label: 'Select in inspector', onSelect: () => onInspect(id) },
    ];
  };

  const startBarDrag = (e: React.PointerEvent, index: number, mode: 'move' | 'life') => {
    if (e.button !== 0) return;
    const id = ids[index]!;
    if (mode === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSelect(id, e.shiftKey ? 'range' : 'toggle');
      return;
    }
    const inSelection = selection.has(id);
    if (!inSelection) onSelect(id, 'one');
    if (readOnly) {
      if (inSelection && selection.size > 1) onSelect(id, 'one');
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const layer = graph.layers[index]!;
    const r = area.current?.getBoundingClientRect();
    if (!r) return;
    const x0 = e.clientX;
    const s0 = layerStart(layer);
    // a bar inside a multi-selection drags the whole selection
    const origin = new Map<number, number>();
    if (mode === 'move') {
      if (selection.has(id)) ids.forEach((x, i) => selection.has(x) && origin.set(i, layerStart(graph.layers[i]!)));
      else origin.set(index, s0);
    }
    const l0 = layerLife(layer) ?? 0;
    const group = `bar:${++gesture}`;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.clientX !== x0) moved = true;
      const dt = ((ev.clientX - x0) / r.width) * axis;
      if (mode === 'move') onBarsMove(groupStarts(origin, index, snapTime(s0 + dt, ev.altKey)), group);
      else onBarChange(index, { life: Math.max(snapTime(l0 + dt, ev.altKey), ev.altKey ? 0.001 : 1 / 60) }, group);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      onCommit();
      // a click without a drag on a bar of a multi-selection selects just that bar (a drag moves the whole selection)
      if (!moved && inSelection && selection.size > 1) onSelect(id, 'one');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  return (
    <section className={css.timeline} aria-label="Timeline">
      <div className={css.timelineHead}>
        <div className={css.headSlot}>
          <PlayButton player={player} length={length} />
          <span className={css.timelineCount} data-testid="timeline-count">
            {graph.layers.length} {graph.layers.length === 1 ? 'layer' : 'layers'}
            {selection.size > 0 && (
              <>
                <br />
                {selection.size} selected
              </>
            )}
          </span>
        </div>
        <div
          className={css.ruler}
          data-testid="ruler"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            scrub.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            scrubTo(e.clientX);
          }}
          onPointerMove={(e) => scrub.current && scrubTo(e.clientX)}
          onPointerUp={() => (scrub.current = false)}
        >
          {markers.map((m) => (
            <span
              key={`${m.slot}:${m.event}`}
              className={`${css.eventMark} ${m.slot === 'target' ? css.eventMarkTarget : ''}`}
              style={{ left: pct(m.time) }}
              title={`${m.slot === 'target' ? 'Target' : 'Performer'} ${m.event} at ${m.time.toFixed(2)} s`}
              data-testid="event-marker"
              data-event={`${m.slot === 'target' ? 'target:' : ''}${m.event}`}
            />
          ))}
          {ticks(axis).map((t) => (
            <span key={t} className={css.tick} style={{ left: pct(t) }}>
              {Math.abs(t * 10 - Math.round(t * 10)) < 1e-6 && Math.round(t * 10) % (axis <= 2 ? 2 : 1) === 0 ? t.toFixed(1) : ''}
            </span>
          ))}
        </div>
        <span className={css.timelineLength} title="Effect length">
          {length.toFixed(2)} s
        </span>
      </div>
      <div className={css.tracks}>
        {graph.layers.length === 0 && <p className={css.inspectorEmpty}>No layers yet, so nothing on the timeline.</p>}
        {graph.layers.map((l, i) => {
          const id = ids[i]!;
          const s = layerStart(l);
          const life = layerLife(l);
          const w = life === null ? Math.min(0.05, axis * 0.03) : life;
          const isSel = selection.has(id);
          const isHidden = hidden.has(id);
          const name = layerName(l);
          return (
            <div
              key={id}
              className={[
                css.track,
                selected === id ? css.trackSelected : '',
                isSel ? css.trackInSelection : '',
                isHidden ? css.trackHidden : '',
              ].join(' ')}
              data-testid="track"
              aria-selected={isSel}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(id, e.clientX, e.clientY, null);
              }}
            >
              <div className={css.labelCell}>
                <button
                  type="button"
                  className={css.trackName}
                  onClick={(e) => onSelect(id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'one')}
                  title={name}
                >
                  {name}
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    className={css.trackRemove}
                    data-testid="track-remove"
                    aria-label={`Delete layer ${i + 1} (${name})`}
                    title="Delete (Del)"
                    onClick={() => onDelete([id])}
                  >
                    <CloseIcon size={10} />
                  </button>
                )}
              </div>
              <div className={css.trackLane}>
                <div
                  className={`${css.bar} ${life === null ? css.barShort : ''} ${isHidden ? css.barHidden : ''}`}
                  style={{ left: pct(s), width: pct(w) }}
                  data-testid="bar"
                  data-selected={isSel}
                  data-hidden={isHidden}
                  tabIndex={0}
                  aria-label={`${name}: from ${s.toFixed(3)} s for ${(life ?? 0).toFixed(3)} s${isHidden ? ', hidden' : ''}`}
                  aria-haspopup="menu"
                  onPointerDown={(e) => startBarDrag(e, i, 'move')}
                  onKeyDown={(e) => {
                    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu(id, r.left + Math.min(16, r.width / 2), r.bottom, e.currentTarget);
                    } else if (e.key === 'Enter') {
                      onSelect(id, 'one');
                    }
                  }}
                >
                  {!readOnly && life !== null && (
                    <span
                      className={css.barEnd}
                      data-testid="bar-end"
                      onPointerDown={(e) => startBarDrag(e, i, 'life')}
                    />
                  )}
                </div>
              </div>
              <span className={css.trackPad} />
            </div>
          );
        })}
        {below?.node(axis)}
        <div className={css.overlay} aria-hidden="true">
          <div className={css.trackName} />
          <div className={css.overlayLane} ref={area}>
            {impact >= 0 && <div className={css.impact} style={{ left: pct(impact) }} title="Impact" />}
            <Playhead player={player} length={length} axis={axis} time={time} />
          </div>
          <span className={css.trackPad} />
        </div>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Layer actions"
          items={menuItems(menu.id)}
          returnFocus={menu.from}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}

/** Play / hold. Follows the player on its own, so the timeline around it does not re-render while the effect plays. */
function PlayButton({ player, length }: { player: FxPlayer; length: number }) {
  const held = useHeld(player);
  return (
    <button
      type="button"
      className={css.playButton}
      aria-label={held ? 'Play (Space)' : 'Hold (Space)'}
      title={held ? 'Play (Space)' : 'Hold at the current time (Space)'}
      onClick={() => (held ? player.play() : player.seek(round6(player.currentTime(length))))}
    >
      {held ? <PlayIcon size={12} /> : <PauseIcon size={12} />}
    </button>
  );
}

/** The playhead: the only part of the timeline that moves while the effect plays. */
function Playhead({ player, length, axis, time }: { player: FxPlayer; length: number; axis: number; time?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const show = (t: number) => {
    const d = el.current;
    if (!d) return;
    const left = `${(Math.max(0, t) / axis) * 100}%`;
    if (d.style.left !== left) d.style.left = left;
    d.dataset.frame = String(Math.round(t * 60));
  };
  useFollowPlay(player, length, (t) => show(time ?? t));
  return <div ref={el} className={css.playhead} data-testid="playhead" />;
}
