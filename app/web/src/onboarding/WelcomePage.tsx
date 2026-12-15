// The first run (spec 94d.1): /welcome. The projects page sends a new user here once; Settings > Show the welcome
// again brings it back. The steps are in steps.tsx.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { OnboardingAiMode, SampleProject } from '@fx/shared';
import { api, errorMessage } from '../api';
import { Shell } from '../components/Shell';
import { ErrorState, LoadingState } from '../components/States';
import ui from '../components/ui.module.css';
import { stepsFor } from './steps';
import css from './Welcome.module.css';

export function WelcomePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const state = useQuery({ queryKey: ['onboarding'], queryFn: api.onboarding });
  // the contribution question is a step only when this install can send (spec 94c) and it was not answered yet;
  // decided once per visit, so answering it does not move the steps under the user
  const contribute = useQuery({ queryKey: ['contribute'], queryFn: api.contributeStatus, retry: false, staleTime: 60_000 });
  const [askConsent, setAskConsent] = useState<boolean | null>(null);
  if (askConsent === null && !contribute.isPending) setAskConsent(Boolean(contribute.data?.endpoint && contribute.data.consent === 'unasked'));
  const steps = stepsFor({ askConsent: askConsent === true });
  const [i, setI] = useState(0);
  const [chosen, setAiMode] = useState<OnboardingAiMode | null>(null);
  // a choice made on an earlier run of the welcome stays chosen
  const aiMode = chosen ?? state.data?.aiMode ?? null;
  const [sample, setSample] = useState<SampleProject | null>(null);
  const [canGoOn, setCanGoOn] = useState(true);
  const goTo = (n: number) => {
    setCanGoOn(true);
    setI(n);
  };

  const finish = useMutation({
    mutationFn: () => api.setOnboarding({ welcomed: true, aiMode: aiMode ?? 'later' }),
    onSuccess: (s) => qc.setQueryData(['onboarding'], s),
  });

  const done = async (to: string) => {
    await finish.mutateAsync();
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void navigate(to);
  };

  if (state.isPending || askConsent === null) {
    return (
      <Shell crumbs={[{ label: 'Welcome' }]}>
        <LoadingState label="Starting" />
      </Shell>
    );
  }
  if (state.isError) {
    return (
      <Shell crumbs={[{ label: 'Welcome' }]}>
        <ErrorState error={state.error} what="welcome" onRetry={() => void state.refetch()} />
      </Shell>
    );
  }

  const step = steps[i]!;
  const last = i === steps.length - 1;
  const firstEffect = sample?.effects.find((e) => e.name === 'Fireball') ?? sample?.effects[0];
  const Step = step.Component;

  return (
    <Shell crumbs={[{ label: 'Welcome' }]}>
      <div className={css.page} data-testid="welcome">
        <ol className={css.progress} aria-label="Steps">
          {steps.map((s, n) => (
            <li key={s.id} data-state={n < i ? 'done' : n === i ? 'current' : 'next'} aria-current={n === i ? 'step' : undefined}>
              <span className={css.num}>{n + 1}</span>
              {s.title}
            </li>
          ))}
        </ol>
        <div className={css.card}>
          <Step
            state={state.data}
            aiMode={aiMode}
            setAiMode={setAiMode}
            sample={sample}
            setSample={setSample}
            setCanGoOn={setCanGoOn}
          />
          {finish.isError && (
            <div className={ui.error} role="alert">
              {errorMessage(finish.error)}
            </div>
          )}
          <div className={css.footer}>
            {/* skippable at every step but the last, where both buttons already leave */}
            {!last && (
              <button
                type="button"
                className={css.skip}
                onClick={() => void done('/')}
                disabled={finish.isPending}
                data-testid="welcome-skip"
              >
                Skip setup
              </button>
            )}
            <span className={ui.spacer} />
            {i > 0 && (
              <button type="button" className={ui.button} onClick={() => goTo(i - 1)}>
                Back
              </button>
            )}
            {last ? (
              <>
                <button type="button" className={ui.button} onClick={() => void done('/')} disabled={finish.isPending} data-testid="welcome-projects">
                  Go to my projects
                </button>
                {sample && firstEffect && (
                  <button
                    type="button"
                    className={ui.primary}
                    disabled={finish.isPending}
                    onClick={() => void done(`/p/${sample.project.id}/e/${firstEffect.id}?tour=1`)}
                    data-testid="welcome-tour"
                  >
                    Open the {firstEffect.name.toLowerCase()} and take the tour
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className={ui.primary}
                onClick={() => goTo(i + 1)}
                disabled={!canGoOn}
                data-testid="welcome-next"
              >
                {i === 0 ? 'Get started' : step.id === 'ai' && !aiMode ? 'Decide later' : step.id === 'sample' && !sample ? 'Skip' : 'Next'}
              </button>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
