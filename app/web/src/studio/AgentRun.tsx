import type { AgentRun } from '@fx/shared';
import { useEffect, useRef } from 'react';
import ui from '../components/ui.module.css';
import { CloseIcon } from '../icons';
import { RateResult } from './RateResult';
import { WhichBetter } from './WhichBetter';
import css from './Studio.module.css';

const usd = (n: number) => `$${n.toFixed(2)}`;

const END_TEXT: Record<string, string> = {
  done: 'Done',
  failed: 'Stopped',
  cancelled: 'Cancelled',
};

/**
 * A run of the effect agent under the viewport: its steps as they arrive, the cost so far and Cancel; at the end the
 * agent's note (or why it stopped) and the version it saved.
 */
export function AgentRunView({
  run,
  error,
  onCancel,
  onDismiss,
}: {
  run: AgentRun | null;
  error: string | null;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const steps = run?.steps.length ?? 0;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [steps]);

  if (!run && !error) return null;
  if (!run) {
    return (
      <div className={css.agentRun} data-testid="agent-run">
        <div className={css.composeError} role="alert">
          {error}
        </div>
      </div>
    );
  }
  const running = run.state === 'running';
  return (
    <section className={css.agentRun} aria-label="Effect agent" data-testid="agent-run" data-state={run.state}>
      <div className={css.agentHead}>
        <span className={css.caps}>{running ? 'Agent working' : `Agent · ${END_TEXT[run.state] ?? run.state}`}</span>
        {run.task && <span className={css.agentTask} title={run.task}>{run.task}</span>}
        <span className={ui.spacer} />
        <span className={css.agentCost} data-testid="agent-cost" title="Model tokens plus the pictures and sounds of this run">
          {usd(run.costUsd)} of {usd(run.limitUsd)}
        </span>
        {running ? (
          <button type="button" className={css.smallButton} onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <button type="button" className={css.miniButton} aria-label="Close the agent's report" onClick={onDismiss}>
            <CloseIcon size={12} />
          </button>
        )}
      </div>
      {running && <div className={css.busyLine} aria-hidden="true"><span /></div>}
      <ol className={css.agentSteps} ref={list} aria-live="polite" data-testid="agent-steps">
        {run.steps.map((s, i) => (
          <li key={`${i}-${s.at}`}>{s.text}</li>
        ))}
      </ol>
      {run.state === 'done' && run.note && (
        <p className={css.agentNote} data-testid="agent-note">
          {run.version !== null && <strong>Version {run.version}. </strong>}
          {run.note}
        </p>
      )}
      {run.state === 'done' && run.version !== null && <RateResult key={`${run.id}-${run.version}`} effectId={run.effectId} version={run.version} />}
      {run.state === 'done' && run.version !== null && <WhichBetter key={`which-${run.id}`} effectId={run.effectId} />}
      {run.state === 'failed' && run.error && (
        <div className={css.composeError} role="alert">
          {run.error}
        </div>
      )}
      {run.state === 'cancelled' && <p className={css.composeHint}>The saved versions are as they were.</p>}
      {error && (
        <div className={css.composeError} role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
