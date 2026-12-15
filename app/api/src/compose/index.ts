import type Anthropic from '@anthropic-ai/sdk';
import { fitPlan, loadCatalogue, type Catalogue, type Plan } from './catalogue';
import { createEngineComposer } from './engine';
import { createModelPlanner } from './planner-model';
import { planWithRules } from './planner-rules';

export type { Plan } from './catalogue';

/** Turns a description into a plan and a plan into an effect graph. */
export type Composer = {
  plan(text: string): Promise<Plan>;
  build(plan: Plan): Promise<unknown>;
  /** Which planner runs: the model when a key is configured, keyword rules otherwise. */
  planner: 'model' | 'rules';
  catalogue: Catalogue;
};

export type ComposerConfig = {
  godotPath: string;
  engineDir: string;
  /** Empty: no model, keyword rules only. */
  model: string;
  hasModelKey: boolean;
  /** The Claude client in use (Settings > Keys, spec 95a); asked on every plan, so a key saved later counts at once. */
  client?: (() => Anthropic | null) | undefined;
  catalogue?: Catalogue;
};

export function createComposer(cfg: ComposerConfig): Composer {
  const cat = cfg.catalogue ?? loadCatalogue();
  const live = cfg.client;
  const useModel = () => cfg.model !== '' && (live ? live() !== null : cfg.hasModelKey);
  let model: { client: Anthropic | null; plan: ReturnType<typeof createModelPlanner> } | null = null;
  const planner = () => {
    if (!useModel()) return null;
    const client = live ? live() : null;
    if (!model || model.client !== client) model = { client, plan: createModelPlanner(cat, { model: cfg.model, ...(client ? { client } : {}) }) };
    return model.plan;
  };
  return {
    get planner() {
      return useModel() ? 'model' : 'rules';
    },
    catalogue: cat,
    plan: async (text) => {
      const m = planner();
      return fitPlan(cat, m ? await m(text) : planWithRules(cat, text));
    },
    build: createEngineComposer({ godotPath: cfg.godotPath, engineDir: cfg.engineDir }),
  };
}
