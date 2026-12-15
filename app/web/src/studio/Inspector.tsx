import type { FxLayer, ParamSpec } from '@fx/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../icons';
import { api } from '../api';
import { formatNumber, paramLabel, paramsOf, parseChoices, round6, specOf, splitParams, valueOf } from './graph';
import { useEffectAsset } from './MadeForEffect';
import css from './Studio.module.css';

const ASSET_NAME = /^asset:([0-9a-f-]{36})$/i;

/**
 * A texture the AI made (`asset:<id>`), shown by its name and thumbnail. Not editable by typing (spec 13): the AI puts
 * it there; the user can only take it off.
 */
function AssetTexture({ name, readOnly, onRemove }: { name: string; readOnly: boolean; onRemove?: () => void }) {
  const id = ASSET_NAME.exec(name)![1]!;
  const asset = useEffectAsset(id);
  const label = asset ? asset.fileName : 'AI texture (not in this project)';
  return (
    <div className={css.assetChip} data-testid="texture-asset" title={name}>
      {asset ? (
        <img src={asset.kind === 'flipbook' && asset.hasPreview ? api.assetPreviewUrl(asset.id) : api.assetThumbUrl(asset.id)} alt="" />
      ) : (
        <span className={css.noThumb} />
      )}
      <span className={css.assetChipName}>{label}</span>
      {onRemove && !readOnly && (
        <button type="button" className={css.miniButton} aria-label={`Remove ${label}`} onClick={onRemove}>
          <CloseIcon size={12} />
        </button>
      )}
    </div>
  );
}

/** Called for every change. `group` joins changes into one undo step (one drag, typing in one field). */
export type ParamChange = (name: string, value: unknown, group: string | null) => void;

type FieldProps = {
  spec: ParamSpec;
  value: unknown;
  isDefault: boolean;
  readOnly: boolean;
  onChange: (value: unknown, group: string | null) => void;
  onCommit: () => void;
};

const parseNum = (text: string, int: boolean): number | null => {
  const t = text.trim().replace(',', '.');
  if (t === '' || t === '-' || t === '.') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return int ? Math.round(n) : round6(n);
};

let gestureCounter = 0;
const nextGesture = (prefix: string) => `${prefix}:${++gestureCounter}`;

/**
 * Number field: type a value, or drag the field sideways (Shift: 10 times faster, Alt: 10 times finer). A drag and
 * the typing in one visit of the field are one undo step each.
 */
