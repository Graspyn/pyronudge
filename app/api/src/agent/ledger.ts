import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BetaToolResultContentBlockParam } from '@anthropic-ai/sdk/resources/beta';
import { costOfUsage } from './pricing';

// The token ledger of the effect agent: where one run's tokens went (per request and per tool answer), so a change to
// the prompt, the tools or the limits can be measured against real runs instead of guessed. One JSON line per run in
// DATA_DIR/usage/agent-runs.jsonl; nothing of the user's request or the model's words is kept, only counts.

type UsageLike = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export type ToolTally = { calls: number; textChars: number; images: number };

export type RunLedger = {
  runId: string;
  model: string;
  effort: string;
  at: string;
  state: string;
  /** Requests to the model (turns of the loop). */
  requests: number;
  toolCalls: number;
  tokens: { input: number; cacheWrite: number; cacheRead: number; output: number };
  /** The largest prompt one request carried (input + cache reads + cache writes). */
  peakContext: number;
  /** The first request's prompt: system prompt, tools and the first message. */
  firstContext: number;
  tokenCostUsd: number;
  /** What the tool answers put into the conversation, by tool: characters of text and images. */
  tools: Record<string, ToolTally>;
};

/** The ledger of one run as it goes. */
export function startLedger(runId: string, model: string, effort: string) {
  const l: RunLedger = {
    runId,
    model,
    effort,
    at: new Date().toISOString(),
    state: 'running',
    requests: 0,
    toolCalls: 0,
    tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
    peakContext: 0,
    firstContext: 0,
    tokenCostUsd: 0,
    tools: {},
  };
  return {
    ledger: l,
    /** One model response. */
    request(model: string, u: UsageLike) {
      const cr = u.cache_read_input_tokens ?? 0;
      const cw = u.cache_creation_input_tokens ?? 0;
      l.requests += 1;
      l.tokens.input += u.input_tokens;
      l.tokens.output += u.output_tokens;
      l.tokens.cacheRead += cr;
      l.tokens.cacheWrite += cw;
      const ctx = u.input_tokens + cr + cw;
      if (l.requests === 1) l.firstContext = ctx;
      l.peakContext = Math.max(l.peakContext, ctx);
      l.tokenCostUsd += costOfUsage(model, { ...u, cache_read_input_tokens: cr, cache_creation_input_tokens: cw });
    },
    /** One tool answer, as the model gets it. */
    tool(name: string, out: string | BetaToolResultContentBlockParam[]) {
      const t = (l.tools[name] ??= { calls: 0, textChars: 0, images: 0 });
      t.calls += 1;
      l.toolCalls += 1;
      if (typeof out === 'string') t.textChars += out.length;
      else
        for (const b of out) {
          if (b.type === 'text') t.textChars += b.text.length;
          else if (b.type === 'image') t.images += 1;
        }
    },
  };
}

/** Appends the finished run to the ledger file; a failure to write never fails the run. */
export async function writeLedger(file: string | null | undefined, l: RunLedger): Promise<void> {
  if (!file) return;
  try {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify({ ...l, tokenCostUsd: Math.round(l.tokenCostUsd * 1e4) / 1e4 })}\n`);
  } catch {
    // the ledger is for measuring; the run does not depend on it
  }
}
