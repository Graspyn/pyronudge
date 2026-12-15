// Settings > Keys over HTTP (spec 95a). Every route answers only to this computer:
// - the connection comes from loopback (the API binds to 127.0.0.1 by default; the web app's proxy runs here too),
// - the Host header names loopback (a web page cannot rebind its own name to 127.0.0.1 and read the answer),
// - a browser's Origin, when sent, is loopback too, and Sec-Fetch-Site is not cross-site,
// - changes carry the X-FX-Keys header, which a page on another site cannot send without the API's consent (no CORS).
// Answers never contain a key: status, source and the last four characters only. A token made here is shown once.

import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { KEY_NAMES, KEYS_WRITE_HEADER, setKeyInput, type KeyName } from '@fx/shared';
import { ApiError, badRequest } from '../errors';
import { parseInput } from '../tools/input';
import { testKey } from './check';
import type { Keyring } from './index';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function hostName(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.replace(/:\d+$/, '');
}

/** Why a request may not touch the keys, or null when it comes from this computer. */
export function refuseRemote(req: FastifyRequest): string | null {
  if (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? '')) return 'Keys can be changed only on the computer the studio runs on.';
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.split(',').some((a) => !LOOPBACK_ADDRESSES.has(a.trim()))) {
    return 'Keys can be changed only on the computer the studio runs on.';
  }
  if (!LOOPBACK_NAMES.has(hostName(req.headers.host ?? ''))) return 'Open the studio at 127.0.0.1 or localhost to change keys.';
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') {
    try {
      if (!LOOPBACK_NAMES.has(new URL(origin).hostname.toLowerCase())) return 'Only the studio itself may change keys.';
    } catch {
      return 'Only the studio itself may change keys.';
    }
  } else if (origin === 'null') {
    return 'Only the studio itself may change keys.';
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') return 'Only the studio itself may change keys.';
  return null;
}

type Opts = {
  keyring: Keyring | undefined;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** FX_ANTHROPIC_BASE_URL, when set: a saved Claude key is tested there. */
  anthropicBaseUrl?: string | undefined;
};

export function registerKeyRoutes(api: FastifyInstance, opts: Opts) {
  const ring = () => {
    if (!opts.keyring) throw new ApiError(503, 'keys_unavailable', 'Saving keys is not available on this server. Use .env.');
    return opts.keyring;
  };
  const nameOf = (req: FastifyRequest): KeyName => {
    const n = (req.params as { name?: string }).name;
    if (!(KEY_NAMES as readonly string[]).includes(n ?? '')) throw badRequest(`Unknown key "${String(n).slice(0, 40)}". Keys: ${KEY_NAMES.join(', ')}.`);
    return n as KeyName;
  };
  const guard = (write: boolean) => async (req: FastifyRequest, reply: FastifyReply) => {
    const why = refuseRemote(req);
    if (why) return reply.status(403).send({ error: { code: 'keys_local_only', message: why } });
    if (write && req.headers[KEYS_WRITE_HEADER] !== '1') {
      return reply.status(403).send({ error: { code: 'keys_header_missing', message: `Changes to keys need the ${KEYS_WRITE_HEADER} header.` } });
    }
    reply.header('Cache-Control', 'no-store');
  };

  api.get('/settings/keys', { preHandler: guard(false) }, async () => ring().status(true));

  api.put('/settings/keys/:name', { preHandler: guard(true) }, async (req) => {
    const name = nameOf(req);
    const { value } = parseInput(setKeyInput, req.body ?? {});
    await ring().set(name, value);
    return ring().status(true);
  });

  api.delete('/settings/keys/:name', { preHandler: guard(true) }, async (req) => {
    await ring().remove(nameOf(req));
    return ring().status(true);
  });

  api.post('/settings/keys/:name/test', { preHandler: guard(true) }, async (req) => {
    const name = nameOf(req);
    const r = ring();
    const fromSettings = r.source(name) === 'settings';
    return testKey(name, r.get(name), {
      redact: r.redact,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      // a saved key goes to the public API (or FX_ANTHROPIC_BASE_URL), never to a base URL the host set for itself
      ...(fromSettings || process.env.FX_ANTHROPIC_API_KEY ? { anthropicBaseUrl: opts.anthropicBaseUrl } : { anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL }),
    });
  });

  /** A new MCP token, saved and shown this once (the user pastes it into their AI's MCP settings). */
  api.post('/settings/keys/mcpToken/generate', { preHandler: guard(true) }, async () => {
    const token = randomBytes(32).toString('base64url');
    await ring().set('mcpToken', token);
    return { token, status: ring().status(true) };
  });
}
