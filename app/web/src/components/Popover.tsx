import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import css from './Popover.module.css';

const GAP = 4;
const MARGIN = 8;

export type Place = { left: number; top: number; maxHeight: number };

/** Where the popover goes: below the anchor when its content fits there (or there is more room than below), else above. */
export function placePopover(
  anchor: { left: number; top: number; bottom: number },
  viewport: { width: number; height: number },
  size: { width: number; maxHeight: number; contentHeight: number },
): Place {
  const below = viewport.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  const want = Math.min(size.maxHeight, size.contentHeight);
  const useBelow = below >= want || below >= above;
  const maxHeight = Math.max(80, Math.min(size.maxHeight, useBelow ? below : above));
  const height = Math.min(maxHeight, size.contentHeight);
  const top = useBelow ? anchor.bottom + GAP : anchor.top - GAP - height;
  const left = Math.max(MARGIN, Math.min(anchor.left, viewport.width - size.width - MARGIN));
  return { left, top: Math.max(MARGIN, top), maxHeight };
}

function PopoverBox({
  anchor,
  onClose,
  width,
  maxHeight,
  children,
  className,
  ...rest
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  width: number;
  maxHeight: number;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const w = Math.min(width, window.innerWidth - MARGIN * 2);

  useLayoutEffect(() => {
    const measure = () => {
      const a = anchor.current;
      const b = box.current;
      if (!a || !b) return;
      const r = a.getBoundingClientRect();
      // the height the content wants, without the cap
      const capped = b.style.maxHeight;
      b.style.maxHeight = 'none';
      const contentHeight = b.offsetHeight;
      b.style.maxHeight = capped;
      setPlace(
        placePopover(
          { left: r.left, top: r.top, bottom: r.bottom },
          { width: window.innerWidth, height: window.innerHeight },
          { width: w, maxHeight, contentHeight },
        ),
      );
    };
    const onScroll = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return;
      // a scroll outside the popover moves the field: follow it, and close when it has scrolled out of the window
      const r = anchor.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) onClose();
      else measure();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    measure();
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('pointerdown', onDown);
    const ro = new ResizeObserver(measure);
    if (box.current?.firstElementChild) ro.observe(box.current.firstElementChild);
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', onDown);
      ro.disconnect();
    };
  }, [anchor, onClose, w, maxHeight]);

  return createPortal(
    <div
      ref={box}
      className={`${css.popover} ${className ?? ''}`}
      style={{
        width: w,
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        maxHeight: place?.maxHeight ?? maxHeight,
        opacity: place ? 1 : 0,
        pointerEvents: place ? undefined : 'none',
      }}
      {...rest}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * A box that floats above the page (portal to body), fixed to an anchor element (spec 21). It opens below the anchor
 * when there is room, otherwise above, and stays inside the window. It follows the anchor on scroll and resize, closes
 * when the anchor scrolls out of the window, and closes on a click outside. Escape is left to the content.
 */
export function Popover({
  open,
  width = 360,
  maxHeight = 420,
  ...props
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  maxHeight?: number;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return open ? <PopoverBox width={width} maxHeight={maxHeight} {...props} /> : null;
}
