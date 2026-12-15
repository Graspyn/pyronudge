// Spec 94a: the studio sees the MCP client live (sessions over HTTP, `npm run mcp` passing through), can ping it,
// queues the user's requests for it, and runs a request hands-free through a client that offers sampling with tools.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CreateMessageRequestSchema, type CreateMessageRequest } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import type { McpStatus, StudioRequest } from '@fx/shared';
import { buildApp } from '@fx/api/src/app';
import { DEFAULT_AGENT_MODEL } from '@fx/api/src/agent';
import { createStandInRenderer } from '@fx/api/src/agent/render';
import { DEFAULT_ENGINE_DIR } from '@fx/api/src/compose/engine';
import { startBridge } from '../src/bridge';
import { jsonOf, makeEnv, repo, textOf, type TestEnv } from './helpers';

const TOKEN = 'studio-test-token';
const LOCAL = 'local-link-token';

let env: TestEnv;
let app: FastifyInstance;
let base: string;
let dir: string;

const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const status = async () => (await app.inject({ url: '/api/mcp/status' })).json() as McpStatus;

beforeAll(async () => {
  env = await makeEnv();
  dir = await mkdtemp(join(tmpdir(), 'fx-studio-mcp-'));
  app = await buildApp({
    ...env.deps,
    devUser: env.user,
    mcp: { httpToken: TOKEN, appUrl: 'http://x.test', localToken: LOCAL, apiUrl: 'http://127.0.0.1:0' },
    // the effect agent runs on whatever model client a run brings (sampling); it has no key of its own here
    agent: { client: null, model: DEFAULT_AGENT_MODEL, limitUsdPerRun: 1, renderer: createStandInRenderer(), engineDir: DEFAULT_ENGINE_DIR },
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await app.close();
  await env.close();
  await rm(dir, { recursive: true, force: true });
});

async function httpClient(name: string, opts: { sampling?: boolean; token?: string } = {}) {
  const client = new Client({ name, version: '2.1' }, { capabilities: opts.sampling ? { sampling: { tools: {} } } : {} });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${opts.token ?? TOKEN}` } },
  });
  await client.connect(transport);
  return { client, transport };
}

async function effect(name = 'Spark') {
  const project = await env.tools.createProject(env.user, { name: `P ${name}` });
  const made = await env.tools.createEffect(env.user, { projectId: project.id, name, description: 'a small spark hit' });
  await env.tools.createVersion(env.user, {
    effectId: made.effect.id,
    graph: { format: 'fxgraph', version: '0.2', name, length: 0.6, impact: 0.05, layers: [{ type: 'sprite', textures: ['glow'] }] },
    note: 'start',
  });
  return made.effect;
}

describe('presence over HTTP sessions', () => {
  it('is not set up before any client, then shows the client by name, live, and forgets it when it leaves', async () => {
    expect((await status()).state).toBe('not_set_up');
    expect((await status()).lastSeenAt).toBeNull();

    const { client, transport } = await httpClient('Claude Code');
    const s1 = await until(status, (s) => s.state === 'connected' && s.primary?.reachable === true);
    expect(s1.primary).toMatchObject({ name: 'Claude Code', version: '2.1', transport: 'http', sampling: 'none', reachable: true });
    expect(transport.sessionId).toBeTruthy();

    const eff = await effect('Presence');
    await client.callTool({ name: 'get_effect', arguments: { effectId: eff.id } });
    const s2 = await status();
    expect(s2.state).toBe('working');
    expect(s2.primary).toMatchObject({ lastTool: 'get_effect', effectId: eff.id });

    // test connection: a ping round trip over the client's event stream
    const ping = (await app.inject({ method: 'POST', url: '/api/mcp/ping' })).json();
    expect(ping.ok).toBe(true);
    expect(ping.clients[0]).toMatchObject({ name: 'Claude Code', ok: true });
    expect(ping.message).toMatch(/Claude Code is connected/);

    await transport.terminateSession();
    await client.close();
    const s3 = await until(status, (s) => s.state === 'not_set_up');
    expect(s3.state).toBe('not_set_up');
    expect(s3.lastSeenAt).not.toBeNull();
  });

  it('streams the status as server-sent events', async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/mcp/stream`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    let text = '';
    const read = async (want: RegExp) => {
      const end = Date.now() + 8000;
      while (!want.test(text) && Date.now() < end) {
        const { value } = await reader.read();
        text += new TextDecoder().decode(value);
      }
    };
    await read(/event: status/);
    const { client, transport } = await httpClient('Live Client');
    await read(/Live Client/);
    expect(text).toMatch(/"state":"connected"/);
    await transport.terminateSession();
    await client.close();
    ctrl.abort();
  });

  it('accepts the local token only from this computer and a stateless request without a session', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    // inject comes from 127.0.0.1
    const ok = await app.inject({ method: 'POST', url: '/mcp', headers: { ...headers, authorization: `Bearer ${LOCAL}` }, payload: init });
    expect(ok.statusCode).toBe(200);
    const sid = ok.headers['mcp-session-id'];
    expect(sid).toBeTruthy();
    const far = await app.inject({ method: 'POST', url: '/mcp', remoteAddress: '10.0.0.5', headers: { ...headers, authorization: `Bearer ${LOCAL}` }, payload: init });
    expect(far.statusCode).toBe(401);
    // an unknown session: 404, so the client starts again
    const gone = await app.inject({ method: 'POST', url: '/mcp', headers: { ...headers, authorization: `Bearer ${TOKEN}`, 'mcp-session-id': 'nope' }, payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' } });
    expect(gone.statusCode).toBe(404);
    // no session at all: answered on its own, as before sessions
    const list = await app.inject({ method: 'POST', url: '/mcp', headers: { ...headers, authorization: `Bearer ${TOKEN}` }, payload: { jsonrpc: '2.0', id: 3, method: 'tools/list' } });
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('get_studio_requests');
    await app.inject({ method: 'DELETE', url: '/mcp', headers: { authorization: `Bearer ${LOCAL}`, 'mcp-session-id': String(sid) } });
  });

  it('takes heartbeats from a stdio server on its own', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/mcp/presence', headers: { authorization: `Bearer ${LOCAL}` }, payload: { id: 'abc', name: 'Desktop App', version: '1', lastTool: 'list_projects', lastCallAt: new Date().toISOString() } });
    expect(r.statusCode).toBe(200);
    const s = await status();
    expect(s.clients.find((c) => c.name === 'Desktop App')).toMatchObject({ transport: 'stdio', lastTool: 'list_projects' });
    expect((await app.inject({ method: 'POST', url: '/api/mcp/presence', payload: { id: 'x' } })).statusCode).toBe(401);
    await app.inject({ method: 'POST', url: '/api/mcp/presence', headers: { authorization: `Bearer ${LOCAL}` }, payload: { id: 'abc', gone: true } });
    expect((await status()).clients.find((c) => c.name === 'Desktop App')).toBeUndefined();
  });
});

