import type { BetaUsage } from '@anthropic-ai/sdk/resources/beta';

/** USD per million tokens. Cache writes are the 5-minute kind (1.25 x input). Source: Anthropic's price list. */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** The price of a model id; an unknown model is counted at the most expensive price in the list, never at zero. */
export function priceOf(model: string): Price {
  const known = PRICES[model] ?? Object.entries(PRICES).find(([k]) => model.startsWith(`${k}-`))?.[1];
  return known ?? PRICES['claude-fable-5-2']!;
}

type UsageLike = Pick<BetaUsage, 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens'>;

/** What one response cost, from its usage (thinking is part of output_tokens). */
export function costOfUsage(model: string, u: UsageLike): number {
  const p = priceOf(model);
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1e6
  );
}
