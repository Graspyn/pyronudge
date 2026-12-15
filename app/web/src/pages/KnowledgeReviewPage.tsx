import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { CandidateItem } from '@fx/shared';
import { api, ApiRequestError, errorMessage } from '../api';
import { Shell } from '../components/Shell';
import ui from '../components/ui.module.css';
import cc from '../contribute/contribute.module.css';
import css from './LibraryAdminPage.module.css';

const DECISION_TEXT = { approve: 'approved', reject: 'rejected' } as const;

/** The layers of a candidate graph, by type, for a quick look without opening it. */
function layersOf(graph: Record<string, unknown>): string[] {
  const layers = graph.layers;
  if (!Array.isArray(layers)) return [];
  return layers.map((l) => (l && typeof l === 'object' && typeof (l as { type?: unknown }).type === 'string' ? (l as { type: string }).type : '?'));
}

/**
 * Exemplar candidates from the nightly aggregator (spec 94c), for admins: what people kept that fills a gap in the
 * exemplar set, with its bar score. Approve adds it to the next pack (and to this install at once); Try in studio
 * opens a copy to look at it first.
 */
export function KnowledgeReviewPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ['knowledge-candidates'], queryFn: api.knowledgeCandidates, retry: false });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'approve' | 'reject' }) => api.decideCandidate(v.id, v.decision),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['knowledge-candidates'] }),
  });
  const open = useMutation({
    mutationFn: api.openCandidate,
    onSuccess: (r) => navigate(`/p/${r.projectId}/e/${r.effectId}`),
  });
  const forbidden = list.error instanceof ApiRequestError && list.error.status === 403;
  const items = list.data?.items ?? [];
  const busy = decide.isPending || open.isPending;
  return (
    <Shell crumbs={[{ label: 'Projects', to: '/' }, { label: 'Settings', to: '/settings' }, { label: 'Exemplar candidates' }]}>
      <div className={ui.toolbar}>
        <h1>Exemplar candidates</h1>
      </div>
      {list.isPending ? (
        <p className={css.status}>Loading</p>
      ) : list.isError ? (
        <div className={css.status}>
          <div className={ui.error} role="alert">
            {forbidden ? 'The exemplar review is for admins.' : errorMessage(list.error)}
          </div>
        </div>
      ) : (
        <div className={css.page}>
          <p className={css.note}>
            Effects people kept that fill a gap among the exemplars, from the last knowledge pack. Decisions are written to{' '}
            <span className={cc.mono}>{list.data.decisionsFile}</span>; commit that file so the next nightly run puts the
            approved ones in the pack for everyone.
          </p>
          {(decide.isError || open.isError) && (
            <div className={ui.error} role="alert">
              {errorMessage(decide.error ?? open.error)}
            </div>
          )}
          {items.length === 0 ? (
            <p className={css.note} data-testid="candidates-empty">
              No candidates in the current pack.
            </p>
          ) : (
            <ul className={cc.cards} data-testid="candidates-list">
              {items.map((c) => (
                <Candidate
                  key={c.id}
                  c={c}
                  busy={busy}
                  onDecide={(decision) => decide.mutate({ id: c.id, decision })}
                  onOpen={() => open.mutate(c.id)}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </Shell>
  );
}

function Candidate({ c, busy, onDecide, onOpen }: { c: CandidateItem; busy: boolean; onDecide: (d: 'approve' | 'reject') => void; onOpen: () => void }) {
  return (
    <li className={cc.card} data-testid="candidate" data-decision={c.decision ?? 'open'}>
      <div>
        <h3>{c.name}</h3>
        <p>
          {c.style} {c.kind}, bar {c.bar.score.toFixed(1)} ({c.bar.measured === 'full' ? 'rendered' : 'from the graph'}), kept by {c.installs}{' '}
          install{c.installs === 1 ? '' : 's'}
        </p>
        <p>{c.prompt ? `"${c.prompt}"` : 'No prompt kept'}</p>
        <p>{c.why}</p>
      </div>
      <div className={cc.actions}>
        {c.decision ? (
          <span className={css.badge} data-status={c.decision === 'approve' ? 'approved' : 'removed'}>
            {DECISION_TEXT[c.decision]}
          </span>
        ) : null}
        <button type="button" className={ui.button} onClick={onOpen} disabled={busy}>
          Try in studio
        </button>
        <button type="button" className={ui.button} onClick={() => onDecide('reject')} disabled={busy || c.decision === 'reject'}>
          Reject
        </button>
        <button type="button" className={ui.primary} onClick={() => onDecide('approve')} disabled={busy || c.decision === 'approve'} data-testid="candidate-approve">
          Approve
        </button>
      </div>
      <div className={cc.layers}>
        {layersOf(c.graph).map((k, i) => (
          <span key={`${k}-${i}`} className={css.badge}>
            {k}
          </span>
        ))}
      </div>
    </li>
  );
}