describe('npm run mcp passing through to the API', () => {
  it('shows the real client, runs tools, reads import_image paths on this side and leaves cleanly', async () => {
    const [clientSide, bridgeSide] = InMemoryTransport.createLinkedPair();
    const bridge = await startBridge({
      client: bridgeSide,
      link: () => ({ url: base, token: LOCAL, pid: 0, startedAt: '' }),
      importDirs: [],
      log: () => undefined,
    });
    const client = new Client({ name: 'Claude Desktop', version: '9' });
    await client.connect(clientSide);
    const s = await until(status, (x) => x.clients.some((c) => c.name === 'Claude Desktop' && c.reachable));
    expect(s.clients.find((c) => c.name === 'Claude Desktop')).toMatchObject({ transport: 'bridge', reachable: true });

    const made = jsonOf(await client.callTool({ name: 'create_project', arguments: { name: 'Bridged' } }));
    expect(made.name).toBe('Bridged');
    const eff = await effect('Bridged hit');
    const imported = await client.callTool({
      name: 'import_image',
      arguments: { projectId: eff.projectId, effectId: eff.id, path: join(repo, 'app/fixtures/flare.png'), prompt: 'a flare' },
    });
    expect(imported.isError, textOf(imported)).toBeFalsy();
    expect(textOf(imported)).toContain('flare');

    // ping goes API -> bridge -> client and back
    const ping = (await app.inject({ method: 'POST', url: '/api/mcp/ping' })).json();
    expect(ping.clients.find((c: { name: string }) => c.name === 'Claude Desktop')).toMatchObject({ ok: true });

    await client.close();
    await bridge.close();
    await until(status, (x) => !x.clients.some((c) => c.name === 'Claude Desktop'));
    expect((await status()).clients.some((c) => c.name === 'Claude Desktop')).toBe(false);
  });

  it('opens a new session when the API forgot the old one', async () => {
    const [clientSide, bridgeSide] = InMemoryTransport.createLinkedPair();
    const bridge = await startBridge({ client: bridgeSide, link: () => ({ url: base, token: LOCAL, pid: 0, startedAt: '' }), importDirs: [], log: () => undefined });
    const client = new Client({ name: 'Restart Client', version: '1' });
    await client.connect(clientSide);
    const s = await until(status, (x) => x.clients.some((c) => c.name === 'Restart Client'));
    const id = s.clients.find((c) => c.name === 'Restart Client')!.id;
    // the session is gone on the server's side (as after a restart)
    await app.inject({ method: 'DELETE', url: '/mcp', headers: { authorization: `Bearer ${LOCAL}`, 'mcp-session-id': id } });
    const list = await client.callTool({ name: 'list_projects', arguments: {} });
    expect(list.isError).toBeFalsy();
    const after = await until(status, (x) => x.clients.some((c) => c.name === 'Restart Client' && c.id !== id));
    expect(after.clients.filter((c) => c.name === 'Restart Client')).toHaveLength(1);
    await client.close();
    await bridge.close();
  });
});

