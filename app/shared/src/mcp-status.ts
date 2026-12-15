// MCP in the studio (spec 94a): which MCP clients are connected and what they do (presence), and the requests the
// user types into the studio's AI box for the connected client (studio requests). The API keeps presence in memory
// (GET /api/mcp/status, live at GET /api/mcp/stream); studio requests are rows in the database.

import { z } from 'zod';
import { studioFeedback, type StudioFeedback } from './feedback';

/** A client counts as working while its last tool call is younger than this. */
export const MCP_WORKING_MS = 20_000;
/** After this long without a tool call a connected client is shown as idle. */
export const MCP_IDLE_MS = 5 * 60_000;
/** A client over HTTP without an open event stream and without a request for this long is no longer listed. */
export const MCP_GONE_MS = 60 * 60_000;
/**
 * A client whose event stream closed (clients reopen it at once while they run) is gone when it sends nothing for
 * this long: it quit without saying goodbye.
 */
export const MCP_STREAM_LOST_MS = 90_000;
/** A stdio server that reports by heartbeat (no API link) is gone when its heartbeat is older than this. */
export const MCP_HEARTBEAT_GONE_MS = 45_000;
/** How often such a stdio server reports. */
export const MCP_HEARTBEAT_MS = 15_000;

/**
 * not_set_up: no MCP client is connected (`lastSeenAt` says whether one ever was since the API started);
 * connected: one is, and it called a tool in the last five minutes or not yet; working: a tool call in the last
 * 20 seconds; idle: connected, but no tool call for five minutes.
 */
export const MCP_STATES = ['not_set_up', 'connected', 'working', 'idle'] as const;
export type McpState = (typeof MCP_STATES)[number];

/** How a client can take a studio request hands-free: MCP sampling with tools (the in-app agent runs on its model), plain sampling, or none. */
export type McpSampling = 'tools' | 'basic' | 'none';

/**
 * Whether a client can make pictures itself (spec 95b). yes: it answered a tiny sampling request with a picture;
 * no: it answered with text, or it is known to read pictures but not make them (Claude); unknown: no sampling to ask
 * with, or no answer. A client without sampling may still make pictures with its own tools and bring them in with
 * import_image.
 */
export type McpImages = 'yes' | 'no' | 'unknown';

export type McpClient = {
  /** The MCP session id (HTTP) or the stdio server's own id. */
  id: string;
  /** From the client's `initialize` (clientInfo). */
  name: string;
  version: string;
  /** http: straight to the API's /mcp; bridge: `npm run mcp` passing stdio through to the API; stdio: a separate server that reports by heartbeat. */
  transport: 'http' | 'bridge' | 'stdio';
  sampling: McpSampling;
  connectedAt: string;
  lastCallAt: string | null;
  lastTool: string | null;
  /** The effect the last tool call named (effectId), if any. */
  effectId: string | null;
  /** The server can send it messages (an open event stream, or a stdio bridge): needed for ping and sampling. */
  reachable: boolean;
  images: McpImages;
  /** One sentence on how `images` was found out. */
  imagesNote: string;
};

export type McpStatus = {
  state: McpState;
  /** The client the state is about: the one that called a tool last (or connected last). */
  primary: McpClient | null;
  clients: McpClient[];
  /** When a client was last connected, while none is now; null when none was since the API started. */
  lastSeenAt: string | null;
  /** Milliseconds since the primary client's last tool call (or since it connected). */
  quietMs: number | null;
  /** The best hands-free path any connected client offers. */
  sampling: McpSampling;
  /** Whether a connected client can make pictures: yes when one can, no when none can, else unknown. */
  images: McpImages;
  /** What the setup panel shows. */
  setup: McpSetup;
};

export type McpSetup = {
  /** The repository folder, for the command lines. */
  appDir: string;
  /** The MCP endpoint over HTTP, when MCP_HTTP_TOKEN is set (the token itself is never sent). */
  httpUrl: string | null;
  /** `npm run mcp` finds this API and passes through to it (the local link file is written). */
  localLink: boolean;
};

/** The answer of POST /api/mcp/ping: per connected client whether it answered and how fast. */
export type McpPingResult = {
  ok: boolean;
  /** One sentence for the user. */
  message: string;
  clients: { id: string; name: string; ok: boolean; ms: number | null; detail: string }[];
};

