// The keyboard shortcuts help sheet (spec 94d): `?` anywhere outside a text field, or Help > Keyboard shortcuts.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Modal } from './Dialog';
import ui from './ui.module.css';
import css from './Shortcuts.module.css';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = mac ? '⌘' : 'Ctrl';

/** The keys of the app, by where they work. The studio's are the ones in studio/StudioPage.tsx (onKey). */
export const SHORTCUTS: { group: string; keys: [string[], string][] }[] = [
  {
    group: 'Everywhere',
    keys: [
      [['?'], 'Show this sheet'],
      [['Esc'], 'Close a dialog or menu'],
    ],
  },
  {
    group: 'Studio: playback and view',
    keys: [
      [['Space'], 'Hold at the current time, or play on'],
      [['Home'], 'Play from the start'],
      [['0'], 'Reset the camera'],
      [['.'], 'Frame the whole effect'],
      [['7'], 'Top view'],
      [['Shift', '1'], 'Game view'],
      [['Shift', '3'], 'Side view'],
      [['Shift', '7'], 'Top view'],
    ],
  },
  {
    group: 'Studio: editing',
    keys: [
      [[MOD, 'S'], 'Save a version'],
      [[MOD, 'Z'], 'Undo'],
      [[MOD, 'Shift', 'Z'], 'Redo'],
      [[MOD, 'Y'], 'Redo'],
      [['Del'], 'Delete the selected layers or sound'],
      [['Shift', 'Click'], 'Select a range of layers'],
      [[MOD, 'Click'], 'Add a layer to the selection'],
    ],
  },
  {
    group: 'Studio: panels',
    keys: [
      [['1'], 'Show or hide the left panel'],
      [['2'], 'Show or hide the inspector'],
      [['3'], 'Show or hide the timeline'],
      [['F'], 'Focus mode: only the preview'],
    ],
  },
  {
    group: 'Number fields',
    keys: [
      [['↑ ↓'], 'Step the value'],
      [['Shift', '↑'], 'Bigger steps'],
      [['Enter'], 'Apply'],
      [['Esc'], 'Put the old value back'],
    ],
  },
];

type Api = { open: () => void };
const Ctx = createContext<Api>({ open: () => undefined });
export const useShortcutsSheet = () => useContext(Ctx);

const isTextTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
};

/** Listens for `?` and shows the sheet. */
export function ShortcutsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTextTarget(e.target) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const api = useMemo(() => ({ open: show }), [show]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {open && <ShortcutsSheet onClose={() => setOpen(false)} />}
    </Ctx.Provider>
  );
}

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Keyboard shortcuts"
      wide
      onClose={onClose}
      onSubmit={onClose}
      actions={
        <button type="submit" className={ui.primary}>
          Done
        </button>
      }
    >
      <div className={css.grid} data-testid="shortcuts-sheet">
        {SHORTCUTS.map((g) => (
          <section key={g.group} className={css.group}>
            <h3 className={ui.capsLabel}>{g.group}</h3>
            <dl className={css.list}>
              {g.keys.map(([keys, what]) => (
                <div key={keys.join('+') + what} className={css.row}>
                  <dt>
                    {keys.map((k, i) => (
                      <span key={i}>
                        {i > 0 && <span className={css.plus}>+</span>}
                        <kbd className={css.kbd}>{k}</kbd>
                      </span>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className={css.note}>Panel and view keys do nothing while you type in a text field.</p>
    </Modal>
  );
}
