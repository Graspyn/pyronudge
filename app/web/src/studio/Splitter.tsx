import { useRef } from 'react';
import css from './Studio.module.css';

/**
 * A drag edge: 5 px hit area with a 1 px accent line on hover. Reports the pointer's distance from where the drag
 * started (`delta`) on every move, `onEnd` when released, and resets on double click. Arrow keys move it by 16 px.
 */
export function Splitter({
  orientation,
  label,
  value,
  min,
  max,
  onStart,
  onDrag,
  onEnd,
  onReset,
  testId,
}: {
  /** `vertical`: a vertical line that moves left and right. */
  orientation: 'vertical' | 'horizontal';
  label: string;
  value: number;
  min: number;
  max: number;
  onStart?: () => void;
  /** `base` is `value` when the drag started. */
  onDrag: (base: number, delta: number) => void;
  onEnd?: () => void;
  onReset: () => void;
  testId?: string;
}) {
  const start = useRef<number | null>(null);
  const base = useRef(value);
  const pos = (e: React.PointerEvent) => (orientation === 'vertical' ? e.clientX : e.clientY);
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-testid={testId}
      className={orientation === 'vertical' ? css.edgeV : css.edgeH}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = pos(e);
        base.current = value;
        onStart?.();
      }}
      onPointerMove={(e) => {
        if (start.current === null) return;
        onDrag(base.current, pos(e) - start.current);
      }}
      onPointerUp={(e) => {
        if (start.current === null) return;
        start.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onEnd?.();
      }}
      onPointerCancel={() => {
        start.current = null;
        onEnd?.();
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        const keys: Record<string, number> =
          orientation === 'vertical' ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
        const d = keys[e.key];
        if (d === undefined) return;
        e.preventDefault();
        onStart?.();
        onDrag(value, d);
        onEnd?.();
      }}
    />
  );
}
