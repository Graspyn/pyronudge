import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../src/api';
import { composeEffect } from '../src/studio/compose';

const knight = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../effects/samples/knight__melee_hit__team_blue.fx.json'), 'utf8'),
);

function fakeFetch(status: number, body: unknown, seen: { url?: string; body?: unknown } = {}): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    seen.url = url;
    seen.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

describe('compose client', () => {
  it('posts { text, target, save: false } and reads { graph, notes, plan }', async () => {
    const seen: { url?: string; body?: unknown } = {};
    const plan = { name: 'x', fit: 'partial', note: 'no rune circle in the catalogue', planner: 'rules' };
    const r = await composeEffect(
      'p1',
      { text: 'a blue slash', target: 'mobile' },
      { fetchImpl: fakeFetch(200, { graph: knight, notes: ['n1'], plan }, seen) },
    );
    expect(seen.url).toBe('/api/projects/p1/effects/compose');
    expect(seen.body).toEqual({ text: 'a blue slash', target: 'mobile', save: false });
    expect(r.mock).toBe(false);
    expect(r.graph.layers).toHaveLength(6);
    expect(r.notes).toEqual(['n1']);
    expect(r.plan?.fit).toBe('partial');
  });

  it('falls back to a labelled sample while the route is missing', async () => {
    const r = await composeEffect(
      'p1',
      { text: 'a heavy ground slam', target: 'mobile' },
      { fetchImpl: fakeFetch(404, { error: { code: 'not_found', message: 'No route POST /api/projects/p1/effects/compose' } }) },
    );
    expect(r.mock).toBe(true);
    expect(r.graph.name).toBe('warrior_king__heavy_slam__fire');
    expect(r.plan?.fit).toBe('poor');
  });

  it('passes API errors on with their details', async () => {
    const err = await composeEffect(
      'p1',
      { text: 'x', target: 'mobile' },
      { fetchImpl: fakeFetch(503, { error: { code: 'compose_unavailable', message: 'No model key', details: ['set it'] } }) },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).code).toBe('compose_unavailable');
    expect((err as ApiRequestError).details).toEqual(['set it']);
  });

  it('refuses a graph that does not pass the schema', async () => {
    const bad = structuredClone(knight);
    bad.layers[0].size_tooo = 1;
    const err = await composeEffect('p1', { text: 'x', target: 'mobile' }, { fetchImpl: fakeFetch(200, { graph: bad }) }).catch(
      (e: unknown) => e,
    );
    expect((err as ApiRequestError).details.join()).toContain('size_tooo');
  });
});
