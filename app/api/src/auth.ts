import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { STUDIO_TAB_HEADER, studioTabId } from '@fx/shared';
import { ApiError } from './errors';
import type { CurrentUser } from './tools';

declare module 'fastify' {
  interface FastifyInstance {
    devUser: CurrentUser;
    /** Bearer tokens of the callers that act as "the AI" (the MCP server over HTTP, later the effect agent). */
    aiTokens: string[];
  }
}

/**
 * The user a request acts for. There are no accounts yet (package 15): every request is the local development
 * user. Real sign-in replaces this one function.
 */
export async function currentUser(request: FastifyRequest): Promise<CurrentUser> {
  const user = request.server.devUser;
  // the studio names its tab on every request, so the versions it saves are known as its own (not the AI's)
  const tab = request.headers[STUDIO_TAB_HEADER];
  if (typeof tab === 'string' && studioTabId.safeParse(tab).success && !callerMay(request, 'make_assets')) {
    return { ...user, studioTab: tab };
  }
  return user;
}

/** What only some callers may do. make_assets: textures, flipbooks and sounds are made by the AI only (spec 13). */
export type Capability = 'make_assets';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Whether the caller of this request may do `what`. Today: a request is "the AI" when it carries
 * `Authorization: Bearer <token>` with the MCP HTTP token (or another configured AI token); a normal browser request
 * never is. Sign-in (package 15) and the effect agent (package 14) replace or extend this one function.
 */
export function callerMay(request: FastifyRequest, what: Capability): boolean {
  if (what !== 'make_assets') return false;
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '');
  if (!m) return false;
  const given = digest(m[1]!.trim());
  return request.server.aiTokens.some((t) => t.length > 0 && timingSafeEqual(given, digest(t)));
}

export function requireCaller(request: FastifyRequest, what: Capability) {
  if (!callerMay(request, what)) {
    throw new ApiError(
      403,
      'ai_only',
      'Textures, flipbooks and sounds are made by the AI. Add pictures, videos and keyframes as references and generate the effect.',
    );
  }
}
