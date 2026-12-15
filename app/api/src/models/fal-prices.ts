import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ModelPrice } from '@fx/shared';

// fal.ai prices, kept between requests and (with a file) between server starts. fal's price API allows only a few
// requests every several seconds and answers 404 for a whole batch when one model in it has no price, so pricing
// all ~450 picture and video models takes minutes the first time. The store does that in the background: a model
// whose price is not known yet is listed as such, and the list fills in as prices arrive.

/** A known price, or null: fal has no price for this model. */
type Known = { price: ModelPrice | null; at: number };

/** How long a price is trusted before it is asked for again. Prices change rarely; asking is slow. */
export const PRICE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH = 50;
/** Batches with a model without a price are retried in pieces of this size, then one by one. */
const PIECE = 8;

export type PriceStoreOptions = {
  /** A GET on fal's platform API (paced, retried on 429). */
  get: (url: string) => Promise<Response>;
  /** JSON file to keep prices in. Absent: in memory only. */
  file?: string | undefined;
  now?: () => number;
};

export class FalPriceStore {
  private known = new Map<string, Known>();
  private queue: string[] = [];
  private queued = new Set<string>();
  private worker: Promise<void> | null = null;
  private loaded: Promise<void>;
  private now: () => number;

  constructor(private opts: PriceStoreOptions) {
    this.now = opts.now ?? Date.now;
    this.loaded = this.load();
  }

  /** The price if known: `undefined` not asked yet, `null` fal has none. */
  get(id: string): ModelPrice | null | undefined {
    return this.known.get(id)?.price;
  }

  /** True while models of this list still wait for their price. */
  pending(ids: string[]): boolean {
    return ids.some((id) => this.queued.has(id));
  }

  /**
   * Asks for the prices of these models (unknown or older than a day), the first ones first. Waits up to `waitMs` for
   * them; the rest keep arriving in the background.
   */
  async fill(ids: string[], waitMs: number): Promise<void> {
    await this.loaded;
    const stale = ids.filter((id) => {
      const k = this.known.get(id);
      return !k || this.now() - k.at > PRICE_TTL_MS;
    });
    // newly asked ones go to the front, in the order given (the shortlist comes first)
    const fresh = stale.filter((id) => !this.queued.has(id));
    for (const id of fresh) this.queued.add(id);
    this.queue = [...fresh, ...this.queue];
    if (this.queue.length === 0) return;
    this.worker ??= this.work().finally(() => {
      this.worker = null;
    });
    const want = new Set(stale);
    const until = this.now() + waitMs;
    while (this.now() < until && [...want].some((id) => this.queued.has(id))) {
      await Promise.race([this.worker, new Promise((ok) => setTimeout(ok, 200))]);
      if (!this.worker) break;
    }
  }

  /** Resolves when nothing waits for a price (for scripts and tests). */
  async settled(): Promise<void> {
    while (this.worker) await this.worker;
  }

  private async work() {
    while (this.queue.length) {
      const part = this.queue.splice(0, BATCH);
      try {
        await this.batch(part);
      } catch {
        // fal could not be asked now: these stay unknown and are asked again on the next list
        for (const id of part) this.queued.delete(id);
      }
    }
  }

  private async batch(part: string[]): Promise<void> {
    const q = new URLSearchParams();
    for (const id of part) q.append('endpoint_id', id);
    const res = await this.opts.get(`https://api.fal.ai/v1/models/pricing?${q}`);
    if (res.status === 404) {
      if (part.length === 1) {
        this.set(part[0]!, null);
        return this.save();
      }
      const size = part.length > PIECE ? PIECE : 1;
      for (let i = 0; i < part.length; i += size) await this.batch(part.slice(i, i + size));
      return;
    }
    if (!res.ok) throw new Error(`fal.ai answered ${res.status} for its prices`);
    const body = (await res.json()) as { prices?: { endpoint_id: string; unit_price: number; unit: string; currency?: string }[] };
    const got = new Map((body.prices ?? []).map((p) => [p.endpoint_id, p]));
    for (const id of part) {
      const p = got.get(id);
      this.set(id, p ? { amount: p.unit_price, unit: p.unit, currency: p.currency || 'USD' } : null);
    }
    await this.save();
  }

  private set(id: string, price: ModelPrice | null) {
    this.known.set(id, { price, at: this.now() });
    this.queued.delete(id);
  }

  private async load() {
    if (!this.opts.file) return;
    try {
      const data = JSON.parse(await readFile(this.opts.file, 'utf8')) as Record<string, Known>;
      for (const [id, k] of Object.entries(data)) {
        if (k && typeof k.at === 'number') this.known.set(id, k);
      }
    } catch {
      // no file yet, or unreadable: start empty
    }
  }

  private async save() {
    if (!this.opts.file) return;
    try {
      await mkdir(dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(Object.fromEntries(this.known)));
      await rename(tmp, this.opts.file);
    } catch {
      // the cache file is a convenience; prices stay in memory
    }
  }
}
