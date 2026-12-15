import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { JudgePickInput } from '@fx/shared';
import { api } from '../api';
import css from './Studio.module.css';

const askedKey = (effectId: string) => `fx-judge-asked:${effectId}`;

function askedAlready(effectId: string): boolean {
  try {
    return sessionStorage.getItem(askedKey(effectId)) === '1';
  } catch {
    return false;
  }
}

function markAsked(effectId: string) {
  try {
    sessionStorage.setItem(askedKey(effectId), '1');
  } catch {
    // private window: the question may come again, nothing else
  }
}

/**
 * Active learning in the studio (spec 60): after the agent finishes, at most once per effect in a browser session, two
 * of the effect's versions the judge is least sure about. Two of one style ask which looks better; two of different
 * styles ask which fits the request better, so a good effect in the wrong style is not counted as badly made.
 * The renders are made in the background, so the question may come a little later or not at all.
 */
export function WhichBetter({ effectId }: { effectId: string }) {
  const [closed, setClosed] = useState(() => askedAlready(effectId));
  const pair = useQuery({
    queryKey: ['studio-judge-pair', effectId],
    queryFn: () => api.studioJudgePair(effectId),
    enabled: !closed,
    // the newest version's render may still be in the queue: look again a few times
    refetchInterval: (q) => (q.state.data == null && q.state.dataUpdateCount < 4 ? 20_000 : false),
    retry: false,
  });
  const pick = useMutation({
    mutationFn: (choice: JudgePickInput['choice']) => api.judgePick({ a: pair.data!.a.id, b: pair.data!.b.id, choice, from: 'studio' }),
    onSettled: () => markAsked(effectId),
  });
  const close = () => {
    markAsked(effectId);
    setClosed(true);
  };
  if (closed || !pair.data) return null;
  if (pick.isSuccess) {
    return (
      <p className={css.composeHint} data-testid="which-better-thanks">
        Thanks, that helps the judge.
      </p>
    );
  }
  const p = pair.data;
  const question = p.question === 'match' ? 'Which fits what you asked for better?' : 'Which of these looks better?';
  return (
    <div className={css.whichBetter} data-testid="which-better">
      <div className={css.whichHead}>
        <span>{question}</span>
        <button type="button" className={css.smallButton} onClick={close}>
          Not now
        </button>
      </div>
      <div className={css.whichPics}>
        {[p.a, p.b].map((r, i) => (
          <button
            key={r.id}
            type="button"
            className={css.whichPick}
            disabled={pick.isPending}
            onClick={() => pick.mutate(i === 0 ? '1' : '2')}
            aria-label={`${r.label} is better`}
          >
            <img src={r.sheetUrl} alt={`Five frames of ${r.label}`} />
            <span>{r.label}</span>
          </button>
        ))}
      </div>
      <button type="button" className={css.smallButton} disabled={pick.isPending} onClick={() => pick.mutate('0')}>
        About the same
      </button>
    </div>
  );
}
