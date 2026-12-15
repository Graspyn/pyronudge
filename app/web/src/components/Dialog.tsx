import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import ui from './ui.module.css';
import css from './Dialog.module.css';

/**
 * A modal dialog on the native <dialog> element: focus stays inside, Escape closes it, focus goes back to where it
 * was when it closes.
 */
export function Modal({
  title,
  onClose,
  onSubmit,
  children,
  actions,
  wide = false,
  medium = false,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  children?: ReactNode;
  actions: ReactNode;
  /** a large dialog (the exemplar gallery) instead of the small form */
  wide?: boolean;
  /** between the two: a form with a few options side by side (export) */
  medium?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      opener?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? `${css.dialog} ${css.wide}` : medium ? `${css.dialog} ${css.medium}` : css.dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
    >
      <form
        className={css.form}
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <h2 id={titleId} className={css.title}>
          {title}
        </h2>
        {children}
        <div className={css.actions}>{actions}</div>
      </form>
    </dialog>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      onSubmit={onConfirm}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={danger ? ui.danger : ui.primary} disabled={busy} autoFocus>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className={css.body}>{body}</p>
    </Modal>
  );
}

export function NameDialog({
  title,
  label,
  initial = '',
  submitLabel,
  busy = false,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const inputId = useId();
  return (
    <Modal
      title={title}
      onClose={onClose}
      onSubmit={() => {
        if (name.trim()) onSubmit(name.trim());
      }}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.primary} disabled={busy || !name.trim()}>
            {submitLabel}
          </button>
        </>
      }
    >
      <div className={css.field}>
        <label htmlFor={inputId} className={ui.label}>
          {label}
        </label>
        <input
          id={inputId}
          className={ui.input}
          value={name}
          maxLength={120}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {error && (
        <div className={ui.error} role="alert">
          {error}
        </div>
      )}
    </Modal>
  );
}

/** The dialog behind "New effect": name, description and target. New effects never replace existing ones. */
export function NewEffectDialog({
  busy = false,
  error,
  onSubmit,
  onClose,
  onFromExemplar,
}: {
  busy?: boolean;
  error?: string | null;
  onSubmit: (v: { name: string; description: string; target: string }) => void;
  onClose: () => void;
  /** opens the hero exemplar gallery instead (a new effect from a finished one) */
  onFromExemplar?: () => void;
}) {
  const [name, setName] = useState('Untitled effect');
  const [description, setDescription] = useState('');
  const nameId = useId();
  const descId = useId();
  const targetId = useId();
  return (
    <Modal
      title="New effect"
      onClose={onClose}
      onSubmit={() => {
        if (name.trim() && !busy) onSubmit({ name: name.trim(), description: description.trim(), target: 'mobile' });
      }}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.primary} disabled={busy || !name.trim()}>
            Create
          </button>
        </>
      }
    >
      <p className={css.body}>
        This makes a new, empty effect next to the others. It never replaces one that is already there; Generate effect on an
        effect that has versions saves a new version of that effect.
      </p>
      <div className={css.field}>
        <label htmlFor={nameId} className={ui.label}>
          Name
        </label>
        <input
          id={nameId}
          className={ui.input}
          value={name}
          maxLength={120}
          required
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className={css.field}>
        <label htmlFor={descId} className={ui.label}>
          Description (optional)
        </label>
        <textarea
          id={descId}
          className={`${ui.input} ${css.textarea}`}
          rows={4}
          maxLength={4000}
          value={description}
          placeholder="What should it look like? You can write this later in the studio."
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className={css.field}>
        <span id={targetId} className={ui.label}>
          Target
        </span>
        <span aria-labelledby={targetId} data-testid="new-effect-target">
          Mobile, stylized. Other targets come with the next style packs.
        </span>
      </div>
      {onFromExemplar && (
        <button type="button" className={`${ui.button} ${css.exemplarStart}`} onClick={onFromExemplar} data-testid="new-from-exemplar">
          <span className={css.exemplarStartTitle}>Or start from a hero exemplar</span>
          <span className={css.exemplarStartBody}>Browse the finished effects as looping clips, then pick its colour and character.</span>
        </button>
      )}
      {error && (
        <div className={ui.error} role="alert">
          {error}
        </div>
      )}
    </Modal>
  );
}
