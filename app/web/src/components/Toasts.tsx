// Short notes at the bottom of the window, with an Undo where an action can be taken back (spec 94d: undo instead of
// asking first; a confirmation only for what cannot be undone).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../api';
import css from './Toasts.module.css';

export type Toast = {
  message: string;
  /** e.g. Undo: runs once, then the note closes */
  action?: { label: string; run: () => unknown };
  tone?: 'info' | 'error';
  /** ms; default 6 s, 10 s with an action */
  duration?: number;
};

type Shown = Toast & { id: number };
type Api = { show: (t: Toast) => void };

const Ctx = createContext<Api>({ show: () => undefined });

/** Shows a note; `useToasts().show({ message, action: { label: 'Undo', run } })`. */
export const useToasts = () => useContext(Ctx);

const MAX = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Shown[]>([]);
  const next = useRef(1);
  const close = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback((t: Toast) => {
    const id = next.current++;
    setItems((all) => [...all, { ...t, id }].slice(-MAX));
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className={css.stack} aria-live="polite" data-testid="toasts">
        {items.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => close(t.id)} onError={(message) => show({ message, tone: 'error' })} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastItem({ toast, onClose, onError }: { toast: Shown; onClose: () => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const duration = toast.duration ?? (toast.action ? 10_000 : 6_000);
  useEffect(() => {
    if (paused || busy) return;
    const t = setTimeout(onClose, duration);
    return () => clearTimeout(t);
  }, [paused, busy, duration, onClose]);
  return (
    <div
      className={toast.tone === 'error' ? `${css.toast} ${css.error}` : css.toast}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      data-testid="toast"
    >
      <span className={css.message}>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className={css.action}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await toast.action!.run();
              onClose();
            } catch (err) {
              onClose();
              onError(errorMessage(err));
            }
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className={css.close} aria-label="Close" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
