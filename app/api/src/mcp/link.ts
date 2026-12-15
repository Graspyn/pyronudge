// The local link between the API and `npm run mcp` (spec 94a). The running API writes DATA_DIR/mcp-link.json with its
// address and a token of its own (readable by this user only); the stdio server reads it and, when that API answers,
// passes the client's messages through to the API's /mcp instead of opening the database itself. One process owns
// the data (PGlite opens a folder in one process only), and the studio sees the client.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chmod, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type McpLink = { url: string; token: string; pid: number; startedAt: string };

export const linkFile = (dataDir: string) => join(dataDir, 'mcp-link.json');

export const newLinkToken = () => randomBytes(24).toString('base64url');

/** Writes the link file (mode 600). */
export async function writeLink(dataDir: string, link: McpLink): Promise<void> {
  const file = linkFile(dataDir);
  await writeFile(file, `${JSON.stringify(link)}\n`, { mode: 0o600 });
  await chmod(file, 0o600).catch(() => undefined);
}

/** Removes the link file, only when it is still this process's. */
export async function removeLink(dataDir: string, pid = process.pid): Promise<void> {
  const link = readLink(dataDir);
  if (link && link.pid === pid) await rm(linkFile(dataDir), { force: true });
}

/** The link file, or null when there is none or it is not readable. */
export function readLink(dataDir: string): McpLink | null {
  try {
    const v = JSON.parse(readFileSync(linkFile(dataDir), 'utf8')) as Partial<McpLink>;
    if (typeof v.url !== 'string' || typeof v.token !== 'string' || !v.token) return null;
    return { url: v.url, token: v.token, pid: Number(v.pid) || 0, startedAt: String(v.startedAt ?? '') };
  } catch {
    return null;
  }
}

/** Whether the API of a link answers (GET /api/health within `timeoutMs`). */
export async function linkAlive(link: McpLink, timeoutMs = 1500): Promise<boolean> {
  try {
    const r = await fetch(`${link.url}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch {
    return false;
  }
}
