import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JudgeSettings } from '@fx/shared';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../api';
import { Shell } from '../components/Shell';
import { ErrorState, LoadingState } from '../components/States';
import { PRODUCT_NAME } from '../product';
import ui from '../components/ui.module.css';
import { ContributeSection, KnowledgeSection } from '../contribute/ContributeSection';
import { KeysSection } from './KeysSection';
import { useIsAdmin } from './LibrarySection';
import css from './Page.module.css';

/** First run again, and the version (spec 94d). */
function AboutSection() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const version = useQuery({ queryKey: ['app-version'], queryFn: api.appVersion, staleTime: Infinity, retry: false });
  const reset = useMutation({
    mutationFn: () => api.setOnboarding({ reset: true }),
    onSuccess: (s) => {
      qc.setQueryData(['onboarding'], s);
      void navigate('/welcome');
    },
  });
  const v = version.data;
  return (
    <section className={css.settings} aria-labelledby="about-settings">
      <h2 id="about-settings">Getting started</h2>
      <p className={css.headerMeta}>
        The welcome walks through connecting your AI and makes the sample project; the studio's tour shows its parts in
        about three minutes, a part at a time (Help, top right, in the studio).
      </p>
      <div>
        <button type="button" className={ui.button} onClick={() => reset.mutate()} disabled={reset.isPending} data-testid="show-welcome">
          Show the welcome again
        </button>
      </div>
      {reset.isError && (
        <div className={ui.error} role="alert">
          {errorMessage(reset.error)}
        </div>
      )}
      <p className={css.headerMeta} data-testid="version-line">
        {PRODUCT_NAME} {v ? v.version : ''}
        {v?.updateAvailable ? (
          <>
            {' '}
            · version {v.latest} is out:{' '}
            <a href={v.releaseUrl} target="_blank" rel="noreferrer">
              what is new and how to update
            </a>
          </>
        ) : v && v.checks && v.latest ? (
          ' · up to date'
        ) : v && !v.checks ? (
          ' · the update check is off (UPDATE_CHECK=off)'
        ) : null}
      </p>
    </section>
  );
}

/**
 * The user's settings: their own keys (spec 95a), the judge model's two switches (spec 60), the one sharing switch (the asset
 * library and helping improve the tool) and the knowledge pack (spec 94c).
 */
export function SettingsPage() {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const settings = useQuery({ queryKey: ['judge-settings'], queryFn: api.judgeSettings });
  const save = useMutation({
    mutationFn: (patch: Partial<JudgeSettings>) => api.setJudgeSettings(patch),
    // the switch moves at once; a failed save puts it back
    onMutate: (patch) => {
      const before = qc.getQueryData<JudgeSettings>(['judge-settings']);
      if (before) qc.setQueryData(['judge-settings'], { ...before, ...patch });
      return { before };
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.before) qc.setQueryData(['judge-settings'], ctx.before);
    },
    onSuccess: (s) => qc.setQueryData(['judge-settings'], s),
  });
  const s = settings.data;
  return (
    <Shell crumbs={[{ label: 'Projects', to: '/' }, { label: 'Settings' }]}>
      <div className={ui.toolbar}>
        <h1>Settings</h1>
      </div>
      <AboutSection />
      <KeysSection />
      {settings.isPending ? (
        <LoadingState label="Loading settings" />
      ) : settings.isError || !s ? (
        <ErrorState error={settings.error} what="settings" onRetry={() => void settings.refetch()} />
      ) : (
        <section className={css.settings} aria-labelledby="judge-settings">
          <h2 id="judge-settings">Effect judge</h2>
          <p className={css.headerMeta}>
            The judge is a small model that learns which effects people find well made and which fit what they asked
            for. The agent uses it to choose between its attempts.
          </p>
          <label className={css.check}>
            <input
              type="checkbox"
              checked={s.contribute}
              onChange={(e) => save.mutate({ contribute: e.target.checked })}
              data-testid="judge-contribute"
            />
            Help improve the judge with my ratings and how I use results
          </label>
          <label className={css.check}>
            <input
              type="checkbox"
              checked={s.pairs && s.contribute}
              disabled={!s.contribute}
              onChange={(e) => save.mutate({ pairs: e.target.checked })}
              data-testid="judge-pairs"
            />
            Now and then ask me which of two versions is better
          </label>
          <p className={css.terms}>
            What is kept: your ratings and picks, whether you keep, export, undo or delete what the agent made, the
            style you asked for and the style you got, and five small frames of each rated version. It is stored under
            a code made from your account, not your name or email. Turning this off stops new records; what was
            recorded is removed when your account is deleted.
          </p>
          {save.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(save.error)}
            </div>
          )}
        </section>
      )}
      <ContributeSection />
      <KnowledgeSection admin={isAdmin} />
    </Shell>
  );
}
