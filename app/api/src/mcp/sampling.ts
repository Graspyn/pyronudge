// MCP sampling as the in-app effect agent's model (spec 94a). A client that offers sampling with tools can run a
// studio request hands-free: the agent's own loop, tools and checks run here, and each model turn is asked of the
// client (sampling/createMessage) instead of the Claude API. The bridge is an Anthropic SDK client whose fetch turns
// the Messages API request into a sampling request and the answer back into the API's event stream, so the agent
// runs unchanged. The tokens are the user's own (their client's model): the run's token cost is 0.

import Anthropic from '@anthropic-ai/sdk';

// The MCP sampling shapes this file uses (2025-11-25, with tools), written out so the API needs no MCP package.
type McpText = { type: 'text'; text: string };
type McpImage = { type: 'image'; data: string; mimeType: string };
type McpToolUse = { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };
type McpToolResult = { type: 'tool_result'; toolUseId: string; content: (McpText | McpImage)[]; isError?: boolean };
export type McpSamplingContent = McpText | McpImage | McpToolUse | McpToolResult;
export type SamplingRequest = {
  messages: { role: 'user' | 'assistant'; content: McpSamplingContent | McpSamplingContent[] }[];
  systemPrompt?: string;
  maxTokens: number;
  modelPreferences?: { hints?: { name: string }[]; intelligencePriority?: number; speedPriority?: number; costPriority?: number };
  tools?: { name: string; description?: string; inputSchema: Record<string, unknown> }[];
  toolChoice?: { mode?: 'auto' | 'required' | 'none' };
  includeContext?: 'none';
};
export type SamplingResult = {
  role: 'assistant' | 'user';
  content: unknown;
  model: string;
  stopReason?: string | undefined;
};

/** Longest answer asked of the client per turn. */
const MAX_TOKENS = 32_000;

type AnyBlock = { type: string; [k: string]: unknown };

function imageOf(b: AnyBlock): McpImage | null {
  const src = b.source as { type?: string; data?: string; media_type?: string } | undefined;
  return src?.type === 'base64' && src.data && src.media_type ? { type: 'image', data: src.data, mimeType: src.media_type } : null;
}

/** One block of a tool result's content (text or picture); other kinds become a line of text. */
function resultPart(b: AnyBlock): McpText | McpImage {
  if (b.type === 'text') return { type: 'text', text: String(b.text ?? '') };
  if (b.type === 'image') return imageOf(b) ?? { type: 'text', text: '(a picture that could not be passed on)' };
  return { type: 'text', text: JSON.stringify(b) };
}

/** A Messages API conversation as MCP sampling messages (thinking left out; it stays with the client). */
export function toSamplingMessages(messages: { role: string; content: unknown }[]): SamplingRequest['messages'] {
  const out: SamplingRequest['messages'] = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks: AnyBlock[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : ((m.content as AnyBlock[]) ?? []);
    const parts: McpSamplingContent[] = [];
    for (const b of blocks) {
      if (b.type === 'text') {
        if (String(b.text ?? '').length) parts.push({ type: 'text', text: String(b.text) });
      } else if (b.type === 'image') {
        const img = imageOf(b);
        if (img) parts.push(img);
      } else if (b.type === 'tool_use') {
        parts.push({ type: 'tool_use', id: String(b.id), name: String(b.name), input: (b.input as Record<string, unknown>) ?? {} });
      } else if (b.type === 'tool_result') {
        const c = b.content;
        const content = typeof c === 'string' ? [{ type: 'text' as const, text: c }] : Array.isArray(c) ? (c as AnyBlock[]).map(resultPart) : [];
        parts.push({ type: 'tool_result', toolUseId: String(b.tool_use_id), content, ...(b.is_error ? { isError: true } : {}) });
      }
      // thinking, redacted thinking and server blocks stay out
    }
    // a message with tool results carries only tool results: other blocks go into the last result
    const results = parts.filter((p): p is McpToolResult => p.type === 'tool_result');
    if (results.length && results.length < parts.length) {
      const extra = parts.filter((p): p is McpText | McpImage => p.type === 'text' || p.type === 'image');
      results[results.length - 1]!.content.push(...extra);
      out.push({ role, content: results });
    } else if (parts.length) {
      out.push({ role, content: parts.length === 1 ? parts[0]! : parts });
    }
  }
  return out;
}

