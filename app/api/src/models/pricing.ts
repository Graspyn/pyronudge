import type { ModelKind, ModelPrice } from '@fx/shared';

/** The defaults a catalogue estimate is computed for: one 1024 x 1024 picture, one 5 second video or sound. */
export const DEFAULT_SECONDS = 5;
export const DEFAULT_MEGAPIXELS = (1024 * 1024) / 1e6;

const SINGULAR: Record<string, string> = {
  megapixels: 'megapixel',
  'processed megapixels': 'processed megapixel',
  images: 'image',
  seconds: 'second',
  videos: 'video',
  units: 'unit',
  minutes: 'minute',
  generations: 'generation',
};

/** "$0.025", "$0.0398", "$1.00". Small prices keep their significant digits. */
export const cents = (amount: number, currency = 'USD') => money(Math.round(amount * 100) / 100, currency);

export function money(amount: number, currency = 'USD'): string {
  const sign = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '';
  const digits = amount === 0 ? 0 : amount >= 1 ? 2 : Math.min(6, Math.max(2, 2 - Math.floor(Math.log10(amount)) + 1));
  let text = amount.toFixed(digits);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  // whole and tenth amounts get cents: "$1.00", "$0.50"
  if (!text.includes('.')) text += '.00';
  else if (/\.\d$/.test(text)) text += '0';
  return sign ? `${sign}${text}` : `${text} ${currency}`;
}

/** Rounded up to the cent, never shown as $0.00: "about $0.03", "under $0.01". */
export function costLine(amount: number, currency = 'USD'): string {
  if (amount > 0 && amount < 0.01) return `under ${money(0.01, currency)}`;
  return `about ${money(Math.ceil(amount * 100 - 1e-9) / 100, currency)}`;
}

const perUnit = (unit: string) => (/^\d/.test(unit) ? unit : SINGULAR[unit] ?? unit);

/**
 * What one generation costs, from the price and its unit. Only units whose meaning is clear are computed; anything
 * else ("units", "1000 tokens") answers null and the price is shown as the provider names it.
 */
export function estimateCost(
  price: ModelPrice | null,
  kind: ModelKind,
  opts: { seconds?: number; megapixels?: number } = {},
): { amount: number; currency: string } | null {
  if (!price) return null;
  const seconds = opts.seconds ?? DEFAULT_SECONDS;
  const mp = opts.megapixels ?? DEFAULT_MEGAPIXELS;
  const unit = price.unit.toLowerCase();
  let n: number | null = null;
  if (kind === 'image' && (unit === 'images' || unit === 'image')) n = 1;
  else if (kind === 'image' && (unit === 'megapixels' || unit === 'processed megapixels')) n = mp;
  else if (kind !== 'image' && (unit === 'seconds' || unit === 'second')) n = seconds;
  else if (kind !== 'image' && (unit === 'minutes' || unit === 'minute')) n = seconds / 60;
  else if (kind === 'video' && (unit === 'videos' || unit === 'video')) n = 1;
  else if (unit === 'generations' || unit === 'generation') n = 1;
  if (n === null) return null;
  return { amount: Math.round(price.amount * n * 1e6) / 1e6, currency: price.currency };
}

/**
 * "$0.04 per image", "$0.025 per megapixel, about $0.03", "about $0.12 per minute, about $0.01".
 * `approximate` marks prices from the repository's own table rather than the provider's API.
 */
export function priceText(
  price: ModelPrice | null,
  estimate: { amount: number; currency: string } | null,
  approximate = false,
): string {
  if (!price) return 'Price not published';
  const base = `${approximate ? 'about ' : ''}${money(price.amount, price.currency)} per ${perUnit(price.unit)}`;
  const unit = price.unit.toLowerCase();
  const perGeneration = ['images', 'image', 'videos', 'video', 'generations', 'generation'].includes(unit);
  if (!estimate || perGeneration) return base;
  return `${base}, ${costLine(estimate.amount, estimate.currency)}`;
}
