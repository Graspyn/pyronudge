// Which AI the studio's AI box talks to (spec 94a): the in-app effect agent, or the connected MCP client. Without a
// choice it follows the MCP status (MCP while a client is connected); a choice the user makes is kept per project.

import type { McpStatus } from '@fx/shared';

export type AiMode = 'app' | 'mcp';
const KEY = 'fx.studio.aiMode';

function readAll(): Record<string, AiMode> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, AiMode>) : {};
  } catch {
    return {};
  }
}

/** The mode the user chose for this project, if any. */
export function storedMode(projectId: string): AiMode | null {
  const m = readAll()[projectId];
  return m === 'app' || m === 'mcp' ? m : null;
}

export function storeMode(projectId: string, mode: AiMode) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [projectId]: mode }));
  } catch {
    // private mode: the choice lasts for this page only
  }
}

/** Whether an MCP client is connected (any state but not set up). */
export const mcpConnected = (s: McpStatus | null) => Boolean(s && s.state !== 'not_set_up');

/** The user's choice, else MCP while a client is connected, else the in-app AI. */
export function effectiveMode(stored: AiMode | null, status: McpStatus | null): AiMode {
  return stored ?? (mcpConnected(status) ? 'mcp' : 'app');
}