/** The Messages API request body as a sampling request. */
export function toSamplingRequest(body: Record<string, unknown>): SamplingRequest {
  const system = body.system;
  const systemPrompt =
    typeof system === 'string' ? system : Array.isArray(system) ? (system as AnyBlock[]).map((b) => String(b.text ?? '')).join('\n\n') : undefined;
  const tools = ((body.tools as AnyBlock[] | undefined) ?? [])
    .filter((t) => typeof t.name === 'string' && t.input_schema)
    .map((t) => ({ name: String(t.name), ...(t.description ? { description: String(t.description) } : {}), inputSchema: t.input_schema as Record<string, unknown> }));
  const choice = (body.tool_choice as { type?: string } | undefined)?.type;
  return {
    messages: toSamplingMessages((body.messages as { role: string; content: unknown }[]) ?? []),
    ...(systemPrompt ? { systemPrompt } : {}),
    maxTokens: Math.min(Number(body.max_tokens) || MAX_TOKENS, MAX_TOKENS),
    modelPreferences: { hints: [{ name: 'claude' }], intelligencePriority: 0.9, speedPriority: 0.2, costPriority: 0.2 },
    includeContext: 'none',
    ...(tools.length ? { tools, toolChoice: { mode: choice === 'any' || choice === 'tool' ? 'required' : choice === 'none' ? 'none' : 'auto' } } : {}),
  };
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A sampling answer as the Messages API's event stream (what the agent's tool runner reads). Usage is 0: the tokens are the client's. */
export function toMessageStream(result: SamplingResult, n: number): string {
  const blocks = (Array.isArray(result.content) ? result.content : [result.content]) as AnyBlock[];
  const model = result.model || 'mcp-sampling';
  const out: string[] = [
    sse('message_start', {
      type: 'message_start',
      message: {
        id: `msg_sampling_${n}`,
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }),
  ];
  let i = 0;
  let tools = 0;
  for (const b of blocks) {
    if (b?.type === 'text' && typeof b.text === 'string') {
      out.push(sse('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }));
      out.push(sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } }));
      out.push(sse('content_block_stop', { type: 'content_block_stop', index: i }));
      i++;
    } else if (b?.type === 'tool_use') {
      out.push(sse('content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: String(b.id ?? `toolu_sampling_${n}_${i}`), name: String(b.name), input: {} } }));
      out.push(sse('content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input ?? {}) } }));
      out.push(sse('content_block_stop', { type: 'content_block_stop', index: i }));
      i++;
      tools++;
    }
  }
  const stop = result.stopReason === 'maxTokens' ? 'max_tokens' : tools ? 'tool_use' : result.stopReason === 'stopSequence' ? 'stop_sequence' : 'end_turn';
  out.push(sse('message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 0 } }));
  out.push(sse('message_stop', { type: 'message_stop' }));
  return out.join('');
}

export type SamplingSend = (req: SamplingRequest, opts: { signal?: AbortSignal | undefined; timeoutMs: number }) => Promise<SamplingResult>;

/**
 * An Anthropic client whose every Messages request is asked of the MCP client instead. `timeoutMs` per turn (the
 * client may ask the user to approve each one). A turn the client declines or does not answer fails the run with
 * what it said.
 */
export function createSamplingClient(send: SamplingSend, opts: { timeoutMs?: number; clientName?: string } = {}): Anthropic {
  let n = 0;
  const who = opts.clientName ?? 'Your MCP client';
  const samplingFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const signal = init?.signal ?? undefined;
    try {
      const result = await send(toSamplingRequest(body), { signal, timeoutMs: opts.timeoutMs ?? 10 * 60_000 });
      // the agent always streams
      return new Response(toMessageStream(result, n++), { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': `req_sampling_${n}` } });
    } catch (err) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      const why = err instanceof Error ? err.message : String(err);
      return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `${who} did not run the model turn: ${why}` } }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      });
    }
  };
  return new Anthropic({ apiKey: 'mcp-sampling', baseURL: 'http://sampling.invalid', fetch: samplingFetch as typeof fetch, maxRetries: 0 });
}
