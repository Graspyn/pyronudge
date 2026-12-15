import type { GlobalStatus } from '@fx/shared';

/** What a contribution's status says, in plain words (the same on the settings and admin pages). */
export const STATUS_TEXT: Record<GlobalStatus, string> = {
  approved: 'shared',
  pending: 'waiting for review',
  removed: 'removed by an admin',
  withdrawn: 'withdrawn',
};

/** Dollars for what reuse saved: a picture costs a few cents, so small sums keep three decimals. */
export const moneyText = (usd: number): string => '$' + (usd < 1 ? usd.toFixed(3) : usd.toFixed(2));
