// `npm run mcp`: the MCP server over stdio, with the same configuration as the API.
//
// While the API runs on this computer (it writes DATA_DIR/mcp-link.json), the server passes the client's messages
// through to the API's /mcp (spec 94a): one process owns the data and the studio shows the client live. Without a
// running API it opens the database and storage itself, as before; then it reports to an API that starts later by
// heartbeat (useful with Postgres, where both can open the data). FX_MCP_DIRECT=1 always opens the data itself.
// stdout carries the protocol, so everything else goes to stderr.

import { randomUUID } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MCP_HEARTBEAT_MS } from '@fx/shared';
import { loadEnvFile, openDeps } from '@fx/api/src/boot';
import { loadConfig } from '@fx/api/src/config';
import { createJudge } from '@fx/api/src/judge';
import { linkAlive, readLink } from '@fx/api/src/mcp/link';
import { createTools } from '@fx/api/src/tools';
import { startBridge } from './bridge';
import { createMcpServer } from './server';

console.log = console.error; // a stray log line on stdout would break the protocol

loadEnvFile();
const cfg0 = loadConfig();
const link0 = process.env.FX_MCP_DIRECT === '1' ? null : readLink(cfg0.dataDir);

if (link0 && (await linkAlive(link0))) {
  const bridge = await startBridge({
    client: new StdioServerTransport(),
    link: () => readLink(cfg0.dataDir),
    importDirs: cfg0.mcp.importDirs,
  });
  const shutdown = async () => {
    await bridge.close();
    process.exit(0);
  };
  process.stdin.on('close', shutdown);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  console.error(`MCP server on stdio, passing through to the PyroNudge API at ${link0.url} (the studio shows this client).`);
} else {
  const { cfg, deps, devUser, close, judge, agent } = await openDeps(cfg0);
  const tools = createTools(deps);
  // presence by heartbeat (spec 94a): what this server last did, for an API that runs on the same data
  const me = { id: randomUUID(), lastTool: null as string | null, lastCallAt: null as string | null, effectId: null as string | null };
  const server = createMcpServer({
    tools,
    user: async () => devUser,
    appUrl: cfg.mcp.appUrl,
    judge: createJudge(deps, tools, judge),
    renderer: agent.renderer,
    tmpDir: deps.tmpDir,
    knowledgeDir: deps.knowledgeDir,
    // the server runs on the caller's computer: import_image may read a path (limited by IMPORT_IMAGE_DIRS when set)
    imports: { paths: cfg.mcp.importDirs.length ? cfg.mcp.importDirs : true, urls: cfg.mcp.importUrls },
    onToolCall: (c) => {
      me.lastTool = c.tool;
      me.lastCallAt = new Date().toISOString();
      if (c.effectId) me.effectId = c.effectId;
      void beat();
    },
  });
  async function beat(gone = false) {
    const link = readLink(cfg.dataDir);
    const info = server.server.getClientVersion();
    if (!link || !info) return;
    await fetch(`${link.url}/api/mcp/presence`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${link.token}` },
      body: JSON.stringify({ id: me.id, name: info.name, version: info.version, lastTool: me.lastTool, lastCallAt: me.lastCallAt, effectId: me.effectId, gone }),
      signal: AbortSignal.timeout(2000),
    }).catch(() => undefined);
  }
  const heartbeat = setInterval(() => void beat(), MCP_HEARTBEAT_MS);
  heartbeat.unref();
  server.server.oninitialized = () => void beat();

  const shutdown = async () => {
    clearInterval(heartbeat);
    await beat(true);
    await server.close();
    await close();
    process.exit(0);
  };
  process.stdin.on('close', shutdown);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await server.connect(new StdioServerTransport());
  console.error(`MCP server on stdio. Data in ${cfg.dataDir}. Links go to ${cfg.mcp.appUrl}.`);
}
