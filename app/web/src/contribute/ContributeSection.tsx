import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { CONTRIB_TEXT, type ContributeStatus, type KnowledgeStatus, type LibrarySettings } from '@fx/shared';
import { api, errorMessage } from '../api';
import ui from '../components/ui.module.css';
import page from '../pages/Page.module.css';
import css from './contribute.module.css';
import { LibraryAdminLink, LibrarySavings, LibraryShared } from '../pages/LibrarySection';
import { PrivacyNotice } from './PrivacyNotice';
import { setSharing, sharingOn } from './sharing';

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');
const KIND_WORDS: Record<string, [string, string]> = { effect: ['effect', 'effects'], change: ['change', 'changes'], pick: ['pick', 'picks'], texture: ['texture', 'textures'], feedback: ['feedback note', 'feedback notes'] };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * "Share and help improve" (spec 94c): one switch for both sharing what the AI makes with the asset library and
 * sending what the user makes so the tool improves. Switching it on gets CLIP by itself when the library needs it.
 * The rest (where it goes, what is waiting, what was shared, what reuse saved, Delete my data) shows only once there is
 * something to show.
 */
export function ContributeSection() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['contribute'], queryFn: api.contributeStatus });
  const library = useQuery({
    queryKey: ['library-settings'],
    queryFn: api.librarySettings,
    // while CLIP downloads, look again now and then so the line changes by itself
    refetchInterval: (q) => (q.state.data?.preparing ? 5000 : false),
  });
  const [showPreview, setShowPreview] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const preview = useQuery({ queryKey: ['contribute-preview'], queryFn: api.contributePreview, enabled: showPreview });
  const put = (s: ContributeStatus) => qc.setQueryData(['contribute'], s);
  const save = useMutation({
    mutationFn: setSharing,
    onSuccess: (r) => {
      put(r.contribute);
      qc.setQueryData<LibrarySettings>(['library-settings'], r.library);
      setNote(null);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['library-settings'] }),
  });
  const send = useMutation({
    mutationFn: api.contributeSend,
    onSuccess: (r) => {
      put(r.status);
      setNote(r.error ?? (r.sent ? `Sent ${r.sent} item${r.sent === 1 ? '' : 's'} in ${r.bundles} upload${r.bundles === 1 ? '' : 's'}.` : 'Nothing was waiting to be sent.'));
      void qc.invalidateQueries({ queryKey: ['contribute-preview'] });
    },
  });
  const del = useMutation({
    // everything at once: what is in the library comes out, both halves go off, the endpoint deletes its copy
    mutationFn: async () => {
      if ((library.data?.shared ?? 0) + (library.data?.held ?? 0) > 0) await api.withdrawAllLibraryAssets();
      await api.setLibrarySettings({ contribute: false });
      return api.contributeDelete();
    },
    onSuccess: (r) => {
      setConfirmDelete(false);
      setNote(r.note);
    },
    onSettled: async () => {
      await Promise.all(['contribute', 'library-settings', 'library-assets', 'effect-assets'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  const s = status.data;
  const l = library.data;
  const on = sharingOn(l, s);
  const queued = s ? Object.entries(s.queue.byKind).map(([k, n]) => count(n, KIND_WORDS[k]?.[0] ?? k, KIND_WORDS[k]?.[1] ?? k)) : [];
  const anyShared = l ? l.shared + l.held + l.removed > 0 : false;
  const anySent = s ? s.sent.items > 0 || s.queue.items > 0 : false;
  const failed = status.error ?? library.error;

  return (
    <section className={page.settings} aria-labelledby="contribute-settings" data-testid="contribute-section">
      <h2 id="contribute-settings">{CONTRIB_TEXT.title}</h2>
      <p className={page.headerMeta}>{CONTRIB_TEXT.why}</p>
      {status.isPending || library.isPending ? (
        <p className={page.headerMeta}>Loading</p>
      ) : failed || !s || !l ? (
        <div className={ui.error} role="alert">
          {errorMessage(failed)}
        </div>
      ) : (
        <>
          <label className={page.check}>
            <input
              type="checkbox"
              role="switch"
              checked={on}
              disabled={save.isPending}
              onChange={(e) => save.mutate(e.target.checked)}
              data-testid="contribute-switch"
            />
            {CONTRIB_TEXT.switchLabel}
          </label>
          <p className={page.terms}>{CONTRIB_TEXT.switchTerms}</p>
          <div className={css.row}>
            <span className={`${css.state} ${on ? css.on : css.off}`} data-testid="contribute-state">
              {!on ? 'Off' : l.preparing ? 'On: setting up' : !s.endpoint ? 'On: data collection is not enabled yet' : 'On: sharing what you make'}
            </span>
          </div>
          {on && !l.available && l.note && (
            <p className={l.preparing ? page.terms : css.warn} data-testid="library-unavailable">
              {l.note}
            </p>
          )}
          {on && !s.endpoint && (
            <p className={page.terms} data-testid="contribute-no-endpoint">
              Data collection is not enabled yet, so nothing is collected or sent. Your answer is kept for when it is.
            </p>
          )}
          {save.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(save.error)}
            </div>
          )}
          <button type="button" className={ui.button} onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails} data-testid="sharing-details-toggle">
            {showDetails ? 'Hide the details' : 'What is shared, what never is, and the terms'}
          </button>
          {showDetails && (
            <>
              <PrivacyNotice />
              <div className={css.libraryTerms} data-testid="library-terms">
                <strong>Textures and flipbooks in the library</strong>
                <ul>
                  {l.terms.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
          {s.endpoint && (on || anySent) && (
            <>
              <dl className={css.facts}>
                <dt>Sent to</dt>
                <dd className={css.mono}>{s.endpoint}</dd>
                <dt>Run by</dt>
                <dd>
                  {s.operator ? (
                    <>
                      {s.operator.contact ?? 'not named'}
                      {s.operator.region ? `, data kept in ${s.operator.region}` : ''}
                      {s.operator.retentionDays ? ` for ${s.operator.retentionDays} days` : ''}
                      {s.operator.privacyUrl && (
                        <>
                          {' '}
                          (<a href={s.operator.privacyUrl} target="_blank" rel="noreferrer">privacy notice</a>)
                        </>
                      )}
                    </>
                  ) : (
                    <span className={css.warn}>{s.operatorError ?? 'unknown'}</span>
                  )}
                </dd>
                <dt>Waiting</dt>
                <dd data-testid="contribute-queue">{s.queue.items ? `${queued.join(', ')} (${kb(s.queue.bytes)})` : 'nothing'}</dd>
                <dt>Sent so far</dt>
                <dd>
                  {s.sent.items} item{s.sent.items === 1 ? '' : 's'} in {s.sent.bundles} upload{s.sent.bundles === 1 ? '' : 's'}, last {when(s.sent.lastAt)}
                </dd>
                <dt>Install id</dt>
                <dd className={css.mono} data-testid="contribute-install-id">
                  {s.installId}
                </dd>
              </dl>
              {s.lastError && <p className={css.warn}>{s.lastError}</p>}
              <div className={css.row}>
                <button type="button" className={ui.button} onClick={() => setShowPreview((v) => !v)} aria-expanded={showPreview} data-testid="contribute-preview-toggle">
                  {showPreview ? 'Hide what is sent' : 'Show what is sent'}
                </button>
                <button type="button" className={ui.button} onClick={() => send.mutate()} disabled={!on || send.isPending}>
                  {send.isPending ? 'Sending' : 'Send now'}
                </button>
              </div>
            </>
          )}
          <LibraryShared settings={l} />
          <LibrarySavings />
          {(on || anyShared || anySent) && (
            <div className={css.row}>
              <button type="button" className={ui.button} onClick={() => setConfirmDelete(true)} disabled={del.isPending} data-testid="contribute-delete">
                Delete my data
              </button>
            </div>
          )}
          {note && (
            <p className={page.terms} role="status">
              {note}
            </p>
          )}
          {confirmDelete && (
            <div className={css.confirm} role="group" aria-label="Delete my data">
              <span>
                Switch sharing off, take what you shared out of the library, empty the queue
                {s.endpoint ? (
                  <>
                    {' '}
                    and delete everything stored under install id <span className={css.mono}>{s.installId.slice(0, 8)}</span> on the endpoint
                  </>
                ) : null}
                ?
              </span>
              <span className={ui.spacer} />
              <button type="button" className={ui.button} onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button type="button" className={ui.danger} onClick={() => del.mutate()} disabled={del.isPending} data-testid="contribute-delete-confirm">
                Delete
              </button>
            </div>
          )}
          {del.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(del.error)}
            </div>
          )}
          {showPreview && (
            <pre className={css.preview} data-testid="contribute-preview">
              {preview.isPending
                ? 'Loading'
                : preview.isError
                  ? errorMessage(preview.error)
                  : preview.data.sample
                    ? `${preview.data.bundles.length} upload${preview.data.bundles.length === 1 ? '' : 's'} (${preview.data.bundles.map((b) => `${count(b.items, 'item')}, ${kb(b.bytes)}`).join('; ')}). The first one, exactly as sent:\n\n${JSON.stringify(preview.data.sample, null, 2)}`
                    : on
                      ? 'Nothing is waiting to be sent.'
                      : 'Sharing is off: nothing is collected, so nothing would be sent.'}
            </pre>
          )}
          <LibraryAdminLink />
        </>
      )}
    </section>
  );
}

const RESULT_TEXT: Record<NonNullable<KnowledgeStatus['lastResult']>, string> = {
  applied: 'applied a new pack',
  up_to_date: 'up to date',
  off: 'off',
  no_key: 'no trusted signing key yet',
  unreachable: 'could not reach it',
  bad_signature: 'refused a pack with a bad signature',
  invalid: 'refused a pack it could not read',
};

/**
 * The knowledge pack (spec 94c): what was learned from everyone, the switch, and Check now. Hidden while there is
 * nothing to tell: no trusted signing key is built in yet and no pack was ever applied (the check still runs).
 */
export function KnowledgeSection({ admin }: { admin: boolean }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['knowledge'], queryFn: api.knowledgeStatus });
  const put = (s: KnowledgeStatus) => qc.setQueryData(['knowledge'], s);
  const save = useMutation({ mutationFn: api.setKnowledge, onSuccess: put });
  const check = useMutation({ mutationFn: api.knowledgeCheck, onSuccess: put });
  const s = status.data;
  if (s && s.trustedKeys === 0 && !s.current) return null;
  return (
    <section className={page.settings} aria-labelledby="knowledge-settings" data-testid="knowledge-section">
      <h2 id="knowledge-settings">What the tool learned from everyone</h2>
      <p className={page.headerMeta}>
        Once a day, everyone's contributions become a small signed knowledge pack: new library textures, new exemplars,
        the bar's weights, which recipes people keep, and short lessons for the AI. The app checks the signature before
        it uses a pack. No code update is needed.
      </p>
      {status.isPending ? (
        <p className={page.headerMeta}>Loading</p>
      ) : status.isError || !s ? (
        <div className={ui.error} role="alert">
          {errorMessage(status.error)}
        </div>
      ) : (
        <>
          <label className={page.check}>
            <input type="checkbox" role="switch" checked={s.check} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} data-testid="knowledge-check" />
            Look for a new knowledge pack when the app starts
          </label>
          <dl className={css.facts}>
            <dt>Applied</dt>
            <dd data-testid="knowledge-current">
              {s.current
                ? `Pack ${s.current.pack} from ${when(s.current.createdAt)}: ${count(s.current.counts.lessons, 'lesson')}, ${count(s.current.counts.exemplars, 'exemplar')}, ${count(s.current.counts.library, 'library entry', 'library entries')}, learned from ${count(s.current.counts.effects, 'effect')}`
                : 'none yet; the app uses what ships with it'}
            </dd>
            <dt>Last look</dt>
            <dd>
              {when(s.lastCheckAt)}
              {s.lastResult ? `: ${RESULT_TEXT[s.lastResult]}` : ''}
            </dd>
            <dt>From</dt>
            <dd className={css.mono}>{s.url ?? 'no URL set (KNOWLEDGE_PACK_URL)'}</dd>
            <dt>Trusted keys</dt>
            <dd>{s.trustedKeys}</dd>
          </dl>
          {s.note && <p className={page.terms}>{s.note}</p>}
          <div className={css.row}>
            <button type="button" className={ui.button} onClick={() => check.mutate()} disabled={check.isPending} data-testid="knowledge-check-now">
              {check.isPending ? 'Checking' : 'Check now'}
            </button>
            {admin && (
              <span className={page.terms}>
                Admin: <Link to="/knowledge-review">review exemplar candidates</Link>
              </span>
            )}
          </div>
          {check.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(check.error)}
            </div>
          )}
        </>
      )}
    </section>
  );
}
