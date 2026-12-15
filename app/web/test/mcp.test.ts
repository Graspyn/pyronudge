import { describe, expect, it } from 'vitest';
import type { McpClient, McpImageEvent, McpStatus, StudioRequest } from '@fx/shared';
import { effectiveMode } from '../src/studio/mcp/aiMode';
import { imagesWords, imageStepText, paintingPill, pillOf, queuedHint, sourceBadge, sourceWords } from '../src/studio/mcp/label';
import { mergeImage, mergeRequest } from '../src/studio/mcp/mcpStore';

const setup = { appDir: '/repo', httpUrl: null, localLink: true };
const client: McpClient = {
  id: 's', name: 'Claude Code', version: '2', transport: 'bridge', sampling: 'none', connectedAt: '2026-12-02T10:00:00Z',
  lastCallAt: null, lastTool: null, effectId: null, reachable: true, images: 'no', imagesNote: 'Claude reads pictures but does not make them.',
};
const status = (s: Partial<McpStatus>): McpStatus => ({ state: 'connected', primary: client, clients: [client], lastSeenAt: null, quietMs: 1000, sampling: 'none', images: 'no', setup, ...s });
const none = status({ state: 'not_set_up', primary: null, clients: [] });

describe('the MCP pill', () => {
  it('says each of the four states', () => {
    expect(pillOf(none, 'e1')).toMatchObject({ text: 'MCP: not set up', tone: 'off' });
    expect(pillOf({ ...none, lastSeenAt: '2026-12-02T10:00:00Z' }, 'e1').text).toBe('MCP: not connected');
    expect(pillOf(status({}), 'e1')).toMatchObject({ text: 'MCP: connected (Claude Code)', tone: 'ok' });
    const busy = status({ state: 'working', primary: { ...client, lastTool: 'render_clip', effectId: 'e1' } });
    expect(pillOf(busy, 'e1')).toMatchObject({ text: 'MCP: working on this effect… render clip', tone: 'busy' });
    expect(pillOf(busy, 'e2').text).toBe('MCP: working… render clip');
    expect(pillOf(status({ state: 'idle', quietMs: 5 * 60_000 }), 'e1')).toMatchObject({ text: 'MCP: idle 5 min', tone: 'idle' });
    expect(pillOf(status({ state: 'idle' }), 'e1', 75 * 60_000).text).toBe('MCP: idle 1 h 15 min');
    expect(pillOf(null, 'e1').text).toBe('MCP: checking');
    for (const s of [none, status({})]) expect(pillOf(s, 'e1').tooltip.length).toBeGreaterThan(40);
  });

  it('says plainly where a queued request waits', () => {
    expect(queuedHint(none)).toMatch(/No MCP client is connected/);
    expect(queuedHint(status({}))).toBe(`Sent to your Claude. Say "go" there, or keep it open with the pyronudge prompt studio_requests running.`);
  });
});

describe('the AI box mode', () => {
  it('follows the connection until the user chooses', () => {
    expect(effectiveMode(null, none)).toBe('app');
    expect(effectiveMode(null, status({}))).toBe('mcp');
    expect(effectiveMode(null, status({ state: 'idle' }))).toBe('mcp');
    expect(effectiveMode('app', status({}))).toBe('app');
    expect(effectiveMode('mcp', none)).toBe('mcp');
  });
});

describe('studio requests in the store', () => {
  const r = (id: string, updatedAt: string, state: StudioRequest['state'] = 'queued'): StudioRequest => ({
    id, projectId: 'p', effectId: 'e', text: id, state, via: null, client: null, baseVersion: 1, steps: [], version: null,
    note: null, error: null, runId: null, feedback: null, createdAt: updatedAt, updatedAt,
  });
  it('replaces by id, keeps the newest word and puts new ones first', () => {
    const a = r('a', '2026-12-02T10:00:00Z');
    const list = mergeRequest([a], r('b', '2026-12-02T10:01:00Z'));
    expect(list.map((x) => x.id)).toEqual(['b', 'a']);
    const done = { ...a, state: 'done' as const, updatedAt: '2026-12-02T10:02:00Z' };
    expect(mergeRequest(list, done).find((x) => x.id === 'a')?.state).toBe('done');
    expect(mergeRequest(mergeRequest(list, done), a).find((x) => x.id === 'a')?.state, 'an older word is ignored').toBe('done');
  });
});

describe('pictures over MCP (spec 95b)', () => {
  const ev = (e: Partial<McpImageEvent>): McpImageEvent => ({
    id: 'i1', stage: 'brief', projectId: 'p', effectId: 'e1', client: 'Painter', source: 'mcp', kind: 'glow', subject: 'a blue spark',
    brief: 'Glow, 1024 x 1024, on flat black, greyscale', assetId: null, error: null, note: null, at: '2026-12-03T10:00:00.000Z', ...e,
  });

  it('says whether the AI can make images', () => {
    expect(imagesWords('yes')).toBe('Your AI can make images: yes');
    expect(imagesWords('unknown')).toBe('Your AI can make images: unknown');
  });

  it('words each step of a picture', () => {
    expect(imageStepText(ev({}))).toBe('Painter is making a glow texture: a blue spark');
    expect(imageStepText(ev({ stage: 'made', assetId: 'a' }))).toBe('New glow texture: a blue spark');
    expect(imageStepText(ev({ stage: 'failed', error: 'declined' }))).toContain('declined');
  });

  it('names where a picture came from', () => {
    expect(sourceWords('mcp', 'Painter')).toBe('made by Painter over MCP');
    expect(sourceWords('mcp')).toBe('made by your AI over MCP');
    expect(sourceWords('fal')).toBe('image key (fal, Gemini or OpenAI)');
    expect(sourceWords('fal', null, 'gemini-api/gemini-3-pro-image')).toBe('image key (Gemini)');
    expect(sourceBadge('fal', 'openai-api/gpt-image-2.6-flare')).toBe('OpenAI');
    expect(sourceBadge('fal', 'fal-ai/flux/dev')).toBe('fal');
    expect(sourceWords('local')).toBe('local drawing (free)');
  });

  it('shows painting on the pill while a picture is on its way, for three minutes at most', () => {
    const at = Date.parse('2026-12-03T10:00:00.000Z');
    expect(paintingPill(ev({}), at + 1000)).toBe('MCP: painting a glow…');
    expect(paintingPill(ev({ stage: 'made' }), at + 1000)).toBeNull();
    expect(paintingPill(ev({}), at + 4 * 60_000)).toBeNull();
  });

  it('keeps the newest word per picture, newest first', () => {
    const a = ev({});
    const b = ev({ stage: 'made', assetId: 'x', at: '2026-12-03T10:00:05.000Z' });
    const c = ev({ id: 'i2', at: '2026-12-03T10:00:03.000Z' });
    const list = [c, b, a].reduce<McpImageEvent[]>((l, e) => mergeImage(l, e), []);
    expect(list.map((e) => [e.id, e.stage])).toEqual([['i1', 'made'], ['i2', 'brief']]);
    const again = mergeImage(mergeImage([], a), b);
    expect(again).toHaveLength(1);
    expect(again[0]!.stage).toBe('made');
  });
});
