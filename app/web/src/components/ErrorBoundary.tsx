// Catches an error thrown while a page renders, so a fault in one screen shows what happened and what to do instead
// of an empty window (spec 94d). The details go to the browser console and can be copied for a bug report.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import ui from './ui.module.css';
import css from './States.module.css';

/** A script of the app could not be loaded: the app was updated or restarted while this page was open. */
const isChunkError = (e: Error) => /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(e.message);

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; copied: boolean }> {
  override state: { error: Error | null; copied: boolean } = { error: null, copied: false };

  static getDerivedStateFromError(error: Error) {
    return { error, copied: false };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[screen error]', error, info.componentStack);
  }

  private copy = async () => {
    const e = this.state.error;
    if (!e) return;
    const text = `${e.name}: ${e.message}\n${e.stack ?? ''}\nPage: ${window.location.pathname}\nBrowser: ${navigator.userAgent}`;
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copied: true });
    } catch {
      // no clipboard (http on another host): the console has it
    }
  };

  override render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    return (
      <div className={css.error} role="alert" data-testid="app-error" style={{ maxWidth: 640 }}>
        <strong className={css.errorTitle}>
          {chunk ? 'The app was updated while this page was open' : 'This screen stopped working'}
        </strong>
        <span>
          {chunk
            ? 'Reload the page to load the new version. Your saved work is not affected.'
            : 'Your saved work is not affected; unsaved changes on this screen may be lost. Reload the page to continue. If it happens again, copy the details and add them to a bug report.'}
        </span>
        {!chunk && (
          <code className={css.ref} style={{ fontFamily: 'var(--font-mono)' }}>
            {error.message}
          </code>
        )}
        <div className={css.actions}>
          <button type="button" className={ui.primary} onClick={() => window.location.reload()}>
            Reload
          </button>
          <a className={ui.button} href="/">
            Back to projects
          </a>
          {!chunk && (
            <button type="button" className={ui.button} onClick={() => void this.copy()}>
              {copied ? 'Copied' : 'Copy details'}
            </button>
          )}
        </div>
      </div>
    );
  }
}
