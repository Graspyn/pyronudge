// Loading, error and empty states (spec 94d): one look everywhere, and every error says what happened and what to do.

import { useEffect, useState, type ReactNode } from 'react';
import { ApiRequestError, errorMessage } from '../api';
import ui from './ui.module.css';
import css from './States.module.css';

/** A loading line with a spinner. It appears after a short delay, so a quick load does not flash. */
export function LoadingState({ label, inline = false }: { label: string; inline?: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 150);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className={inline ? css.loadingInline : css.loading} role="status" aria-live="polite" data-testid="loading">
      {shown && (
        <>
          <span className={css.spinner} aria-hidden />
          <span>{label}</span>
        </>
      )}
      {!shown && <span className="visually-hidden">{label}</span>}
    </div>
  );
}

/** The title of an error: what could not be done. */
function titleFor(err: unknown, what: string) {
  if (err instanceof ApiRequestError) {
    if (err.code === 'offline') return 'The app server is not reachable';
    if (err.status === 404) return `This ${what} does not exist or was removed`;
    if (err.status === 403) return `You have no access to this ${what}`;
  }
  return `Could not load the ${what}`;
}

/**
 * An error in place of what could not be loaded: a title, the message (what happened, what to do), a Retry button
 * when one makes sense, and the server's reference for an unexpected error.
 */
export function ErrorState({
  error,
  what,
  onRetry,
  actions,
  compact = false,
}: {
  error: unknown;
  /** what was being loaded, in a few words: "projects", "effect", "library" */
  what: string;
  onRetry?: () => void;
  actions?: ReactNode;
  compact?: boolean;
}) {
  const ref = error instanceof ApiRequestError ? error.ref : undefined;
  const notFound = error instanceof ApiRequestError && error.status === 404;
  return (
    <div className={compact ? css.errorCompact : css.error} role="alert" data-testid="error-state">
      <strong className={css.errorTitle}>{titleFor(error, what)}</strong>
      {!notFound && <span>{errorMessage(error)}</span>}
      {ref && (
        <span className={css.ref}>
          Reference <code>{ref}</code>
        </span>
      )}
      {(onRetry || actions) && (
        <div className={css.actions}>
          {onRetry && !notFound && (
            <button type="button" className={ui.button} onClick={onRetry}>
              Try again
            </button>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}

/** Nothing here yet: a title, a sentence on what will be here and how to get it, and the action that adds it. */
export function EmptyState({ title, children, actions, testId }: { title: string; children?: ReactNode; actions?: ReactNode; testId?: string }) {
  return (
    <div className={css.empty} data-testid={testId ?? 'empty-state'}>
      <strong className={css.emptyTitle}>{title}</strong>
      {children && <div className={css.emptyBody}>{children}</div>}
      {actions && <div className={css.actions}>{actions}</div>}
    </div>
  );
}
