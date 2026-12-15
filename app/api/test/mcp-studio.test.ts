// Spec 94a: MCP presence (states over time), the studio request queue (taken once, tool calls as steps, closed by
// finish, the sweep for quiet clients) and the translation between the Messages API and MCP sampling.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MCP_IDLE_MS, MCP_STREAM_LOST_MS, MCP_WORKING_MS, type McpStreamEvent } from '@fx/shared';
import { createMcpHub, samplingOf } from '../src/mcp/presence';
import { toMessageStream, toSamplingRequest } from '../src/mcp/sampling';
import { createTools } from '../src/tools';
import { requestTools } from '../src/tools/requests';
import { call, effectsDir, makeApp, type TestApp } from './helpers';

const setup = { appDir: '/repo', httpUrl: null, localLink: true };

describe('presence', () => {
  it('goes from not set up to connected, working, connected and idle with the clock, and back when the client leaves', () => {
    let now = 1_000_000;
    const hub = createMcpHub({ setup, now: () => now, tickMs: 60_000 });
    const events: McpStreamEvent[] = [];
    const stop = hub.subscribe('u1', (e) => events.push(e));
    expect(hub.status('u1')).toMatchObject({ state: 'not_set_up', primary: null, lastSeenAt: null });

    hub.connect({ id: 's1', userId: 'u1', name: 'Claude Code', version: '2.1', transport: 'bridge', sampling: 'none', reachable: true });
    expect(hub.status('u1')).toMatchObject({ state: 'connected', primary: { name: 'Claude Code', transport: 'bridge' } });
    expect(hub.status('other').state).toBe('not_set_up');

    hub.call('s1', { tool: 'render_clip', effectId: 'e1' });
    expect(hub.status('u1')).toMatchObject({ state: 'working', primary: { lastTool: 'render_clip', effectId: 'e1' } });
    now += MCP_WORKING_MS + 1;
    expect(hub.status('u1').state).toBe('connected');
    now += MCP_IDLE_MS;
    expect(hub.status('u1').state).toBe('idle');
    expect(hub.status('u1').quietMs).toBeGreaterThanOrEqual(MCP_IDLE_MS);

    hub.disconnect('s1');
    expect(hub.status('u1')).toMatchObject({ state: 'not_set_up' });
    expect(hub.status('u1').lastSeenAt).not.toBeNull();
    // only changes were sent: connect, call, leave
    expect(events.filter((e) => e.type === 'status').map((e) => (e.type === 'status' ? e.status.state : ''))).toEqual(['connected', 'working', 'not_set_up']);
    stop();
    hub.close();
  });

  it('drops a heartbeat client whose heartbeat stopped and picks the hands-free client', async () => {
    let now = 5_000_000;
    const hub = createMcpHub({ setup, now: () => now, tickMs: 60_000 });
    hub.heartbeat('u1', { id: 'x', name: 'Desktop', version: '1' });
    expect(hub.status('u1').clients[0]).toMatchObject({ transport: 'stdio', id: 'stdio:x' });
    now += 60_000;
    expect(hub.status('u1').state).toBe('not_set_up');

    const createMessage = async () => ({ role: 'assistant' as const, content: { type: 'text', text: 'hi' }, model: 'm' });
    hub.connect({ id: 'a', userId: 'u1', name: 'Plain', version: '', transport: 'http', sampling: 'basic', reachable: true, control: { ping: async () => undefined, createMessage } });
    expect(hub.samplingClient('u1')).toBeNull();
    hub.connect({ id: 'b', userId: 'u1', name: 'Tools', version: '', transport: 'http', sampling: 'tools', reachable: false, control: { ping: async () => undefined, createMessage } });
    expect(hub.samplingClient('u1'), 'not reachable: no event stream').toBeNull();
    hub.setReachable('b', true);
    expect(hub.samplingClient('u1')?.name).toBe('Tools');
    expect(hub.status('u1').sampling).toBe('tools');

    hub.connect({ id: 'c', userId: 'u1', name: 'Silent', version: '', transport: 'http', sampling: 'none', reachable: true, control: { ping: () => new Promise(() => undefined) } });
    const ping = await hub.ping('u1', 100);
    expect(ping.ok).toBe(true);
    expect(ping.clients.find((c) => c.name === 'Silent')).toMatchObject({ ok: false });
    expect(ping.clients.find((c) => c.name === 'Tools')).toMatchObject({ ok: true });
    expect((await hub.ping('nobody')).message).toMatch(/No MCP client is connected/);
    hub.close();
  });

  it('lets a client that quit without goodbye (stream closed, not reopened) go soon, one without a stream stays', () => {
    let now = 9_000_000;
    const hub = createMcpHub({ setup, now: () => now, tickMs: 60_000 });
    hub.connect({ id: 'gone', userId: 'u1', name: 'Quit', version: '', transport: 'http', sampling: 'none', reachable: false });
    hub.setReachable('gone', true);
    hub.connect({ id: 'calm', userId: 'u1', name: 'No stream', version: '', transport: 'http', sampling: 'none', reachable: false });
    hub.setReachable('gone', false);
    now += MCP_STREAM_LOST_MS - 1000;
    expect(hub.status('u1').clients.map((c) => c.name).sort()).toEqual(['No stream', 'Quit']);
    now += 2000;
    expect(hub.status('u1').clients.map((c) => c.name)).toEqual(['No stream']);
    hub.close();
  });

  it('reads the sampling a client offers from its capabilities', () => {
    expect(samplingOf(undefined)).toBe('none');
    expect(samplingOf({})).toBe('none');
    expect(samplingOf({ sampling: {} })).toBe('basic');
    expect(samplingOf({ sampling: { tools: {} } })).toBe('tools');
  });
});

