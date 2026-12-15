// Export of an effect for a game (spec 94d.4): the graph, a Godot package or a web player embed. docs/user/export.md.

import { useState } from 'react';
import { ApiRequestError, OFFLINE_MESSAGE } from '../api';
import { Modal } from './Dialog';
import ui from './ui.module.css';
import css from './ExportDialog.module.css';

type Kind = 'graph' | 'godot' | 'web';

const KINDS: { kind: Kind; title: string; body: string; size: string }[] = [
  {
    kind: 'graph',
    title: 'Effect graph (.fx.json)',
    body: 'The effect as one data file: layers, timing, colours. Open it in another PyroNudge, or read it in your own tools.',
    size: 'a few KB',
  },
  {
    kind: 'godot',
    title: 'Godot 4.7 package (.zip)',
    body: 'A scene to drop into your Godot project, with the node that plays it and the textures made for this effect.',
    size: 'under 1 MB without the runtime',
  },
  {
    kind: 'web',
    title: 'Web player embed (.zip)',
    body: 'A page that loops the effect in the browser, for a portfolio, a review link or an iframe on your site.',
    size: 'about 150 MB with the player',
  },
];

/** Downloads a response as a file, keeping the server's file name. */
async function download(url: string) {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new ApiRequestError(0, 'offline', OFFLINE_MESSAGE);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; ref?: string } } | null;
    throw new ApiRequestError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? `The export failed (${res.status}). Try again.`, [], body?.error?.ref);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'effect';
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
  return name;
}

export function ExportDialog({
  effectId,
  effectName,
  version,
  unsaved = false,
  onClose,
}: {
  effectId: string;
  effectName: string;
  /** the version exported; the studio passes the one shown */
  version: number;
  /** the studio has unsaved changes: the export is of the saved version */
  unsaved?: boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>('godot');
  const [runtime, setRuntime] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiRequestError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const q = new URLSearchParams({ version: String(version) });
      if (kind === 'godot' && runtime) q.set('runtime', '1');
      const name = await download(`/api/effects/${effectId}/export/${kind}?${q}`);
      setDone(name);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err : new ApiRequestError(0, 'error', String(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Export ${effectName}`}
      medium
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </button>
          <button type="submit" className={ui.primary} disabled={busy} data-testid="export-download">
            {busy ? 'Preparing…' : 'Download'}
          </button>
        </>
      }
    >
      <p className={css.note}>
        Version {version}
        {unsaved ? ' as saved. Your unsaved changes are not in it: save a version first to export them.' : '.'}
      </p>
      <div className={css.options} role="radiogroup" aria-label="What to export">
        {KINDS.map((k) => (
          <label key={k.kind} className={css.option} data-selected={kind === k.kind}>
            <input type="radio" name="export-kind" value={k.kind} checked={kind === k.kind} onChange={() => setKind(k.kind)} />
            <span className={css.optionText}>
              <strong>{k.title}</strong>
              <span>{k.body}</span>
              <span className={css.size}>{k.size}</span>
            </span>
          </label>
        ))}
      </div>
      {kind === 'godot' && (
        <label className={css.check}>
          <input type="checkbox" checked={runtime} onChange={(e) => setRuntime(e.target.checked)} data-testid="export-runtime" />
          Include the runtime (fx, tex, meshes: about 110 MB). Needed once per game.
        </label>
      )}
      {error && (
        <div className={ui.error} role="alert">
          {error.message}
          {error.ref && <> (reference {error.ref})</>}
        </div>
      )}
      {done && (
        <p className={css.done} role="status" data-testid="export-done">
          Downloaded {done}. The README inside says what to do next.
        </p>
      )}
    </Modal>
  );
}