// ------------------------------------------------------------------------------------------------ studio requests

export const STUDIO_REQUEST_STATES = ['queued', 'picked_up', 'working', 'done', 'failed', 'cancelled'] as const;
export type StudioRequestState = (typeof STUDIO_REQUEST_STATES)[number];
export const OPEN_REQUEST_STATES: readonly StudioRequestState[] = ['queued', 'picked_up', 'working'];

export type StudioRequest = {
  id: string;
  projectId: string;
  effectId: string;
  /** What the user typed. */
  text: string;
  state: StudioRequestState;
  /** sampling: the server ran it through the client's model at once; client: the client took it itself. Null while queued. */
  via: 'sampling' | 'client' | null;
  /** The client that took it (its name from initialize). */
  client: string | null;
  /** The saved version the user's work was based on when it was sent. */
  baseVersion: number;
  /** What happened, in plain words, newest last: tool calls as they stream in. */
  steps: { at: string; text: string }[];
  /** The version it made. */
  version: number | null;
  note: string | null;
  error: string | null;
  /** The effect agent run behind a sampling request. */
  runId: string | null;
  /**
   * Feedback the request carries (spec 97a): the notes aimed at layers (index from 0, as the MCP tools count) and
   * hints from fixes people kept for the same chips on the same layer kinds. Null: a plain text request.
   */
  feedback: (StudioFeedback & { hints: string[] }) | null;
  createdAt: string;
  updatedAt: string;
};

export const studioRequestInput = z
  .strictObject({
    text: z.string().trim().min(3, 'Say in a few words what to change').max(2000, 'Keep it under 2000 characters').optional(),
    /** The saved version the user's work is based on (default: the latest). */
    baseVersion: z.number().int().min(0).optional(),
    /** Feedback on layers or the effect (spec 97a); without a text its request text becomes the text. */
    feedback: studioFeedback.optional(),
  })
  .refine((r) => r.text !== undefined || r.feedback !== undefined, { message: 'Say in a few words what to change', path: ['text'] });

export const updateStudioRequestInput = z.strictObject({
  requestId: z.string().describe('The request id from get_studio_requests or get_open_effect'),
  state: z.enum(['working', 'done', 'failed']).describe('working: you started; done: you finished (with note); failed: you cannot do it (with error)'),
  note: z.string().trim().max(1000).optional().describe('done: one or two sentences for the user on what changed'),
  error: z.string().trim().max(1000).optional().describe('failed: why, in plain words, and what the user could do'),
  version: z.number().int().min(1).optional().describe('The version you made (default: the newest version saved over MCP since it was taken)'),
});

/**
 * Where the picture behind a texture or flipbook came from (spec 95b): mcp: the connected AI made it (sampling, or
 * import_image); fal: the image key (fal, Gemini or OpenAI, the name is kept for older clients); local: drawn here, free (procedural).
 */
export const IMAGE_SOURCES = ['mcp', 'fal', 'local'] as const;
export type ImageSource = (typeof IMAGE_SOURCES)[number];

/**
 * A picture being made for an effect, live in the studio (spec 95b). brief: the AI asked how to paint one (it is
 * probably making it now); making: the server asked the client or a provider for one; made: it arrived (assetId);
 * failed: it did not (error), and what happened next (note).
 */
export type McpImageEvent = {
  id: string;
  stage: 'brief' | 'making' | 'made' | 'failed';
  projectId: string | null;
  effectId: string | null;
  /** The MCP client's name from initialize, when an MCP client is behind it. */
  client: string | null;
  source: ImageSource | null;
  /** texture or flipbook kind */
  kind: string | null;
  /** What is painted, in the AI's words. */
  subject: string;
  /** brief: the canvas, background and colour rules in one line. */
  brief: string | null;
  assetId: string | null;
  error: string | null;
  note: string | null;
  at: string;
};

/** What GET /api/mcp/stream sends: the status whenever it changes, each studio request that changes, and pictures being made. */
export type McpStreamEvent =
  | { type: 'status'; status: McpStatus }
  | { type: 'request'; request: StudioRequest }
  | { type: 'image'; image: McpImageEvent };
