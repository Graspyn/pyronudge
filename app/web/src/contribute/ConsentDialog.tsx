import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { CONTRIB_TEXT, type ContributeStatus } from '@fx/shared';
import { api, errorMessage } from '../api';
import { setSharing } from './sharing';
import { Modal } from '../components/Dialog';
import ui from '../components/ui.module.css';
import page from '../pages/Page.module.css';
import css from './contribute.module.css';
import { PrivacyNotice } from './PrivacyNotice';

/**
 * The question, once (spec 94c): a clear yes or no to sharing what the user makes so the tool improves. Its body is
 * a step of its own (ConsentStep) so a first-run flow can show it among its other steps.
 */
export function ConsentStep({ onDone }: { onDone: (s: ContributeStatus) => void }) {
  const qc = useQueryClient();
  const answer = useMutation({
    // the same one switch as in Settings: the asset library and helping improve go on and off together
    mutationFn: setSharing,
    onSuccess: (r) => {
      qc.setQueryData(['contribute'], r.contribute);
      qc.setQueryData(['library-settings'], r.library);
      onDone(r.contribute);
    },
  });
  return (
    <div className={css.dialogBody} data-testid="consent-step">
      <p>{CONTRIB_TEXT.why}</p>
      <PrivacyNotice />
      <p>{CONTRIB_TEXT.deletion} You can change your answer any time in Settings.</p>
      <p className={page.terms}>{CONTRIB_TEXT.licence} Saying yes also shares good textures and flipbooks the AI made for you with the asset library, under its terms in Settings.</p>
      {answer.isError && (
        <div className={ui.error} role="alert">
          {errorMessage(answer.error)}
        </div>
      )}
      <div className={css.row}>
        <button type="button" className={ui.button} onClick={() => answer.mutate(false)} disabled={answer.isPending} data-testid="consent-no">
          No, keep everything here
        </button>
        <button type="button" className={ui.primary} onClick={() => answer.mutate(true)} disabled={answer.isPending} data-testid="consent-yes">
          Yes, help improve it
        </button>
      </div>
    </div>
  );
}

/**
 * Asks once when an upload endpoint is configured; without one nothing can be sent, so there is nothing to ask.
 * A new user is asked inside the welcome (onboarding/steps.tsx, "Help improve"); this dialog is for users who went
 * through the welcome before the question existed. Mounted once next to the routes.
 */
export function ConsentGate() {
  const status = useQuery({ queryKey: ['contribute'], queryFn: api.contributeStatus, retry: false, staleTime: 60_000 });
  const onboarding = useQuery({ queryKey: ['onboarding'], queryFn: api.onboarding, retry: false, staleTime: Infinity });
  const { pathname } = useLocation();
  const [closed, setClosed] = useState(false);
  const s = status.data;
  if (closed || !s || s.consent !== 'unasked' || !s.endpoint) return null;
  if (pathname === '/welcome' || !onboarding.data?.done) return null;
  return (
    <Modal title={CONTRIB_TEXT.title} onClose={() => setClosed(true)} onSubmit={() => undefined} wide actions={null}>
      <ConsentStep onDone={() => setClosed(true)} />
    </Modal>
  );
}
