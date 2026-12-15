import type { McpStatus, StudioRequest } from '@fx/shared';
import { OPEN_REQUEST_STATES } from '@fx/shared';
import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from '../../icons';
import { queuedHint, requestStateWords } from './label';
import css from './Mcp.module.css';
import studio from '../Studio.module.css';

/**
 * The requests sent to the MCP client from the AI box (spec 94a), under the viewport: queued, picked up, working
 * (its tool calls stream in), done (the version, with Undo) or failed (why). Shows the open ones and the last one
 * that ended, until it is closed.
 */
export function StudioRequests({
  requests,
  status,
  onCancel,
  onUndo,
  undoable,
}: {
  requests: StudioRequest[];
  status: McpStatus | null;
  onCancel: (r: StudioRequest) => void;
  onUndo: (r: StudioRequest) => void;
  /** Whether Undo is offered for a done request (its version is still the latest and nothing is unsaved). */
  undoable: (r: StudioRequest) => boolean;
}) {
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const open = requests.filter((r) => OPEN_REQUEST_STATES.includes(r.state));
  const ended = requests.find((r) => !OPEN_REQUEST_STATES.includes(r.state) && !dismissed.has(r.id));
  // an ended request is shown when it ended while this studio was open, not one from a past visit
  const [openedAt] = useState(() => Date.now());
  const shown = [...open].reverse();
  if (ended && Date.parse(ended.updatedAt) >= openedAt - 5000) shown.push(ended);
  if (!shown.length) return null;
  return (
    <section className={css.requests} aria-label="Requests to your MCP client" data-testid="studio-requests">
      {shown.map((r) => (
        <RequestRow
          key={r.id}
          r={r}
          status={status}
          onCancel={() => onCancel(r)}
          onUndo={() => onUndo(r)}
          undoable={undoable(r)}
          onDismiss={() => setDismissed((d) => new Set(d).add(r.id))}
        />
      ))}
    </section>
  );
}

function RequestRow({
  r,
  status,
  onCancel,
  onUndo,
  undoable,
  onDismiss,
}: {
  r: StudioRequest;
  status: McpStatus | null;
  onCancel: () => void;
  onUndo: () => void;
  undoable: boolean;
  onDismiss: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [r.steps.length]);
  const isOpen = OPEN_REQUEST_STATES.includes(r.state);
  const steps = r.steps.slice(1); // the first is "Sent to your MCP client"
  return (
    <div className={css.request} data-testid="studio-request" data-state={r.state}>
      <div className={css.requestHead}>
        <span className={css.stateTag} data-state={r.state} data-testid="request-state">
          {requestStateWords(r)}
        </span>
        <span className={css.requestText} title={r.text}>
          {r.text}
        </span>
        {r.client && <span className={css.muted}>{r.via === 'sampling' ? `${r.client}, hands-free` : r.client}</span>}
        {isOpen ? (
          <button type="button" className={studio.smallButton} onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <>
            {r.state === 'done' && r.version !== null && undoable && (
              <button type="button" className={studio.smallButton} onClick={onUndo} data-testid="request-undo">
                Undo
              </button>
            )}
            <button type="button" className={studio.miniButton} aria-label="Close" onClick={onDismiss}>
              <CloseIcon size={12} />
            </button>
          </>
        )}
      </div>
      {r.state === 'queued' && <p className={css.requestHint} data-testid="request-hint">{queuedHint(status)}</p>}
      {steps.length > 0 && isOpen && (
        <ol className={css.requestSteps} ref={list} aria-live="polite">
          {steps.slice(-6).map((s, i) => (
            <li key={`${i}-${s.at}`}>{s.text}</li>
          ))}
        </ol>
      )}
      {r.state === 'done' && (
        <p className={css.requestNote} data-testid="request-note">
          {r.version !== null && <strong>Version {r.version}. </strong>}
          {r.note ?? 'Done.'}
        </p>
      )}
      {r.state === 'failed' && (
        <p className={css.requestError} role="alert">
          {r.error ?? 'Your MCP client could not do this.'}
        </p>
      )}
    </div>
  );
}
