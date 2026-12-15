import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { LibrarySettings, MyGlobalAsset } from '@fx/shared';
import { api, errorMessage } from '../api';
import ui from '../components/ui.module.css';
import { STATUS_TEXT, moneyText } from '../library-text';
import page from './Page.module.css';
import css from './LibrarySection.module.css';

/** Whether the user is an admin: the rating page's status answers 403 to everyone else. */
export function useIsAdmin(): boolean {
  const status = useQuery({ queryKey: ['judge', 'status'], queryFn: api.judgeStatus, retry: false, staleTime: 60_000 });
  return status.data?.admin === true;
}

/**
 * What the user shared with the asset library: the counts, each asset with a Withdraw button, and Withdraw everything
 * (asked for in the page, not in a pop-up). Nothing shows until something was shared.
 */
export function LibraryShared({ settings: s }: { settings: LibrarySettings }) {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ['library-assets'], queryFn: api.myLibraryAssets });
  const [confirmAll, setConfirmAll] = useState(false);
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['library-settings'] }),
      qc.invalidateQueries({ queryKey: ['library-assets'] }),
      qc.invalidateQueries({ queryKey: ['effect-assets'] }),
    ]);
  };
  const withdraw = useMutation({ mutationFn: (id: string) => api.withdrawLibraryAsset(id), onSuccess: refresh });
  const withdrawAll = useMutation({
    mutationFn: () => api.withdrawAllLibraryAssets(),
    onSuccess: async () => {
      setConfirmAll(false);
      await refresh();
    },
  });
  const items = (mine.data ?? []).filter((a) => a.status === 'approved' || a.status === 'pending');
  if (s.shared + s.held + s.removed === 0 && items.length === 0) return null;

  return (
    <div className={css.shared} data-testid="library-shared">
      <h3 className={css.sub}>What you shared</h3>
      {!s.contribute && (s.shared > 0 || s.held > 0) && (
        <p className={page.terms}>Sharing is off. What you already shared stays in the library until you withdraw it.</p>
      )}
      <dl className={css.counts} data-testid="library-counts">
        <div>
          <dt>Shared</dt>
          <dd data-testid="library-count-shared">{s.shared}</dd>
        </div>
        <div>
          <dt>Waiting for review</dt>
          <dd data-testid="library-count-held">{s.held}</dd>
        </div>
        <div>
          <dt>Removed</dt>
          <dd data-testid="library-count-removed">{s.removed}</dd>
        </div>
      </dl>
      {mine.isError ? (
        <div className={ui.error} role="alert">
          {errorMessage(mine.error)}
        </div>
      ) : mine.isPending ? null : items.length === 0 ? (
        <p className={page.headerMeta} data-testid="library-empty">
          Nothing is in the library from you right now.
        </p>
      ) : (
        <ul className={css.list} data-testid="library-assets">
          {items.map((a) => (
            <Contribution key={a.id} asset={a} busy={withdraw.isPending} onWithdraw={() => withdraw.mutate(a.id)} />
          ))}
        </ul>
      )}
      {withdraw.isError && (
        <div className={ui.error} role="alert">
          {errorMessage(withdraw.error)}
        </div>
      )}
      {items.length > 0 &&
        (confirmAll ? (
          <div className={css.confirm} role="alertdialog" aria-label="Withdraw everything" data-testid="library-confirm-all">
            <p>
              Withdraw all {items.length} {items.length === 1 ? 'asset' : 'assets'} you shared? They are removed from
              the library. Copies already in other projects stay.
            </p>
            <div className={css.row}>
              <button type="button" className={ui.danger} disabled={withdrawAll.isPending} onClick={() => withdrawAll.mutate()} data-testid="library-confirm-all-yes">
                Yes, withdraw everything
              </button>
              <button type="button" className={ui.button} onClick={() => setConfirmAll(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className={ui.danger} onClick={() => setConfirmAll(true)} data-testid="library-withdraw-all">
            Withdraw everything
          </button>
        ))}
      {withdrawAll.isError && (
        <div className={ui.error} role="alert">
          {errorMessage(withdrawAll.error)}
        </div>
      )}
    </div>
  );
}

/** What reuse saved, this user and everyone. Nothing shows until a shared asset was reused at least once. */
export function LibrarySavings() {
  const savings = useQuery({ queryKey: ['library-savings'], queryFn: api.librarySavings });
  const stats = useQuery({ queryKey: ['library-stats'], queryFn: api.libraryStats });
  if (!savings.data || !stats.data || (savings.data.reuses === 0 && stats.data.reuses === 0)) return null;
  return (
    <div className={css.shared}>
      <h3 className={css.sub}>What reuse saved</h3>
      <dl className={css.counts} data-testid="library-savings">
        <div>
          <dt>You saved</dt>
          <dd data-testid="library-saved-you">{moneyText(savings.data.savedUsd)}</dd>
          <dd className={css.meta}>{countText(savings.data.reuses)}</dd>
        </div>
        <div>
          <dt>Everyone saved</dt>
          <dd data-testid="library-saved-all">{moneyText(stats.data.savedUsd)}</dd>
          <dd className={css.meta}>
            {countText(stats.data.reuses)}, {stats.data.entries} shared {stats.data.entries === 1 ? 'asset' : 'assets'} from{' '}
            {stats.data.contributors} {stats.data.contributors === 1 ? 'person' : 'people'}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** The admin's link to the library review, only when there is something in the library or waiting for review. */
export function LibraryAdminLink() {
  const isAdmin = useIsAdmin();
  const stats = useQuery({ queryKey: ['library-stats'], queryFn: api.libraryStats });
  const held = useQuery({ queryKey: ['admin-library', 'pending'], queryFn: () => api.adminLibrary('pending'), enabled: isAdmin, retry: false });
  if (!isAdmin || ((stats.data?.entries ?? 0) === 0 && (held.data?.length ?? 0) === 0)) return null;
  return (
    <p className={page.terms}>
      Admin: <Link to="/library-admin">review the shared library</Link>
    </p>
  );
}

const countText = (n: number) => String(n) + (n === 1 ? ' reuse' : ' reuses');

function Contribution({ asset, busy, onWithdraw }: { asset: MyGlobalAsset; busy: boolean; onWithdraw: () => void }) {
  const name = asset.description || `${asset.kind} ${asset.id.slice(0, 8)}`;
  return (
    <li className={css.item} data-testid="library-asset" data-status={asset.status}>
      <img className={css.thumb} src={asset.thumb} alt="" loading="lazy" />
      <div className={css.body}>
        <span className={css.name} title={name}>
          {name}
        </span>
        <span className={css.meta}>
          {asset.kind} · used {asset.reuseCount} {asset.reuseCount === 1 ? 'time' : 'times'}
        </span>
      </div>
      <span className={css.badge} data-status={asset.status} data-testid="library-asset-status">
        {STATUS_TEXT[asset.status]}
      </span>
      <button type="button" className={ui.button} disabled={busy} onClick={onWithdraw} aria-label={`Withdraw ${name}`}>
        Withdraw
      </button>
    </li>
  );
}
