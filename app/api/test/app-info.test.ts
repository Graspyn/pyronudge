import { afterEach, describe, expect, it } from 'vitest';
import { compareVersions, SAMPLE_EFFECTS } from '../src/app-info';
import { call, makeApp, type TestApp } from './helpers';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('first run', () => {
  it('is not done for a new user, and finishing the welcome is remembered', async () => {
    t = await makeApp();
    const first = await call(t.app, { method: 'GET', url: '/api/me/onboarding' });
    expect(first.json).toEqual({ welcomedAt: null, tourDoneAt: null, aiMode: null, sampleProjectId: null, done: false });
    const set = await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { welcomed: true, aiMode: 'mcp' } });
    expect(set.status).toBe(200);
    expect(set.json.done).toBe(true);
    expect(set.json.aiMode).toBe('mcp');
    const again = await call(t.app, { method: 'GET', url: '/api/me/onboarding' });
    expect(again.json.welcomedAt).toBe(set.json.welcomedAt);
    // the tour is a step of its own
    const tour = await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { tourDone: true } });
    expect(tour.json.tourDoneAt).not.toBeNull();
    expect(tour.json.aiMode).toBe('mcp');
    // and a reset starts over
    const reset = await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { reset: true } });
    expect(reset.json.done).toBe(false);
    expect(reset.json.tourDoneAt).toBeNull();
  });

  it('refuses unknown fields and modes with a 400 that says why', async () => {
    t = await makeApp();
    const bad = await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { aiMode: 'telepathy' } });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('bad_request');
  });

  it('ONBOARDING=done counts every user as welcomed', async () => {
    t = await makeApp({ appInfo: { skipOnboarding: true } });
    expect((await call(t.app, { method: 'GET', url: '/api/me/onboarding' })).json.done).toBe(true);
    // a reset brings the first run back for this user, until the welcome is finished
    await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { reset: true } });
    expect((await call(t.app, { method: 'GET', url: '/api/me/onboarding' })).json.done).toBe(false);
    await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { aiMode: 'mcp' } });
    expect((await call(t.app, { method: 'GET', url: '/api/me/onboarding' })).json).toMatchObject({ done: false, aiMode: 'mcp' });
    expect((await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { welcomed: true } })).json.done).toBe(true);
    expect(JSON.stringify((await call(t.app, { method: 'GET', url: '/api/me/onboarding' })).json)).not.toContain('firstRun');
  });

  it('makes the sample project with three effects once', async () => {
    t = await makeApp();
    const made = await call(t.app, { method: 'POST', url: '/api/onboarding/sample-project' });
    expect(made.status).toBe(201);
    expect(made.json.project.name).toBe('Sample project');
    expect(made.json.effects.map((e: { name: string }) => e.name).sort()).toEqual(SAMPLE_EFFECTS.map((s) => s.name).sort());
    const again = await call(t.app, { method: 'POST', url: '/api/onboarding/sample-project' });
    expect(again.status).toBe(200);
    expect(again.json.project.id).toBe(made.json.project.id);
    expect((await call(t.app, { method: 'GET', url: '/api/me/onboarding' })).json.sampleProjectId).toBe(made.json.project.id);
    // showing the welcome again offers the same sample project, not a second copy
    await call(t.app, { method: 'PATCH', url: '/api/me/onboarding', payload: { reset: true } });
    expect((await call(t.app, { method: 'POST', url: '/api/onboarding/sample-project' })).json.project.id).toBe(made.json.project.id);
    // archived: the next ask makes a new one
    await call(t.app, { method: 'PATCH', url: `/api/projects/${made.json.project.id}`, payload: { archived: true } });
    const fresh = await call(t.app, { method: 'POST', url: '/api/onboarding/sample-project' });
    expect(fresh.status).toBe(201);
    expect(fresh.json.project.id).not.toBe(made.json.project.id);
  });

  it('tests the key without saying it', async () => {
    t = await makeApp({ appInfo: { testKey: async () => ({ ok: false, detail: 'The key was refused.' }) } });
    const r = await call(t.app, { method: 'POST', url: '/api/onboarding/test-key' });
    expect(r.json).toEqual({ ok: false, detail: 'The key was refused.' });
  });
});

describe('version check', () => {
  it('compares versions, pre-releases before releases', () => {
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0);
    expect(compareVersions('v1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  it('names a newer release, asks the server at most twice a day, and stays quiet offline', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ tag_name: 'v99.0.0' }), { status: 200 });
    }) as typeof fetch;
    t = await makeApp({ appInfo: { updateUrl: 'https://example.test/latest', fetchFn, releasesPage: 'https://example.test/releases' } });
    const v = await call(t.app, { method: 'GET', url: '/api/app/version' });
    expect(v.json).toMatchObject({ latest: '99.0.0', updateAvailable: true, releaseUrl: 'https://example.test/releases/tag/v99.0.0', checks: true });
    expect(v.json.version).toMatch(/^\d+\.\d+\.\d+/);
    await call(t.app, { method: 'GET', url: '/api/app/version' });
    expect(calls).toBe(1);
  });

  it('offline or without releases: no update note', async () => {
    const fetchFn = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    t = await makeApp({ appInfo: { updateUrl: 'https://example.test/latest', fetchFn } });
    const v = await call(t.app, { method: 'GET', url: '/api/app/version' });
    expect(v.json).toMatchObject({ latest: null, updateAvailable: false, checks: true });
    await t.close();
    t = await makeApp();
    expect((await call(t.app, { method: 'GET', url: '/api/app/version' })).json.checks).toBe(false);
  });
});

describe('errors and undo', () => {
  it('an unexpected error tells the user what to do and gives a reference that is in the log', async () => {
    t = await makeApp();
    t.app.get('/api/test-explode', async () => {
      throw new Error('kaboom in the depths');
    });
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => logged.push(a);
    try {
      const r = await call(t.app, { method: 'GET', url: '/api/test-explode' });
      expect(r.status).toBe(500);
      expect(r.json.error.code).toBe('internal');
      expect(r.json.error.ref).toMatch(/^[0-9a-f]{8}$/);
      expect(r.json.error.message).toMatch(/Your saved work is safe\. Try again/);
      expect(r.json.error.message).not.toMatch(/kaboom/);
      expect(String(logged[0]?.[0])).toContain(r.json.error.ref);
      expect(String(logged[0]?.[1])).toMatch(/kaboom/);
    } finally {
      console.error = orig;
    }
  });

  it('a deleted effect can be restored', async () => {
    t = await makeApp();
    const p = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'P' } });
    const e = await call(t.app, { method: 'POST', url: `/api/projects/${p.json.id}/effects`, payload: { name: 'E' } });
    const id = e.json.effect.id;
    await call(t.app, { method: 'DELETE', url: `/api/effects/${id}` });
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).status).toBe(404);
    const back = await call(t.app, { method: 'POST', url: `/api/effects/${id}/restore` });
    expect(back.status).toBe(200);
    expect(back.json.name).toBe('E');
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).status).toBe(200);
  });
});
