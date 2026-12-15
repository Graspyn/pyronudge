import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import css from './Studio.module.css';

/**
 * Thumbs on a version the agent saved, and "Not what I asked for" (spec 60). It teaches the judge model; nothing
 * else changes. "Not what I asked for" makes the rating count for the fit to the request, not for the craft.
 */
export function RateResult({ effectId, version }: { effectId: string; version: number }) {
  const [notAsked, setNotAsked] = useState(false);
  const rate = useMutation({ mutationFn: (rating: 'up' | 'down') => api.rateEffect(effectId, { version, rating, notAsked }) });
  if (rate.isSuccess) {
    return (
      <p className={css.composeHint} data-testid="rate-result-thanks">
        {rate.data.stored ? 'Thanks, noted.' : 'Not noted: you turned off helping the judge.'}
      </p>
    );
  }
  return (
    <div className={css.rateRow} data-testid="rate-result">
      <span className={css.composeHint}>How is it?</span>
      <button type="button" className={css.smallButton} disabled={rate.isPending} onClick={() => rate.mutate('up')} aria-label="Good">
        👍
      </button>
      <button type="button" className={css.smallButton} disabled={rate.isPending} onClick={() => rate.mutate('down')} aria-label="Not good">
        👎
      </button>
      <label className={css.rateCheck}>
        <input type="checkbox" checked={notAsked} onChange={(e) => setNotAsked(e.target.checked)} />
        Not what I asked for
      </label>
    </div>
  );
}