export function NumberField({
  value,
  int,
  label,
  readOnly,
  isDefault,
  onChange,
  onCommit,
  testId,
}: {
  value: number;
  int: boolean;
  label: string;
  readOnly: boolean;
  isDefault?: boolean;
  onChange: (value: number, group: string) => void;
  onCommit: () => void;
  testId?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const typingGroup = useRef<string | null>(null);
  const drag = useRef<{ x: number; start: number; group: string; moved: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const shown = text ?? formatNumber(value, int);
  const stepFor = (e: { shiftKey: boolean; altKey: boolean }) => {
    const base = int ? 1 : Math.max(0.001, Math.abs(value) > 2 ? 0.02 : 0.005);
    return base * (e.shiftKey ? 10 : 1) * (e.altKey && !int ? 0.1 : 1);
  };

  return (
    <input
      ref={input}
      className={`${css.num} ${isDefault ? css.atDefault : ''}`}
      aria-label={label}
      data-testid={testId}
      inputMode="decimal"
      readOnly={readOnly}
      value={shown}
      onPointerDown={(e) => {
        if (readOnly || e.button !== 0 || document.activeElement === input.current) return;
        drag.current = { x: e.clientX, start: value, group: nextGesture('drag'), moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved && Math.abs(dx) < 3) return;
        if (!d.moved) {
          d.moved = true;
          e.currentTarget.blur();
        }
        const pixels = int ? Math.round(dx / 4) : dx;
        const next = int ? Math.round(d.start + pixels * stepFor(e)) : round6(d.start + pixels * stepFor(e));
        onChange(next, d.group);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        if (d.moved) {
          e.preventDefault();
          onCommit();
        } else {
          input.current?.focus();
          input.current?.select();
        }
      }}
      onFocus={() => {
        typingGroup.current = nextGesture('type');
        setText(formatNumber(value, int));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseNum(e.target.value, int);
        if (n !== null) onChange(n, typingGroup.current ?? nextGesture('type'));
      }}
      onBlur={() => {
        setText(null);
        typingGroup.current = null;
        onCommit();
      }}
      onKeyDown={(e) => {
        if (readOnly) return;
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setText(null);
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const n = int
            ? Math.round(value + (e.key === 'ArrowUp' ? 1 : -1) * stepFor(e))
            : round6(value + (e.key === 'ArrowUp' ? 1 : -1) * stepFor(e) * 2);
          setText(formatNumber(n, int));
          onChange(n, typingGroup.current ?? nextGesture('type'));
        }
      }}
    />
  );
}

function VecField({ spec, value, isDefault, readOnly, onChange, onCommit }: FieldProps) {
  const arr = Array.isArray(value) ? (value as number[]) : (spec.default as number[]);
  const int = spec.type === 'vec2i';
  const axes = spec.type === 'color' ? ['r', 'g', 'b', 'a'] : ['x', 'y', 'z'];
  return (
    <div className={css.vec} role="group" aria-label={paramLabel(spec.name)}>
      {arr.map((v, i) => (
        <NumberField
          key={i}
          label={`${paramLabel(spec.name)} ${axes[i]}`}
          value={typeof v === 'number' ? v : 0}
          int={int}
          readOnly={readOnly}
          isDefault={isDefault}
          onChange={(n, group) => {
            const next = [...arr];
            next[i] = n;
            onChange(next, group);
          }}
          onCommit={onCommit}
        />
      ))}
    </div>
  );
}

function NamesField({ spec, value, readOnly, onChange, onCommit, isDefault }: FieldProps) {
  const names = Array.isArray(value) ? (value as string[]) : [];
  const group = useRef(nextGesture('names'));
  return (
    <div className={css.names} role="group" aria-label={paramLabel(spec.name)}>
      {names.map((n, i) =>
        ASSET_NAME.test(n) ? (
          <div key={i} className={css.nameRow}>
            <AssetTexture name={n} readOnly={readOnly} onRemove={names.length > 1 ? () => onChange(names.filter((_, j) => j !== i), null) : undefined} />
          </div>
        ) : (
        <div key={i} className={css.nameRow}>
          <input
            className={`${css.text} ${isDefault ? css.atDefault : ''}`}
            aria-label={`${paramLabel(spec.name)} ${i + 1}`}
            value={n}
            readOnly={readOnly}
            onFocus={() => (group.current = nextGesture('names'))}
            onChange={(e) => {
              const next = [...names];
              next[i] = e.target.value;
              onChange(next, group.current);
            }}
            onBlur={onCommit}
          />
          {!readOnly && names.length > 1 && (
            <button
              type="button"
              className={css.miniButton}
              aria-label={`Remove ${n || 'name'}`}
              onClick={() => onChange(names.filter((_, j) => j !== i), null)}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
        ),
      )}
      {!readOnly && (
        <button type="button" className={css.addName} onClick={() => onChange([...names, ''], null)}>
          <PlusIcon size={12} /> Add name
        </button>
      )}
    </div>
  );
}

function ParamField(props: FieldProps & { id: string }) {
  const { spec, value, isDefault, readOnly, onChange, onCommit, id } = props;
  const choices = parseChoices(spec);
  const cls = isDefault ? css.atDefault : '';
  if (spec.name === 'palette' && spec.type === 'string') return <PaletteField {...props} />;
  if (choices) {
    return (
      <select
        id={id}
        className={`${css.select} ${cls}`}
        value={String(value)}
        disabled={readOnly}
        onChange={(e) => onChange(spec.type === 'string' ? e.target.value : Number(e.target.value), null)}
      >
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    );
  }
  switch (spec.type) {
    case 'float':
    case 'int':
      return (
        <NumberField
          label={paramLabel(spec.name)}
          testId={`param-${spec.name}`}
          value={typeof value === 'number' ? value : 0}
          int={spec.type === 'int'}
          readOnly={readOnly}
          isDefault={isDefault}
          onChange={onChange}
          onCommit={onCommit}
        />
      );
    case 'bool':
      return (
        <input
          id={id}
          type="checkbox"
          className={`${css.check} ${cls}`}
          checked={value === true}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.checked, null)}
        />
      );
    case 'vec2':
    case 'vec3':
    case 'vec2i':
    case 'color':
      return <VecField {...props} />;
    case 'string':
      return <TextField {...props} />;
    case 'array':
      return <NamesField {...props} />;
    case 'object':
      return <ObjectField {...props} />;
  }
}

type PaletteItem = { name: string; description: string };
let paletteCache: Promise<PaletteItem[]> | null = null;
/** The library's palettes, fetched once per page (no query client needed: the inspector also renders on its own). */
function usePalettes(): PaletteItem[] {
  const [list, setList] = useState<PaletteItem[]>([]);
  useEffect(() => {
    let live = true;
    paletteCache ??= api.exemplars().then(
      (r) => r.palettes,
      () => {
        paletteCache = null;
        return [];
      },
    );
    void paletteCache.then((p) => live && setList(p));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

/** The layer's own colour: a palette of the library, or the effect's (empty). */
function PaletteField({ value, isDefault, readOnly, onChange, onCommit, id }: FieldProps & { id: string }) {
  const palettes = usePalettes();
  const v = typeof value === 'string' ? value : '';
  return (
    <select
      id={id}
      className={`${css.select} ${isDefault ? css.atDefault : ''}`}
      value={v}
      disabled={readOnly}
      data-testid="layer-palette"
      onChange={(e) => {
        onChange(e.target.value, null);
        onCommit();
      }}
    >
      <option value="">Same as effect</option>
      {v && !palettes.some((p) => p.name === v) && <option value={v}>{v.replace(/_/g, ' ')}</option>}
      {palettes.map((p) => (
        <option key={p.name} value={p.name} title={p.description}>
          {p.name.replace(/_/g, ' ')}
        </option>
      ))}
    </select>
  );
}

/** An object parameter (the mesh layer's `material`, docs/mesh-materials.md) as JSON text; taken on blur when valid. */
function ObjectField({ spec, value, isDefault, readOnly, onChange, onCommit, id }: FieldProps & { id: string }) {
  const shown = JSON.stringify(value ?? spec.default ?? {}, null, 1);
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  return (
    <textarea
      id={id}
      className={`${css.text} ${isDefault ? css.atDefault : ''}`}
      rows={Math.min(12, Math.max(2, (text ?? shown).split('\n').length))}
      value={text ?? shown}
      readOnly={readOnly}
      aria-invalid={bad}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text === null) return;
        try {
          const v: unknown = JSON.parse(text);
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
          setBad(false);
          setText(null);
          onChange(v, null);
          onCommit();
        } catch {
          setBad(true);
        }
      }}
    />
  );
}

function TextField({ spec, value, isDefault, readOnly, onChange, onCommit, id }: FieldProps & { id: string }) {
  const group = useRef(nextGesture('text'));
  if (typeof value === 'string' && ASSET_NAME.test(value)) return <AssetTexture name={value} readOnly={readOnly} />;
  return (
    <input
      id={id}
      className={`${css.text} ${isDefault ? css.atDefault : ''}`}
      value={typeof value === 'string' ? value : String(spec.default ?? '')}
      readOnly={readOnly}
      onFocus={() => (group.current = nextGesture('text'))}
      onChange={(e) => onChange(e.target.value, group.current)}
      onBlur={onCommit}
    />
  );
}

function ParamRow({
  layer,
  spec,
  readOnly,
  onChange,
  onCommit,
}: {
  layer: FxLayer;
  spec: ParamSpec;
  readOnly: boolean;
  onChange: ParamChange;
  onCommit: () => void;
}) {
  const id = useId();
  const present = Object.hasOwn(layer, spec.name);
  const wide = spec.type === 'vec3' || spec.type === 'color' || spec.type === 'array' || spec.type === 'object';
  return (
    <div className={`${css.paramRow} ${wide ? css.paramWide : ''}`} data-param={spec.name}>
      <label htmlFor={id} className={present ? css.paramName : `${css.paramName} ${css.atDefault}`} title={spec.name}>
        {paramLabel(spec.name)}
      </label>
      <div className={css.paramControl}>
        <ParamField
          id={id}
          spec={spec}
          value={valueOf(layer, spec)}
          isDefault={!present}
          readOnly={readOnly}
          onChange={(v, group) => onChange(spec.name, v, group)}
          onCommit={onCommit}
        />
        {present && !readOnly && (
          <button
            type="button"
            className={css.resetParam}
            title="Back to the default"
            aria-label={`Reset ${paramLabel(spec.name)} to the default`}
            onClick={() => onChange(spec.name, spec.default, null)}
          >
            <CloseIcon size={10} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Every parameter of the selected layer's type, with the right control. Built from effects/schema/layers.json. */
export function Inspector({
  layer,
  layerTitle,
  readOnly,
  onChange,
  onCommit,
  defaultAllOpen = false,
}: {
  layer: FxLayer | null;
  layerTitle: string;
  readOnly: boolean;
  onChange: ParamChange;
  onCommit: () => void;
  defaultAllOpen?: boolean;
}) {
  const [filter, setFilter] = useState('');
  const [allOpen, setAllOpen] = useState(defaultAllOpen);
  const filterId = useId();

  if (!layer) {
    return <p className={css.inspectorEmpty}>Select a layer to see its parameters.</p>;
  }
  const { present, rest } = splitParams(layer);
  // keys the schema does not know: shown as they are, so nothing in the file is hidden (valid graphs have none)
  const unknown = Object.keys(layer).filter((k) => k !== 'type' && !specOf(layer.type, k));
  const unknownType = paramsOf(layer.type).length === 0;
  const f = filter.trim().toLowerCase();
  const match = (p: ParamSpec) => !f || p.name.toLowerCase().includes(f) || paramLabel(p.name).toLowerCase().includes(f);
  const shownPresent = present.filter(match);
  const shownRest = rest.filter(match);
  const restOpen = allOpen || f !== '';

  return (
    <div className={css.inspector}>
      <div className={css.inspectorFilter}>
        <label htmlFor={filterId} className="visually-hidden">
          Filter parameters
        </label>
        <input
          id={filterId}
          className={css.text}
          type="search"
          placeholder={`Filter ${present.length + rest.length} parameters`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className={css.inspectorBody} data-testid="inspector" aria-label={`Parameters of ${layerTitle}`} role="group">
        {(unknownType || unknown.length > 0) && (
          <div className={css.unknown} data-testid="unknown-params" role="alert">
            {unknownType && <div>Unknown layer type "{layer.type}"</div>}
            {unknown.map((k) => (
              <div key={k}>
                Unknown parameter <span className="mono">{k}</span>: {JSON.stringify(layer[k])}
              </div>
            ))}
          </div>
        )}
        {shownPresent.length > 0 && (
          <div className={css.paramGrid}>
            {shownPresent.map((p) => (
              <ParamRow key={p.name} layer={layer} spec={p} readOnly={readOnly} onChange={onChange} onCommit={onCommit} />
            ))}
          </div>
        )}
        {present.length === 0 && !f && <p className={css.inspectorNote}>All parameters are at their defaults.</p>}
        <button
          type="button"
          className={css.foldButton}
          aria-expanded={restOpen}
          onClick={() => setAllOpen((o) => !o)}
          disabled={f !== ''}
        >
          {restOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
          All parameters
          <span className={css.foldCount}>{f ? `${shownRest.length} more match` : `${rest.length} at default`}</span>
        </button>
        {restOpen && (
          <div className={css.paramGrid}>
            {shownRest.map((p) => (
              <ParamRow key={p.name} layer={layer} spec={p} readOnly={readOnly} onChange={onChange} onCommit={onCommit} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
