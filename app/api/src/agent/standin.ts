import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta';

// A stand-in for the Claude API: a real SDK client whose fetch answers from a script instead of the network, as a
// stream of server-sent events in the API's own format. The real tool runner, the real tools and the real stream
// parser run against it. Used by the unit tests and by the e2e run (AGENT_STANDIN=true); never with a key.

/** What the stand-in model does in one turn: some text, an optional thinking block, and tool calls. */
export type ScriptTurn = {
  text?: string;
  thinking?: string;
  tools?: { name: string; input: unknown }[];
  /** Ends the turn as a refusal instead. */
  refuse?: boolean;
  usage?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
};

/** The request the stand-in received, for scripts that react to it and for tests that check it. */
export type ScriptRequest = {
  model: string;
  system: unknown;
  tools: { name: string }[];
  messages: BetaMessageParam[];
  [k: string]: unknown;
};

/** Called once per request with the request and the turn of its conversation (assistant messages so far, from 0). */
export type Script = (req: ScriptRequest, turn: number) => ScriptTurn;

export const STANDIN_USAGE = { input: 1000, output: 200 } as const;

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function events(model: string, n: number, t: ScriptTurn): string {
  const u: NonNullable<ScriptTurn['usage']> = t.usage ?? STANDIN_USAGE;
  const out: string[] = [];
  out.push(
    sse('message_start', {
      type: 'message_start',
      message: {
        id: `msg_standin_${n}`,
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: u.input,
          output_tokens: 1,
          cache_read_input_tokens: u.cacheRead ?? 0,
          cache_creation_input_tokens: u.cacheWrite ?? 0,
        },
      },
    }),
  );
  let i = 0;
  if (t.thinking !== undefined) {
    out.push(sse('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '', signature: '' } }));
    out.push(sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'thinking_delta', thinking: t.thinking } }));
    out.push(sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: `sig-${n}` } }));
    out.push(sse('content_block_stop', { type: 'content_block_stop', index: i }));
    i++;
  }
  if (t.text) {
    out.push(sse('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }));
    out.push(sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: t.text } }));
    out.push(sse('content_block_stop', { type: 'content_block_stop', index: i }));
    i++;
  }
  const calls = t.refuse ? [] : (t.tools ?? []);
  for (const [k, call] of calls.entries()) {
    out.push(
      sse('content_block_start', {
        type: 'content_block_start',
        index: i,
        content_block: { type: 'tool_use', id: `toolu_standin_${n}_${k}`, name: call.name, input: {} },
      }),
    );
    out.push(
      sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } }),
    );
    out.push(sse('content_block_stop', { type: 'content_block_stop', index: i }));
    i++;
  }
  const stop = t.refuse ? 'refusal' : calls.length ? 'tool_use' : 'end_turn';
  out.push(
    sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: stop, stop_sequence: null, ...(t.refuse ? { stop_details: { type: 'refusal', category: null, explanation: null } } : {}) },
      usage: { output_tokens: u.output },
    }),
  );
  out.push(sse('message_stop', { type: 'message_stop' }));
  return out.join('');
}

export type StandInClient = { client: Anthropic; requests: ScriptRequest[] };

/** A client that plays `script`. `delayMs` waits before each answer (the e2e run uses it to have time to cancel). */
export function createStandInClient(script: Script, opts: { delayMs?: number } = {}): StandInClient {
  const requests: ScriptRequest[] = [];
  const standInFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = JSON.parse(String(init?.body ?? '{}')) as ScriptRequest;
    const turn = (req.messages ?? []).filter((m) => m.role === 'assistant').length;
    requests.push(req);
    if (opts.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, opts.delayMs);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }
    const body = events(req.model, turn, script(req, turn));
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': `req_standin_${turn}` } });
  };
  const client = new Anthropic({ apiKey: 'stand-in', baseURL: 'http://standin.invalid', fetch: standInFetch as typeof fetch, maxRetries: 0 });
  return { client, requests };
}

/** How many references the first message lists (the agent writes "References attached: N"). */
function referenceCount(req: ScriptRequest): number {
  const first = req.messages[0];
  const text = typeof first?.content === 'string' ? first.content : (first?.content ?? []).map((b) => ('text' in b ? b.text : '')).join('\n');
  return Number(/References attached: (\d+)/.exec(text)?.[1] ?? 0);
}

/** The layer count the first message names ("Its current version 1 has N layers"); null when it does not say. */
function layerCount(req: ScriptRequest): number | null {
  const first = req.messages[0];
  const text = typeof first?.content === 'string' ? first.content : (first?.content ?? []).map((b) => ('text' in b ? b.text : '')).join('\n');
  const n = /has (\d+) layers/.exec(text)?.[1];
  return n === undefined ? null : Number(n);
}

/**
 * The script of the e2e run: look at every reference, read the sprite parameters, change one value, measure it in 3D,
 * render, finish.
 * It works on any effect whose first layer has a `start` (every layer type has one); on an effect with no layers
 * (a new, empty one) it adds a layer instead, so the saved version has something in it. A failing edit is answered as
 * a tool error and the script goes on, as a model would.
 */
export const demoScript: Script = (req, turn) => {
  const refs = referenceCount(req);
  const steps: ScriptTurn[] = [
    {
      thinking: 'Look at the references first.',
      text: 'Plan: impact at 0.05 s, body to 0.3 s, decay to 0.6 s. Looking at the references.',
      tools: refs ? Array.from({ length: refs }, (_, i) => ({ name: 'view_reference', input: { number: i + 1 } })) : [{ name: 'get_layer_schema', input: { layerType: 'sprite' } }],
    },
    {
      tools: [
        {
          name: 'update_layers',
          input: {
            edits: layerCount(req) === 0 ? [{ op: 'add', layer: { type: 'hitflash' } }] : [{ op: 'set', layer: 0, param: 'start', value: 0 }],
          },
        },
      ],
    },
    { tools: [{ name: 'measure_space', input: {} }] },
    { tools: [{ name: 'render_frames', input: {} }] },
    {
      text: 'The render reads well on both plates.',
      tools: [
        {
          name: 'finish',
          input: { note: 'Stand-in run: the first layer now starts at once. This was made by the stand-in model, not by Claude.' },
        },
      ],
    },
  ];
  return steps[Math.min(turn, steps.length - 1)]!;
};
