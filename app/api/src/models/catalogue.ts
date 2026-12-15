import type { ModelCatalogue, ModelInfo, ModelKind, ModelProvider } from '@fx/shared';
import { ApiError } from '../errors';
import { ProviderUnavailable } from './elevenlabs';
import shortlist from './recommended.json' with { type: 'json' };
import type { Provider, ProviderModel } from './types';

/** How long a provider's list is fresh. After that it is still served while a new one is fetched. */
export const CATALOGUE_TTL_MS = 60 * 60 * 1000;

const PENDING_TTL_MS = 15_000;

type Entry = { models: ProviderModel[]; loaded: boolean; at: number; refreshing: Promise<void> | null; warning: string | null };

const RECOMMENDED = shortlist as unknown as Record<ModelKind, { id: string; note: string }[]>;

export type Catalogue = {
  list(kind: ModelKind): Promise<ModelCatalogue>;
  /** The model with this id, or the default (first recommended) of the kind. 400 when it is not in the catalogue. */
  find(kind: ModelKind, id: string | undefined): Promise<{ model: ModelInfo; provider: Provider }>;
  provider(id: ModelProvider): Provider | undefined;
};

/**
 * All providers' models of a kind, the shortlist first. Each provider's list is cached for an hour and refreshed in
 * the background; a provider that cannot be reached serves its last list, or is left out with a warning.
 */
export function createCatalogue(
  providers: Provider[],
  opts: {
    now?: () => number;
    ttlMs?: number;
    /** Providers left out because their key is not set, with the kinds they would offer. */
    missing?: { warning: string; kinds: ModelKind[] }[];
  } = {},
): Catalogue {
  const now = opts.now ?? Date.now;
  const ttl = opts.ttlMs ?? CATALOGUE_TTL_MS;
  const cache = new Map<string, Entry>();

  function load(p: Provider, kind: ModelKind, entry: Entry): Promise<void> {
    entry.refreshing ??= p
      .listModels(kind)
      .then((models) => {
        entry.models = models;
        entry.loaded = true;
        entry.at = now();
        entry.warning = null;
      })
      .catch((err: unknown) => {
        if (err instanceof ProviderUnavailable) {
          entry.models = [];
          entry.loaded = true;
          entry.at = now();
          entry.warning = err.message;
        } else {
          // keep the last list, if any; try again on the next request
          entry.warning = entry.loaded ? null : `${p.label} could not be reached (${err instanceof Error ? err.message : 'no answer'})`;
        }
      })
      .finally(() => {
        entry.refreshing = null;
      });
    return entry.refreshing;
  }

  async function fromProvider(p: Provider, kind: ModelKind): Promise<{ models: ProviderModel[]; warning: string | null }> {
    const key = `${p.id}:${kind}`;
    let entry = cache.get(key);
    if (!entry) {
      entry = { models: [], loaded: false, at: 0, refreshing: null, warning: null };
      cache.set(key, entry);
    }
    // a list still waiting for prices is fresh for 15 s only, so the prices fill in
    const fresh = entry.models.some((m) => m.pricePending) ? Math.min(ttl, PENDING_TTL_MS) : ttl;
    if (!entry.loaded) await load(p, kind, entry);
    else if (now() - entry.at > fresh) void load(p, kind, entry); // stale: serve it, refresh behind
    return { models: entry.models, warning: entry.warning };
  }

  async function list(kind: ModelKind): Promise<ModelCatalogue> {
    const parts = await Promise.all(providers.map((p) => fromProvider(p, kind)));
    const all = parts.flatMap((x) => x.models);
    const warnings = [
      ...parts.map((x) => x.warning).filter((w): w is string => !!w),
      ...(opts.missing ?? []).filter((m) => m.kinds.includes(kind)).map((m) => m.warning),
    ];
    const byId = new Map(all.map((m) => [m.id, m]));
    const picks = (RECOMMENDED[kind] ?? []).slice(0, 8);
    const top: ModelInfo[] = [];
    for (const r of picks) {
      const m = byId.get(r.id);
      if (m) top.push({ ...m, recommended: true, note: r.note });
    }
    const topIds = new Set(top.map((m) => m.id));
    const rest = all
      .filter((m) => !topIds.has(m.id))
      .map((m): ModelInfo => ({ ...m, recommended: false }))
      .sort((a, b) => Number(!a.price) - Number(!b.price) || a.name.localeCompare(b.name));
    return { kind, items: [...top, ...rest], warnings };
  }

  return {
    list,
    async find(kind, id) {
      const { items, warnings } = await list(kind);
      const model = id ? items.find((m) => m.id === id) : items[0];
      if (!model) {
        if (!id) {
          throw new ApiError(503, 'models_unavailable', `No ${kind} model is available. ${warnings.join('. ')}`.trim());
        }
        throw new ApiError(400, 'unknown_model', `"${id}" is not an available ${kind} model.`);
      }
      const provider = providers.find((p) => p.id === model.provider)!;
      return { model, provider };
    },
    provider: (id) => providers.find((p) => p.id === id),
  };
}
