import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '@fx/api/src/app';
import { tokenMatches } from '../src/http';
import { jsonOf, makeEnv, repo, type TestEnv } from './helpers';

describe('stdio', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fx-mcp-stdio-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('starts as a child process, lists the tools and runs list_projects', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join(repo, 'app/mcp/src/stdio.ts')],
      cwd: join(repo, 'app/mcp'),
      env: { ...(process.env as Record<string, string>), DATA_DIR: dir, APP_URL: 'http://x.test' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain('list_projects');
      expect(jsonOf(await client.callTool({ name: 'list_projects', arguments: {} }))).toEqual([]);
      const made = await client.callTool({ name: 'create_project', arguments: { name: 'From stdio' } });
      expect(jsonOf(made).name).toBe('From stdio');
      expect(jsonOf(await client.callTool({ name: 'list_projects', arguments: {} }))).toHaveLength(1);
    } finally {
      await client.close();
    }
  }, 60_000);
});

describe('HTTP at /mcp', () => {
  let env: TestEnv;
  const apps: FastifyInstance[] = [];
  beforeAll(async () => {
    env = await makeEnv();
  });
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
    await env.close();
  });

  async function start(httpToken: string) {
    const app = await buildApp({ ...env.deps, devUser: env.user, mcp: { httpToken, appUrl: 'http://x.test' } });
    apps.push(app);
    return app;
  }
  const init = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  };
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

  it('answers 404 without MCP_HTTP_TOKEN', async () => {
    const app = await start('');
    const r = await app.inject({ method: 'POST', url: '/mcp', headers: { ...headers, authorization: 'Bearer x' }, payload: init });
    expect(r.statusCode).toBe(404);
  });

  it('answers 401 without or with a wrong token', async () => {
    const app = await start('right-token');
    for (const authorization of [undefined, 'Bearer wrong', 'right-token', 'Bearer right-token-and-more', 'Basic right-token']) {
      const r = await app.inject({ method: 'POST', url: '/mcp', headers: { ...headers, ...(authorization ? { authorization } : {}) }, payload: init });
      expect(r.statusCode, String(authorization)).toBe(401);
      expect(r.headers['www-authenticate']).toBe('Bearer');
    }
  });

  it('compares tokens in constant time without throwing on other lengths', () => {
    expect(tokenMatches('Bearer abc', 'abc')).toBe(true);
    expect(tokenMatches('bearer  abc ', 'abc')).toBe(true);
    expect(tokenMatches('Bearer ab', 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
    expect(tokenMatches('Bearer ', '')).toBe(false);
  });

  it('runs a tool call with the right token', async () => {
    const app = await start('right-token');
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as { port: number };
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { authorization: 'Bearer right-token' } },
      }),
    );
    const made = await client.callTool({ name: 'create_project', arguments: { name: 'Over HTTP' } });
    expect(jsonOf(made).name).toBe('Over HTTP');
    expect(JSON.stringify(made)).toContain('http://x.test/p/');
    const list = jsonOf(await client.callTool({ name: 'list_projects', arguments: {} }));
    expect(list.map((p: { name: string }) => p.name)).toContain('Over HTTP');
    await client.close();
  });

  it('leaves the REST API as it was', async () => {
    const app = await start('right-token');
    expect((await app.inject({ url: '/api/health' })).json()).toEqual({ ok: true });
  });
});
