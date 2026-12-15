import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { GLOBAL_STATUSES, type AdminGlobalAsset, type GlobalStatus } from '@fx/shared';
import { api, ApiRequestError, errorMessage } from '../api';
import { Shell } from '../components/Shell';
import ui from '../components/ui.module.css';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { STATUS_TEXT } from '../library-text';
import css from './LibraryAdminPage.module.css';

type Filter = GlobalStatus | 'all';

/** The flags the safety check raised, by name. */
function flagNames(a: AdminGlobalAsset): string[] {
  return (['text', 'logo', 'face'] as const).filter((k) => a.safety[k]);
}

/**
 * The review page of the shared asset library, for admins: what users shared, held entries first, with the picture,
 * the prompt and what the safety check found. Approve lets a held entry in; Remove takes one out for everyone.
 */
export function LibraryAdminPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const list = useQuery({
    queryKey: ['library-admin', filter],
    queryFn: () => api.adminLibrary(filter === 'all' ? undefined : filter),
    retry: false,
  });
  const review = useMutation({
    mutationFn: (v: { id: string; action: 'approve' | 'remove' }) => api.adminReviewLibrary(v.id, v.action),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library-admin'] }),
  });
  const forbidden = list.error instanceof ApiRequestError && list.error.status === 403;
  const items = list.data ?? [];
  return (
    <Shell crumbs={[{ label: 'Projects', to: '/' }, { label: 'Settings', to: '/settings' }, { label: 'Shared library' }]}>
      <div className={ui.toolbar}>
        <h1>Shared library</h1>
        <label className={css.filter}>
          <span className={ui.label}>Show</span>
          <select
            className={ui.input}
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            data-testid="library-admin-filter"
          >
            <option value="all">All</option>
            {GLOBAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_TEXT[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.isPending ? (
        <LoadingState label="Loading the review list" />
      ) : list.isError ? (
        forbidden ? (
          <EmptyState title="The shared library review is for admins">
            <p>Admins are set with JUDGE_ADMIN_EMAILS on the server.</p>
          </EmptyState>
        ) : (
          <ErrorState error={list.error} what="review list" onRetry={() => void list.refetch()} />
        )
      ) : (
        <div className={css.page}>
          {review.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(review.error)}
            </div>
          )}
          {items.length === 0 ? (
            <p className={css.note} data-testid="library-admin-empty">
              Nothing here.
            </p>
          ) : (
            <ul className={css.list} data-testid="library-admin-list">
              {items.map((a) => (
                <Entry key={a.id} asset={a} busy={review.isPending} onReview={(action) => review.mutate({ id: a.id, action })} />
              ))}
            </ul>
          )}
        </div>
      )}
    </Shell>
  );
}

function Entry({ asset: a, busy, onReview }: { asset: AdminGlobalAsset; busy: boolean; onReview: (action: 'approve' | 'remove') => void }) {
  const flags = flagNames(a);
  const live = a.status === 'approved' || a.status === 'pending';
  return (
    <li className={css.entry} data-testid="library-admin-entry" data-status={a.status}>
      <img className={css.picture} src={a.thumb} alt={a.description || 'Shared asset'} loading="lazy" />
      <div className={css.body}>
        <div className={css.head}>
          <strong>{a.description || 'No description'}</strong>
          <span className={css.badge} data-status={a.status} data-testid="library-admin-status">
            {STATUS_TEXT[a.status]}
          </span>
        </div>
        <dl className={css.facts}>
          <dt>Kind</dt>
          <dd>{a.kind}</dd>
          <dt>Tags</dt>
          <dd className="mono">{a.tags.length ? a.tags.join(' ') : 'none'}</dd>
          <dt>Prompt</dt>
          <dd data-testid="library-admin-prompt">{a.prompt ?? 'none kept'}</dd>
          <dt>Model</dt>
          <dd className="mono">{a.model ?? 'none'}</dd>
          <dt>Quality</dt>
          <dd>
            {a.qualityVia ?? 'unknown'}
            {a.qualityScore !== null ? `, score ${a.qualityScore.toFixed(2)}` : ''}
          </dd>
          <dt>Reused</dt>
          <dd>
            {a.reuseCount} {a.reuseCount === 1 ? 'time' : 'times'}
          </dd>
          <dt>Owner</dt>
          <dd className="mono" data-testid="library-admin-owner">
            {a.ownerHash}
          </dd>
          <dt>Safety</dt>
          <dd data-testid="library-admin-safety">
            {flags.length === 0 ? (
              'no flags'
            ) : (
              <>
                {flags.join(', ')}
                {a.safety.notes.length > 0 && (
                  <ul className={css.notes}>
                    {a.safety.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </dd>
        </dl>
        {live && (
          <div className={css.actions}>
            {a.status === 'pending' && (
              <button type="button" className={ui.primary} disabled={busy} onClick={() => onReview('approve')}>
                Approve
              </button>
            )}
            <button type="button" className={ui.danger} disabled={busy} onClick={() => onReview('remove')}>
              Remove
            </button>
          </div>
        )}
      </div>
    </li>
  );
}
