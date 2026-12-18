import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { studioTabs } from '../src/db/schema';
import { studioTools } from '../src/tools/studio';
import { call, effectsDir, makeApp, type TestApp } from './helpers';

const AI_TOKEN = 'ai-token-for-studio-tests';
let t: TestApp;
beforeAll(async () => {
  t = await makeApp({ aiTokens: [AI_TOKEN] });
});
afterAll(async () => {
  await t.close();
});

const knight = async () =>
  JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8')) as Record<string, unknown>;

async function newEffect(name: string) {
  const p = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: `Project of ${name}` } });
  const e = await call(t.app, { method: 'POST', url: `/api/projects/${p.json.id}/effects`, payload: { name, graph: await knight() } });
  expect(e.status).toBe(201);
  return { projectId: p.json.id as string, effectId: e.json.effect.id as string };
}

const report = (tab: string, body: Record<string, unknown>) =>
  call(t.app, { method: 'PUT', url: `/api/studio/tabs/${tab}`, payload: body, headers: { 'x-studio-tab': tab } });
const open = () => call(t.app, { method: 'GET', url: '/api/studio/open' });

describe('studio tabs and the open effect', () => {
  it('answers open: false while no tab has reported', async () => {
    const r = await open();
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ open: false, effect: null, selectedLayers: [] });
    expect(r.json.message).toMatch(/no effect open/);
  });

  it('keeps the latest state per tab and answers the tab changed last', async () => {
    const a = await newEffect('Frost slam');
    const b = await newEffect('Fire dash');
    const ra = await report('tab-aaaa-1', { ...a, version: 1, selectedLayers: [{ index: 2, type: 'sprite', name: 'Core' }], playhead: 0.25 });
    expect(ra.status).toBe(200);
    expect(ra.json.latest).toMatchObject({ number: 1, madeHere: false, madeInStudio: false });
    await new Promise((r) => setTimeout(r, 5));
    await report('tab-bbbb-1', { ...b, version: 1 });

    let o = (await open()).json;
    expect(o).toMatchObject({ open: true, effect: { id: b.effectId, name: 'Fire dash', latestVersion: 1 }, project: { id: b.projectId } });
    expect(o.otherTabs).toEqual([expect.objectContaining({ effectId: a.effectId, effectName: 'Frost slam', version: 1 })]);

    // the user selects another layer in tab a: it becomes the open one, with the new selection
    await new Promise((r) => setTimeout(r, 5));
    await report('tab-aaaa-1', { ...a, version: 1, selectedLayers: [{ index: 0, type: 'flash', name: '' }], playhead: 0.5, unsaved: true });
    o = (await open()).json;
    expect(o).toMatchObject({ open: true, effect: { id: a.effectId }, version: 1, unsaved: true, playhead: 0.5 });
    expect(o.selectedLayers).toEqual([{ index: 0, type: 'flash', name: '' }]);
    expect(o.message).toMatch(/unsaved changes/);
    expect(o.message).toMatch(/layer 0 \(flash\)/);

    // a heartbeat with the same state does not count as a change, nor does the playhead while playing
    await report('tab-bbbb-1', { ...b, version: 1 });
    await report('tab-bbbb-1', { ...b, version: 1, playing: false });
    expect((await open()).json.effect.id).toBe(a.effectId);
    await report('tab-aaaa-1', { ...a, version: 1, selectedLayers: [{ index: 0, type: 'flash', name: '' }], playhead: 0.1, playing: true, unsaved: true });
    const changedAt = (await open()).json.changedAt;
    await new Promise((r) => setTimeout(r, 5));
    await report('tab-aaaa-1', { ...a, version: 1, selectedLayers: [{ index: 0, type: 'flash', name: '' }], playhead: 0.4, playing: true, unsaved: true });
    expect((await open()).json.changedAt).toBe(changedAt);

    // closing the tab leaves the other one
    const closed = await call(t.app, { method: 'DELETE', url: '/api/studio/tabs/tab-aaaa-1' });
    expect(closed.json).toEqual({ closed: true });
    o = (await open()).json;
    expect(o.effect.id).toBe(b.effectId);
    expect(o.otherTabs).toEqual([]);
    await call(t.app, { method: 'DELETE', url: '/api/studio/tabs/tab-bbbb-1' });
  });

  it('a report sent before the goodbye but landing after it does not open the tab again', async () => {
    const e = await newEffect('Late report');
    const tab = 'tab-late-1';
    const send = (seq: number) =>
      call(t.app, { method: 'PUT', url: `/api/studio/tabs/${tab}`, payload: { ...e, version: 1 }, headers: { 'x-studio-tab': tab, 'x-studio-seq': String(seq) } });
    const ids = async () => {
      const o = (await open()).json;
      return o.open ? [o.effect.id, ...o.otherTabs.map((x: { effectId: string }) => x.effectId)] : [];
    };
    await send(100);
    expect(await ids()).toContain(e.effectId);
    await call(t.app, { method: 'DELETE', url: `/api/studio/tabs/${tab}`, headers: { 'x-studio-seq': '102' } });
    // the report numbered 101 left before the goodbye (102): it still gets an answer, but the tab stays closed
    const late = await send(101);
    expect(late.status).toBe(200);
    expect(late.json.latest).toMatchObject({ number: 1 });
    expect(await ids()).not.toContain(e.effectId);
    // the same tab opening the studio again later counts
    await send(103);
    expect(await ids()).toContain(e.effectId);
    await call(t.app, { method: 'DELETE', url: `/api/studio/tabs/${tab}` });
  });

  it('says which tab saved the newest version: this one, another one, or the AI', async () => {
    const e = await newEffect('Spin strike');
    const tab = 'tab-cccc-1';
    const save = async (headers: Record<string, string>) =>
      call(t.app, { method: 'POST', url: `/api/effects/${e.effectId}/versions`, payload: { graph: await knight(), note: 'x' }, headers });

    expect((await save({ 'x-studio-tab': tab })).status).toBe(201);
    expect((await report(tab, { ...e, version: 2 })).json.latest).toMatchObject({ number: 2, madeHere: true, madeInStudio: true });

    await save({ 'x-studio-tab': 'tab-other-9' });
    expect((await report(tab, { ...e, version: 2 })).json.latest).toMatchObject({ number: 3, madeHere: false, madeInStudio: true });

    // the AI (an AI token, or the MCP server calling the tools without a tab): not made in the studio
    await save({ 'x-studio-tab': tab, authorization: `Bearer ${AI_TOKEN}` });
    expect((await report(tab, { ...e, version: 2 })).json.latest).toMatchObject({ number: 4, madeHere: false, madeInStudio: false });
    await call(t.app, { method: 'DELETE', url: `/api/studio/tabs/${tab}` });
  });

  it('refuses effects of other users and bad input', async () => {
    const e = await newEffect('Heal aura');
    const bad = await report('tab-dddd-1', { ...e, effectId: '00000000-0000-7000-8000-000000000000', version: 1 });
    expect(bad.status).toBe(404);
    expect((await report('x', { ...e, version: 1 })).status).toBe(400);
    expect((await report('tab-dddd-1', { ...e, version: 1, extra: true })).status).toBe(400);

    const other = await t.otherUser();
    const tools = studioTools({ db: t.database.db } as never);
    await expect(tools.reportStudioTab(other, { tabId: 'tab-eeee-1', ...e, version: 1 })).rejects.toMatchObject({ status: 404 });
    expect((await tools.getOpenEffect(other)).open).toBe(false);
  });

  it('a tab that stopped reporting is not open, but is named as the last one seen; old rows go', async () => {
    const e = await newEffect('Poison cloud');
    let clock = new Date('2030-01-01T10:00:00Z');
    const tools = studioTools({ db: t.database.db } as never, () => clock);
    await tools.reportStudioTab(t.user, { tabId: 'tab-ffff-1', ...e, version: 1 });
    expect((await tools.getOpenEffect(t.user)).open).toBe(true);

    clock = new Date('2030-01-01T10:05:00Z');
    const o = await tools.getOpenEffect(t.user, { appUrl: 'http://app.test/' });
    expect(o).toMatchObject({ open: false, effect: { id: e.effectId }, link: `http://app.test/p/${e.projectId}/e/${e.effectId}` });
    expect(o.message).toMatch(/No studio tab is open now/);

    // a day later the row is removed on the next write
    clock = new Date('2030-01-02T11:00:00Z');
    await tools.reportStudioTab(t.user, { tabId: 'tab-gggg-1', ...e, version: 1 });
    const rows = await t.database.db.select().from(studioTabs);
    expect(rows.map((r) => r.tabId)).not.toContain('tab-ffff-1');
  });
});