describe('studio requests', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp();
  });
  afterAll(() => t.close());

  async function newEffect(name: string) {
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const p = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: `P ${name}` } });
    const e = await call(t.app, { method: 'POST', url: `/api/projects/${p.json.id}/effects`, payload: { name, graph } });
    return { projectId: p.json.id as string, effectId: e.json.effect.id as string };
  }
  const user = () => t.user;

  it('validates, queues, is taken once and ends with the version the client saved', async () => {
    const { effectId } = await newEffect('Queue');
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${effectId}/requests`, payload: { text: 'no' } })).status).toBe(400);
    expect((await call(t.app, { method: 'POST', url: '/api/effects/not-an-id/requests', payload: { text: 'bigger please' } })).status).toBe(404);
    const r = await call(t.app, { method: 'POST', url: `/api/effects/${effectId}/requests`, payload: { text: 'bigger please' } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ state: 'queued', baseVersion: 1, via: null });

    let clock = Date.now();
    const tools = requestTools({ db: t.database.db } as never, () => new Date(clock));
    expect((await tools.pendingStudioRequests(user(), { effectId })).map((x) => x.id)).toEqual([r.json.id]);
    const a = await tools.takeStudioRequests(user(), { client: 'A' });
    expect(a.map((x) => x.state)).toEqual(['picked_up']);
    const b = await tools.takeStudioRequests(user(), { client: 'B' });
    expect(b, 'another client does not get a taken request').toEqual([]);

    // a tool call of A on the effect: working, with the step
    clock += 1000;
    await tools.noteToolCall(user(), { client: 'A', tool: 'render_clip', effectId, ok: true });
    let now = await tools.getStudioRequest(user(), { id: r.json.id });
    expect(now.state).toBe('working');
    expect(now.steps.at(-1)?.text).toBe('Watched it in motion');
    // B's calls do not count for A's request
    await tools.noteToolCall(user(), { client: 'B', tool: 'get_effect', effectId, ok: true });
    expect((await tools.getStudioRequest(user(), { id: r.json.id })).steps).toHaveLength(now.steps.length);

    // a version saved over MCP, then the client goes quiet: the sweep closes it with that version
    const latest = (await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json;
    await createTools({ db: t.database.db } as never).createVersion({ ...user(), via: 'mcp' }, { effectId, graph: latest.graph, note: 'AI: bigger' });
    clock += 3 * 60_000;
    expect(await tools.sweepStudioRequests()).toBe(1);
    now = await tools.getStudioRequest(user(), { id: r.json.id });
    expect(now).toMatchObject({ state: 'done', version: 2 });
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/versions` })).json.items[0].via).toBe('mcp');
  });

  it('puts a taken request back when the client never starts, and fails one it stopped working on', async () => {
    const { effectId } = await newEffect('Sweep');
    let clock = Date.now();
    const tools = requestTools({ db: t.database.db } as never, () => new Date(clock));
    const one = await tools.createStudioRequest(user(), { effectId, text: 'first one' });
    await tools.takeStudioRequests(user(), { effectId, client: 'A' });
    clock += 11 * 60_000;
    await tools.sweepStudioRequests();
    expect((await tools.getStudioRequest(user(), { id: one.id })).state).toBe('queued');

    await tools.takeStudioRequests(user(), { effectId, client: 'A' });
    await tools.updateStudioRequest(user(), { requestId: one.id, state: 'working' });
    clock += 21 * 60_000;
    await tools.sweepStudioRequests();
    const failed = await tools.getStudioRequest(user(), { id: one.id });
    expect(failed.state).toBe('failed');
    expect(failed.error).toMatch(/stopped working/);
    await expect(tools.updateStudioRequest(user(), { requestId: one.id, state: 'done' })).rejects.toMatchObject({ status: 409 });
  });

  it('closes the request of an effect when the client finishes it, and is cancelled from the studio', async () => {
    const { effectId } = await newEffect('Finish');
    const tools = requestTools({ db: t.database.db } as never);
    const r = await tools.createStudioRequest(user(), { effectId, text: 'finish me' });
    await tools.takeStudioRequests(user(), { client: 'A' });
    const closed = await tools.finishRequestsOf(user(), { client: 'A', effectId, version: 7, note: 'Done it.' });
    expect(closed.map((x) => [x.id, x.state, x.version])).toEqual([[r.id, 'done', 7]]);

    const c = await call(t.app, { method: 'POST', url: `/api/effects/${effectId}/requests`, payload: { text: 'cancel me' } });
    const cancelled = await call(t.app, { method: 'POST', url: `/api/requests/${c.json.id}/cancel` });
    expect(cancelled.json.state).toBe('cancelled');
    const list = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/requests` });
    expect(list.json.items.map((x: { text: string }) => x.text)).toEqual(['cancel me', 'finish me']);
  });

  it('answers the status and the stream for the studio', async () => {
    const s = await call(t.app, { method: 'GET', url: '/api/mcp/status' });
    expect(s.json).toMatchObject({ state: 'not_set_up', clients: [] });
    const p = await call(t.app, { method: 'POST', url: '/api/mcp/ping' });
    expect(p.json.ok).toBe(false);
  });
});

describe('sampling translation', () => {
  it('turns a Messages API request into a sampling request', () => {
    const req = toSamplingRequest({
      max_tokens: 64000,
      system: [{ type: 'text', text: 'You are the artist.' }],
      tools: [{ name: 'finish', description: 'End', input_schema: { type: 'object' } }],
      messages: [
        { role: 'user', content: 'Make it icy' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'Looking' }, { type: 'tool_use', id: 't1', name: 'render_frames', input: {} }] },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
            { type: 'text', text: 'note' },
          ],
        },
      ],
    });
    expect(req.systemPrompt).toBe('You are the artist.');
    expect(req.maxTokens).toBe(32000);
    expect(req.tools).toEqual([{ name: 'finish', description: 'End', inputSchema: { type: 'object' } }]);
    expect(req.toolChoice).toEqual({ mode: 'auto' });
    expect(req.messages[0]).toEqual({ role: 'user', content: { type: 'text', text: 'Make it icy' } });
    // thinking stays with the client
    expect(req.messages[1]!.content).toEqual([{ type: 'text', text: 'Looking' }, { type: 'tool_use', id: 't1', name: 'render_frames', input: {} }]);
    // tool results only, the text goes into the last result
    expect(req.messages[2]!.content).toEqual([
      { type: 'tool_result', toolUseId: 't1', content: [{ type: 'text', text: 'ok' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'text', text: 'note' }] },
    ]);
  });

  it('turns a sampling answer into the API event stream with no usage', () => {
    const s = toMessageStream({ role: 'assistant', model: 'their-model', stopReason: 'toolUse', content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't9', name: 'finish', input: { note: 'n' } }] }, 0);
    expect(s).toContain('"model":"their-model"');
    expect(s).toContain('"input_tokens":0');
    expect(s).toContain('"id":"t9"');
    expect(s).toContain('"stop_reason":"tool_use"');
    expect(toMessageStream({ role: 'assistant', model: '', content: { type: 'text', text: 'done' } }, 1)).toContain('"stop_reason":"end_turn"');
  });
});
