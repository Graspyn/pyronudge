import { useState, useSyncExternalStore } from 'react';
import { SOUND_BUSES, type PlacedSound } from '@fx/shared';
import { ContextMenu, type ContextItem } from '../components/Menu';
import { CloseIcon, SpeakerIcon, SpeakerOffIcon } from '../icons';
import type { SoundPreview } from './audio';
import { snapTime } from './graph';
import type { SoundRow } from './sounds';
import css from './Studio.module.css';

// The Sound group of the timeline (spec 22, part 2; spec 31), the sound inspector and the sound controls of the
// viewport's status line.

let gesture = 0;

function Waveform({ peaks }: { peaks: number[] | null }) {
  if (!peaks) return null;
  const n = peaks.length;
  const d = peaks.map((p, i) => `M${i + 0.5} ${5 - p * 4.5}V${5 + p * 4.5}`).join('');
  return (
    <svg className={css.wave} viewBox={`0 0 ${n} 10`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** One bar per sound on the timeline's axis: drag in time (snapped, Alt for free), Delete, mute, select in inspector. */
export function SoundRows({
  rows,
  axis,
  selected,
  readOnly,
  peaks,
  onSelect,
  onMove,
  onCommit,
  onDelete,
  onToggleMute,
  onInspect,
  onAsk,
}: {
  rows: SoundRow[];
  axis: number;
  selected: number | null;
  readOnly: boolean;
  peaks: (row: SoundRow) => number[] | null;
  onSelect: (index: number) => void;
  /** The bar of `index` dragged to effect time `t`. */
  onMove: (index: number, t: number, group: string) => void;
  onCommit: () => void;
  onDelete: (index: number) => void;
  onToggleMute: (index: number) => void;
  onInspect: (index: number) => void;
  /** Puts a sound request into the AI box; absent where the AI box is hidden or the effect is read-only. */
  onAsk?: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; index: number; from: HTMLElement | null } | null>(null);
  const pct = (t: number) => `${(Math.max(0, t) / axis) * 100}%`;
  const automatic = rows.some((r) => r.automatic);

  const items = (i: number): ContextItem[] => [
    { label: 'Delete', onSelect: () => onDelete(i), disabled: readOnly },
    { label: rows[i]?.muted ? 'Unmute' : 'Mute', onSelect: () => onToggleMute(i), disabled: rows[i]?.automatic },
    { label: 'Select in inspector', onSelect: () => onInspect(i) },
  ];

  const startDrag = (e: React.PointerEvent<HTMLDivElement>, row: SoundRow) => {
    if (e.button !== 0) return;
    onSelect(row.index);
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const lane = e.currentTarget.parentElement?.getBoundingClientRect();
    if (!lane || lane.width <= 0) return;
    const x0 = e.clientX;
    const group = `sound:${++gesture}`;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dt = ((ev.clientX - x0) / lane.width) * axis;
      if (!moved && Math.abs(ev.clientX - x0) < 2) return;
      moved = true;
      onMove(row.index, snapTime(row.t + dt, ev.altKey), group);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      if (moved) onCommit();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  return (
    <div className={css.soundGroup} role="group" aria-label="Sound" data-testid="sound-group">
      <div className={css.soundGroupHead}>
        <span className={css.caps}>Sound</span>
        <span className={css.headCount}>{automatic ? 'automatic' : rows.length}</span>
        {onAsk && (
          <button
            type="button"
            className={css.soundAsk}
            onClick={onAsk}
            data-testid="sound-ask"
            title="Sounds are made by the AI: describe the sound in the AI box, for example a deep whoosh at the start and a crack on impact. Sound files cannot be uploaded."
          >
            Ask the AI for a sound
          </button>
        )}
      </div>
      {rows.length === 0 && <p className={css.inspectorEmpty}>{automatic ? '' : 'No sound: this effect is silent.'}</p>}
      {rows.map((r) => (
        <div
          key={`${r.automatic ? 'a' : 's'}${r.index}`}
          className={[css.track, selected === r.index ? css.trackSelected : '', r.muted ? css.trackHidden : ''].join(' ')}
          data-testid="sound-track"
          onContextMenu={(e) => {
            e.preventDefault();
            onSelect(r.index);
            setMenu({ x: e.clientX, y: e.clientY, index: r.index, from: null });
          }}
        >
          <div className={css.labelCell}>
            <button type="button" className={css.trackName} onClick={() => onSelect(r.index)} title={r.label}>
              {r.label}
            </button>
            {!r.automatic && (
              <button
                type="button"
                className={css.trackRemove}
                aria-label={r.muted ? `Unmute ${r.label}` : `Mute ${r.label}`}
                aria-pressed={r.muted}
                data-testid="sound-mute"
                title={r.muted ? 'Unmute' : 'Mute'}
                onClick={() => onToggleMute(r.index)}
              >
                {r.muted ? 'M' : 'm'}
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                className={css.trackRemove}
                aria-label={`Delete sound ${r.label}`}
                data-testid="sound-remove"
                title="Delete (Del)"
                onClick={() => onDelete(r.index)}
              >
                <CloseIcon size={10} />
              </button>
            )}
          </div>
          <div className={css.trackLane}>
            <div
              className={`${css.bar} ${css.soundBar} ${r.automatic ? css.soundAuto : ''}`}
              style={{ left: pct(r.t), width: pct(Math.min(r.d, axis - r.t)) }}
              data-testid="sound-bar"
              data-automatic={r.automatic}
              data-start={r.t.toFixed(3)}
              tabIndex={0}
              aria-label={`${r.label}${r.automatic ? ' (automatic)' : ''}: at ${r.t.toFixed(3)} s on ${r.bus}`}
              title={r.automatic ? `${r.label} (automatic)` : r.label}
              onPointerDown={(e) => startDrag(e, r)}
              onKeyDown={(e) => {
                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                  e.preventDefault();
                  const b = e.currentTarget.getBoundingClientRect();
                  setMenu({ x: b.left + 8, y: b.bottom, index: r.index, from: e.currentTarget });
                } else if (e.key === 'Enter') onSelect(r.index);
              }}
            >
              {!r.automatic && <Waveform peaks={peaks(r)} />}
              {r.automatic && <span className={css.soundAutoLabel}>automatic</span>}
            </div>
          </div>
          <span className={css.trackPad} />
        </div>
      ))}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Sound actions"
          items={items(menu.index)}
          returnFocus={menu.from}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

const EVENTS = ['', 'impact', 'windup', 'contact', 'release', 'recover', 'target:hit', 'target:contact'];

/** The inspector of one placed sound: asset, start, start_at, gain, pitch, bus. */
export function SoundInspector({
  sound,
  name,
  automatic,
  readOnly,
  onChange,
}: {
  sound: PlacedSound;
  name: string;
  automatic: boolean;
  readOnly: boolean;
  onChange: (field: keyof PlacedSound, value: unknown) => void;
}) {
  const num = (field: 'start' | 'gain' | 'pitch', label: string, step: number, unit: string) => (
    <label className={css.soundField}>
      <span>{label}</span>
      <input
        type="number"
        className={css.text}
        step={step}
        value={sound[field] ?? 0}
        disabled={readOnly}
        data-testid={`sound-${field}`}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(field, Math.round(v * 1e6) / 1e6);
        }}
      />
      <span className={css.soundUnit}>{unit}</span>
    </label>
  );
  const events = EVENTS.includes(sound.start_at ?? '') ? EVENTS : [...EVENTS, sound.start_at!];
  return (
    <div className={css.soundInspector} data-testid="sound-inspector">
      {automatic && <p className={css.sectionNote}>Automatic: a change writes the whole list of sounds into the file.</p>}
      <div className={css.soundField}>
        <span>Asset</span>
        <span className="mono" title={sound.asset}>
          {name}
        </span>
      </div>
      {num('start', 'Start', 0.01, 's')}
      <label className={css.soundField}>
        <span>Start at</span>
        <select value={sound.start_at ?? ''} disabled={readOnly} onChange={(e) => onChange('start_at', e.target.value)} data-testid="sound-start_at">
          {events.map((ev) => (
            <option key={ev} value={ev}>
              {ev === '' ? 'effect start' : ev}
            </option>
          ))}
        </select>
      </label>
      {num('gain', 'Gain', 0.5, 'dB')}
      {num('pitch', 'Pitch', 0.1, 'semitones')}
      <label className={css.soundField}>
        <span>Bus</span>
        <select value={sound.bus ?? 'sfx'} disabled={readOnly} onChange={(e) => onChange('bus', e.target.value)} data-testid="sound-bus">
          {SOUND_BUSES.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Mute and volume in the status line, and a one-line hint until the browser lets sound play. */
export function SoundControls({ sound, hasSound }: { sound: SoundPreview; hasSound: boolean }) {
  const st = useSyncExternalStore(
    (l) => sound.subscribe(l),
    () => sound.getState(),
  );
  return (
    <span className={css.soundControls} data-testid="sound-controls">
      <button
        type="button"
        className={css.soundMute}
        aria-pressed={st.muted}
        aria-label={st.muted ? 'Sound on' : 'Mute sound'}
        title={st.muted ? 'Sound on' : 'Mute sound'}
        data-testid="sound-mute-all"
        onClick={() => sound.setMuted(!st.muted)}
      >
        {st.muted ? <SpeakerOffIcon size={14} /> : <SpeakerIcon size={14} />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={st.volume}
        aria-label="Volume"
        data-testid="sound-volume"
        onChange={(e) => sound.setVolume(Number(e.target.value))}
      />
      {hasSound && !st.unlocked && (
        <span className={css.soundHint} data-testid="sound-hint">
          click to hear sound
        </span>
      )}
    </span>
  );
}

