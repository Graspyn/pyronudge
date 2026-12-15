// `npm run mcp` while the API runs (spec 94a): the client's messages pass through to the API's /mcp, so one process
// owns the data and the studio sees the client (its name, its tool calls, a ping, sampling). The client's own
// initialize goes through as it is, so the API sees the real client and its capabilities.
//
// - A file path in import_image is read here (this is the caller's computer) and sent as base64.
// - When the API restarts (a new token, the session gone), the bridge opens a new session by sending the client's
//   initialize again, and sends what failed once more.
// - When the API is gone, requests get an error that says how to start it again.

import { basename } from 'node:path';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  isInitializeRequest,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { readPath } from '@fx/api/src/tools/imports';
import type { McpLink } from '@fx/api/src/mcp/link';
import { BRIDGE_HEADER } from './http';

export type BridgeOptions = {
  /** The client side (stdio in `npm run mcp`, a linked pair in tests). */
  client: Transport;
  /** The API's link: read again when a session is gone (the API restarted with a new token). */
  link: () => McpLink | null;
  /** import_image by path: IMPORT_IMAGE_DIRS, or any file the user can read. */
  importDirs: string[];
  log?: (line: string) => void;
};

const INIT_ID = '__fx_bridge_init__';

export async function startBridge(opts: BridgeOptions): Promise<{ close: () => Promise<void> }> {
  const log = opts.log ?? ((l: string) => console.error(l));
  let init: JSONRPCRequest | null = null;
  let initialized = false;
  let http: StreamableHTTPClientTransport | null = null;
  let closing = false;
  let reopenTimer: NodeJS.Timeout | null = null;
  let reopening: Promise<void> | null = null;

  function makeHttp(link: McpLink): StreamableHTTPClientTransport {
    const t = new StreamableHTTPClientTransport(new URL(`${link.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${link.token}`, [BRIDGE_HEADER]: '1' } },
      reconnectionOptions: { initialReconnectionDelay: 1000, maxReconnectionDelay: 10_000, reconnectionDelayGrowFactor: 1.5, maxRetries: 3 },
    });
    t.onmessage = (m) => {
      // the answer to an initialize the bridge sent again is its own
      if ('id' in m && m.id === INIT_ID) {
        if (isJSONRPCResultResponse(m)) t.setProtocolVersion(String((m.result as { protocolVersion?: unknown }).protocolVersion ?? ''));
        return;
      }
      if (isJSONRPCResultResponse(m) && init && m.id === init.id) {
        const v = (m.result as { protocolVersion?: unknown }).protocolVersion;
        if (typeof v === 'string') t.setProtocolVersion(v);
      }
      void opts.client.send(m).catch(() => undefined);
    };
    // the event stream gave up (the API restarted or stopped): open a new session once it answers again
    t.onerror = () => scheduleReopen();
    t.onclose = () => scheduleReopen();
    return t;
  }

  function scheduleReopen(delay = 2000) {
    if (closing || !init || reopenTimer) return;
    reopenTimer = setTimeout(() => {
      reopenTimer = null;
      void reopen().catch(() => scheduleReopen(Math.min(delay * 2, 30_000)));
    }, delay);
    reopenTimer.unref();
  }

  /** A new session with the client's own initialize (and initialized), on the link as it is now. */
  async function reopen(): Promise<void> {
    reopening ??= (async () => {
      const link = opts.link();
      if (!link || !init) throw new Error('The PyroNudge API is not running.');
      const old = http;
      http = null;
      if (old) {
        old.onclose = undefined;
        old.onerror = undefined;
        // the old session ends (when the API still has it), so the studio never lists the client twice
        await old.terminateSession().catch(() => undefined);
        await old.close().catch(() => undefined);
      }
      const t = makeHttp(link);
      await t.start();
      await t.send({ ...init, id: INIT_ID });
      if (initialized) await t.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      http = t;
      log('MCP bridge: connected to the PyroNudge API again.');
    })().finally(() => {
      reopening = null;
    });
    return reopening;
  }

  /** import_image and import_sound with a path: read here and sent as base64 (the API is not on the caller's side of the path). */
  async function localImport(m: JSONRPCMessage): Promise<JSONRPCMessage> {
    if (!isJSONRPCRequest(m) || m.method !== 'tools/call') return m;
    const p = m.params as { name?: string; arguments?: Record<string, unknown> } | undefined;
    const args = p?.arguments;
    if ((p?.name !== 'import_image' && p?.name !== 'import_sound') || !args || typeof args.path !== 'string') return m;
    const got = await readPath(args.path, opts.importDirs.length ? opts.importDirs : true);
    const { path: _path, ...rest } = args;
    return { ...m, params: { ...p, arguments: { ...rest, base64: got.bytes.toString('base64'), fileName: (rest.fileName as string | undefined) ?? basename(got.fileName) } } };
  }

  async function forward(m: JSONRPCMessage, retry = true): Promise<void> {
    if (!http) {
      if (!init) throw new Error('not initialized');
      await reopen();
    }
    try {
      await http!.send(m);
    } catch (err) {
      // the session is gone (the API restarted or closed it): a new one, then once more
      const gone = err instanceof StreamableHTTPError ? err.code === 404 || err.code === 401 : true;
      if (!retry || !gone || !init) throw err;
      await reopen();
      await http!.send(m);
    }
  }

  const fail = (m: JSONRPCMessage, message: string) => {
    if (!isJSONRPCRequest(m)) return;
    if (m.method === 'tools/call') {
      void opts.client.send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: message }] } }).catch(() => undefined);
    } else {
      void opts.client.send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message } }).catch(() => undefined);
    }
  };

  opts.client.onmessage = (raw) => {
    void (async () => {
      let m: JSONRPCMessage = raw;
      if (isInitializeRequest(m)) {
        init = m as JSONRPCRequest;
        const link = opts.link();
        if (!link) return fail(m, 'The PyroNudge API is not running. Start it with npm run dev, then reconnect.');
        if (!http) {
          http = makeHttp(link);
          await http.start();
        }
      }
      if ('method' in m && m.method === 'notifications/initialized') initialized = true;
      try {
        m = await localImport(m);
      } catch (err) {
        return fail(m, err instanceof Error ? err.message : 'The picture could not be read.');
      }
      try {
        await forward(m);
      } catch (err) {
        log(`MCP bridge: ${err instanceof Error ? err.message : String(err)}`);
        fail(m, 'The PyroNudge API did not answer. Is npm run dev still running? Start it again; the next call reconnects.');
      }
    })();
  };
  opts.client.onclose = () => void close();
  await opts.client.start();

  async function close() {
    if (closing) return;
    closing = true;
    if (reopenTimer) clearTimeout(reopenTimer);
    const t = http;
    http = null;
    if (t) {
      t.onclose = undefined;
      t.onerror = undefined;
      // ends the session, so the studio sees the client go at once
      await t.terminateSession().catch(() => undefined);
      await t.close().catch(() => undefined);
    }
  }
  return { close };
}
