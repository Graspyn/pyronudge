// What the MCP pill says (spec 94a), from the status: four states, worded for this effect.

import type { ImageSource, McpClient, McpImageEvent, McpImages, McpStatus, StudioRequest } from '@fx/shared';

export type PillTone = 'off' | 'ok' | 'busy' | 'idle';
export type Pill = { text: string; tone: PillTone; tooltip: string };

const TRANSPORT: Record<McpClient['transport'], string> = {
  http: 'over HTTP',
  bridge: 'through npm run mcp',
  stdio: 'over stdio (separate data)',
};
export const transportWords = (c: McpClient) => TRANSPORT[c.transport];

/** Tool names read as words in the pill ("render clip"). */
export const toolWords = (t: string | null) => (t ? t.replace(/_/g, ' ') : '');

export function minutes(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** The pill: text, tone and the tooltip that explains the state. `quietMs` is the status's, kept current by the caller. */
export function pillOf(status: McpStatus | null, effectId: string, quietMs: number | null = status?.quietMs ?? null): Pill {
  if (!status) return { text: 'MCP: checking', tone: 'off', tooltip: 'Asking the server whether an MCP client is connected.' };
  const c = status.primary;
  if (status.state === 'not_set_up' || !c) {
    return status.lastSeenAt
      ? {
          text: 'MCP: not connected',
          tone: 'off',
          tooltip: 'An MCP client was connected earlier and has left. Start it again (or reconnect it); the setup steps and a connection test are under this pill.',
        }
      : {
          text: 'MCP: not set up',
          tone: 'off',
          tooltip: 'No MCP client is connected. Connect Claude Code, Claude Desktop or another MCP client to drive this studio with your own Claude. The steps are under this pill.',
        };
  }
  if (status.state === 'working') {
    const here = c.effectId === effectId;
    const tool = toolWords(c.lastTool);
    return {
      text: here ? `MCP: working on this effect…${tool ? ` ${tool}` : ''}` : `MCP: working…${tool ? ` ${tool}` : ''}`,
      tone: 'busy',
      tooltip: `${c.name} is calling tools right now${here ? ' on this effect' : c.effectId ? ' on another effect' : ''}. Versions it saves open here by themselves.`,
    };
  }
  if (status.state === 'idle') {
    return {
      text: `MCP: idle ${minutes(quietMs ?? 0)}`,
      tone: 'idle',
      tooltip: `${c.name} is connected but has not called a tool for ${minutes(quietMs ?? 0)}. What you send from the AI box waits for it; say "go" in your client, or run its studio_requests prompt.`,
    };
  }
  return {
    text: `MCP: connected (${c.name})`,
    tone: 'ok',
    tooltip: `${c.name} is connected ${transportWords(c)}. The AI box sends your requests to it${status.sampling === 'tools' ? ', and it runs them hands-free' : ''}.`,
  };
}

const STATE_WORDS: Record<StudioRequest['state'], string> = {
  queued: 'Queued',
  picked_up: 'Picked up',
  working: 'Working',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};
export const requestStateWords = (r: StudioRequest) => STATE_WORDS[r.state];

/** The line under a queued request: what happens next, plainly. */
export function queuedHint(status: McpStatus | null): string {
  if (!status || status.state === 'not_set_up') {
    return 'No MCP client is connected. It waits here until one connects and takes it.';
  }
  return `Sent to your Claude. Say "go" there, or keep it open with the pyronudge prompt studio_requests running.`;
}

// ---- pictures (spec 95b) ----

const IMAGES_WORDS: Record<McpImages, string> = { yes: 'yes', no: 'no', unknown: 'unknown' };
/** "Your AI can make images: yes / no / unknown". */
export const imagesWords = (i: McpImages) => `Your AI can make images: ${IMAGES_WORDS[i]}`;

const SOURCE_WORDS: Record<ImageSource, string> = {
  mcp: 'made by your AI over MCP',
  fal: 'image key (fal, Gemini or OpenAI)',
  local: 'local drawing (free)',
};
/** Where a picture came from, for a badge or an asset's details. */
export function sourceWords(source: ImageSource | null | undefined, client?: string | null, model?: string | null): string {
  if (!source) return '';
  if (source === 'mcp' && client) return `made by ${client} over MCP`;
  if (source === 'fal' && model) return `image key (${keyProvider(model)})`;
  return SOURCE_WORDS[source];
}

/** Which image key made a picture, from its model id: fal, Gemini or OpenAI. */
export const keyProvider = (model: string | null | undefined): string =>
  model?.startsWith('gemini-api/') ? 'Gemini' : model?.startsWith('openai-api/') ? 'OpenAI' : 'fal';

/** The short badge on a tile: MCP, the image key's provider (fal, Gemini, OpenAI) or local. */
export const sourceBadge = (source: ImageSource, model?: string | null): string =>
  source === 'mcp' ? 'MCP' : source === 'fal' ? keyProvider(model) : 'local';

/** The line on a picture's card in the studio. */
export function imageStepText(e: McpImageEvent): string {
  const what = e.kind ? `${e.kind.replace(/_/g, ' ')} ` : '';
  const who = e.client ?? 'Your AI';
  switch (e.stage) {
    case 'brief':
      return `${who} is making a ${what}texture: ${e.subject}`;
    case 'making':
      return e.note ?? `Making a ${what}picture: ${e.subject}`;
    case 'made':
      return `New ${what}texture: ${e.subject}`;
    case 'failed':
      return `The ${what}picture did not arrive: ${e.error ?? 'it failed'}`;
  }
}

/** The pill's text while a picture is on its way (brief or making, at most three minutes old); null otherwise. */
export function paintingPill(e: McpImageEvent | null, now: number): string | null {
  if (!e || (e.stage !== 'brief' && e.stage !== 'making')) return null;
  if (now - Date.parse(e.at) > 3 * 60_000) return null;
  return `MCP: painting${e.kind ? ` a ${e.kind.replace(/_/g, ' ')}` : ''}…`;
}