describe('studio requests', () => {
  it('queues what the user sends, a client takes it, its tool calls stream in, finish_effect closes it with an MCP version', async () => {
    const eff = await effect('Queued');
    const created = await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'make it bigger' } });
    expect(created.statusCode).toBe(201);
    const req = created.json() as StudioRequest;
    expect(req).toMatchObject({ state: 'queued', text: 'make it bigger', baseVersion: 2, via: null });

    const { client, transport } = await httpClient('Claude Code');
    // get_open_effect would list it; get_studio_requests takes it
    const taken = jsonOf(await client.callTool({ name: 'get_studio_requests', arguments: {} }));
    expect(taken.requests.map((r: { id: string }) => r.id)).toEqual([req.id]);
    let now = (await app.inject({ url: `/api/effects/${eff.id}/requests` })).json().items[0] as StudioRequest;
    expect(now).toMatchObject({ state: 'picked_up', via: 'client', client: 'Claude Code' });
    // taken once: a second call (another client) does not get it again as new
    const again = jsonOf(await client.callTool({ name: 'get_studio_requests', arguments: {} }));
    expect(again.requests).toHaveLength(1);

    await client.callTool({ name: 'update_effect_layers', arguments: { effectId: eff.id, edits: [{ op: 'set', layer: 0, param: 'size_to', value: 2 }] } });
    now = await until(
      async () => (await app.inject({ url: `/api/effects/${eff.id}/requests` })).json().items[0] as StudioRequest,
      (r) => r.state === 'working',
    );
    expect(now.state).toBe('working');
    expect(now.steps.map((s) => s.text)).toContain('Changed layers');
    expect(now.version).toBe(3);

    const done = jsonOf(await client.callTool({ name: 'update_studio_request', arguments: { requestId: req.id, state: 'done', note: 'Twice as big.' } }));
    expect(done.request.state).toBe('done');
    expect(done.version).toBe(3);
    const versions = await env.tools.listVersions(env.user, { effectId: eff.id });
    expect(versions.find((v) => v.number === 3)?.via).toBe('mcp');
    await transport.terminateSession();
    await client.close();
  });

  it('lists waiting requests in get_open_effect and waits for one with get_studio_requests wait', async () => {
    const eff = await effect('Waiting');
    await env.tools.reportStudioTab(env.user, { tabId: 'tab-waiting-1', projectId: eff.projectId, effectId: eff.id, version: 1 });
    const { client, transport } = await httpClient('Waiter');
    const waiting = client.callTool({ name: 'get_studio_requests', arguments: { effectId: eff.id, wait: 10 } });
    await new Promise((r) => setTimeout(r, 300));
    const open0 = jsonOf(await client.callTool({ name: 'get_open_effect', arguments: {} }));
    expect(open0.requests).toEqual([]);
    await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'more sparks' } });
    const got = jsonOf(await waiting);
    expect(got.requests[0]).toMatchObject({ text: 'more sparks', effectId: eff.id });
    await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'and a ring' } });
    const open1 = jsonOf(await client.callTool({ name: 'get_open_effect', arguments: {} }));
    expect(open1.requests.map((r: { text: string }) => r.text)).toEqual(['and a ring']);
    expect(open1.message).toMatch(/get_studio_requests/);
    await transport.terminateSession();
    await client.close();
  });

  it('runs a request hands-free through a client that offers sampling with tools', async () => {
    const eff = await effect('Hands-free');
    const asked: CreateMessageRequest['params'][] = [];
    const client = new Client({ name: 'Sampling Client', version: '1' }, { capabilities: { sampling: { tools: {} } } });
    // a stand-in model on the client's side: one edit, a look, then finish
    client.setRequestHandler(CreateMessageRequestSchema, async (req) => {
      asked.push(req.params);
      const turn = asked.length - 1;
      const step =
        turn === 0
          ? { name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'size_to', value: 1.5 }] } }
          : turn === 1
            ? { name: 'render_frames', input: {} }
            : { name: 'finish', input: { note: 'Made the glow larger, by the client\'s model.' } };
      return { role: 'assistant', model: 'client-model', stopReason: 'toolUse', content: [{ type: 'tool_use', id: `t${turn}`, name: step.name, input: step.input }] } as never;
    });
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${TOKEN}` } } });
    await client.connect(transport);
    await until(status, (s) => s.sampling === 'tools');

    const created = (await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'a larger glow' } })).json() as StudioRequest;
    expect(created).toMatchObject({ via: 'sampling', state: 'working', client: 'Sampling Client' });
    const end = await until(
      async () => (await app.inject({ url: `/api/effects/${eff.id}/requests` })).json().items[0] as StudioRequest,
      (r) => r.state === 'done' || r.state === 'failed',
      20_000,
    );
    expect(end.error).toBeNull();
    expect(end.state).toBe('done');
    expect(end.version).toBe(3);
    expect(end.steps.length).toBeGreaterThan(2);
    // the agent's playbook and tools went to the client, the request as the task
    expect(asked[0]!.systemPrompt).toContain('effect artist');
    expect(asked[0]!.tools?.map((t) => t.name)).toContain('finish');
    expect(JSON.stringify(asked[0]!.messages)).toContain('a larger glow');
    // the tool result came back as a tool_result block
    expect(JSON.stringify(asked[1]!.messages)).toContain('tool_result');
    const v = await env.tools.getVersion(env.user, { effectId: eff.id, number: 3 });
    expect((v.graph as { layers: { size_to?: number }[] }).layers[0]!.size_to).toBe(1.5);
    expect((await env.tools.listVersions(env.user, { effectId: eff.id })).find((x) => x.number === 3)?.via).toBe('mcp');
    // the run's tokens were the client's: nothing spent here
    const run = (await app.inject({ url: `/api/jobs/${end.runId}` })).json();
    expect(run.costUsd).toBe(0);
    await transport.terminateSession();
    await client.close();
  });

  it('cancels a request from the studio', async () => {
    const eff = await effect('Cancelled');
    const req = (await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'never mind' } })).json() as StudioRequest;
    const c = (await app.inject({ method: 'POST', url: `/api/requests/${req.id}/cancel` })).json() as StudioRequest;
    expect(c.state).toBe('cancelled');
    expect((await app.inject({ method: 'POST', url: `/api/effects/${eff.id}/requests`, payload: { text: 'x' } })).statusCode).toBe(400);
  });
});
