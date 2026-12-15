import type { FxLayer } from '@fx/shared';
import { useState } from 'react';
import { RowMenu } from '../components/Menu';
import { EyeIcon, EyeOffIcon, GripIcon } from '../icons';
import { layerName, specOf, valueOf } from './graph';
import css from './Studio.module.css';

function blendOf(l: FxLayer): string {
  const spec = specOf(l.type, 'additive');
  return spec ? (valueOf(l, spec) === true ? 'add' : 'mix') : '';
}

/** One row per entry in graph.layers, in file order. Rows can be dragged to reorder. */
export function LayersList({
  layers,
  ids,
  hidden,
  selected,
  readOnly,
  onSelect,
  onToggleHidden,
  onMove,
  onDuplicate,
  onDelete,
  noted,
  onFeedback,
}: {
  layers: FxLayer[];
  ids: string[];
  hidden: ReadonlySet<string>;
  selected: string | null;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onToggleHidden: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  /** Layers with feedback drafted on them (spec 97a), by id. */
  noted?: ReadonlySet<string>;
  /** Opens the feedback chips of a layer. */
  onFeedback?: (id: string) => void;
}) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  if (layers.length === 0) return <p className={css.inspectorEmpty}>This effect has no layers.</p>;

  return (
    <ul className={css.layerList} aria-label="Layers" data-testid="layers">
      {layers.map((l, i) => {
        const id = ids[i]!;
        const isHidden = hidden.has(id);
        const name = layerName(l);
        return (
          <li
            key={id}
            className={[
              css.layerRow,
              selected === id ? css.layerSelected : '',
              isHidden ? css.layerHidden : '',
              dropAt === i && dragFrom !== null && dragFrom !== i ? (dragFrom < i ? css.dropBelow : css.dropAbove) : '',
            ].join(' ')}
            aria-selected={selected === id}
            data-testid="layer-row"
            draggable={!readOnly}
            onDragStart={(e) => {
              setDragFrom(i);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', String(i));
            }}
            onDragOver={(e) => {
              if (dragFrom === null) return;
              e.preventDefault();
              setDropAt(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragFrom !== null && dragFrom !== i) onMove(dragFrom, i);
              setDragFrom(null);
              setDropAt(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setDropAt(null);
            }}
          >
            {!readOnly && (
              <span className={css.grip} aria-hidden="true">
                <GripIcon size={12} />
              </span>
            )}
            <button type="button" className={css.layerMain} onClick={() => onSelect(id)} title={name}>
              <span className={css.layerKind}>{l.type}</span>
              {/* the type has its own column: a derived name shows only its texture part here */}
              <span className={css.layerName}>{name.startsWith(`${l.type} · `) ? name.slice(l.type.length + 3) : name}</span>
              <span className={css.layerBlend}>{blendOf(l)}</span>
              {noted?.has(id) && <span className={css.feedbackDot} data-testid="layer-feedback-mark" title="Has feedback for the AI" />}
            </button>
            <button
              type="button"
              className={css.miniButton}
              aria-pressed={isHidden}
              aria-label={`${isHidden ? 'Show' : 'Hide'} layer ${i + 1} (${name})`}
              title={isHidden ? 'Hidden in the preview; the saved graph keeps it' : 'Hide in the preview'}
              onClick={() => onToggleHidden(id)}
            >
              {isHidden ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
            </button>
            {!readOnly && (
              <RowMenu
                label={`More for layer ${i + 1}`}
                items={[
                  ...(onFeedback ? [{ label: 'Leave feedback', onSelect: () => onFeedback(id) }] : []),
                  { label: 'Duplicate', onSelect: () => onDuplicate(i) },
                  ...(i > 0 ? [{ label: 'Move up', onSelect: () => onMove(i, i - 1) }] : []),
                  ...(i < layers.length - 1 ? [{ label: 'Move down', onSelect: () => onMove(i, i + 1) }] : []),
                  { label: 'Delete', onSelect: () => onDelete(i) },
                ]}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
