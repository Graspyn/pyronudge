// The look check (spec 96b): fixed questions answered by eye before a save, a "no" sends it back, answers kept.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { judgeAnswers, LOOK_NO_CAP, LOOK_REMIND_CAP, lookCheckReply, lookRemindText, LookChecks, lookQuestions, readLookChecks, recordLookCheck, type LookAnswer } from '../src/agent/look-check';

const graph = (name: string, style_pack: string, layers: Record<string, unknown>[] = []): FxGraph =>
  ({ format: 'fxgraph', version: '0.2', name, style_pack, length: 2, impact: 0.5, layers }) as unknown as FxGraph;

describe('the look check (spec 96b)', () => {
  it('asks about the material, the size and, for a named prop, its action, from the look\'s main camera', () => {
    const siphon = lookQuestions(graph('Blood siphon', 'realistic', [{ type: 'sweep', width: 0.09 }]));
    expect(siphon.map((q) => q.id)).toEqual(['material', 'size']);
    expect(siphon[0]!.question).toMatch(/wet liquid/);
    expect(siphon[0]!.question).toMatch(/iso camera/);
    const chest = lookQuestions(graph('Treasure chest', 'stylized-mobile', [{ type: 'mesh', glb: 'asset:lid' }]));
    expect(chest.map((q) => q.id)).toEqual(['material', 'size', 'action']);
    expect(chest[2]!.question).toMatch(/lid swings open/);
    expect(chest[2]!.question).toMatch(/game camera/);
  });

  it('needs every question answered and sends a no back until the round cap', () => {
    const qs = lookQuestions(graph('Blood siphon', 'realistic'));
    const yes: LookAnswer[] = [
      { id: 'material', yes: true, why: 'a dark wet stream with streaks' },
      { id: 'size', yes: true, why: 'as big as the north stars' },
    ];
    expect(judgeAnswers(qs, yes.slice(0, 1))).toMatchObject({ ok: false, missing: ['size'] });
    expect(lookCheckReply(judgeAnswers(qs, yes), { noSoFar: 0, update: 'u', finish: 'f' }).passed).toBe(true);
    const no = [{ ...yes[0]!, yes: false, why: 'it reads as a pink ribbon' }, yes[1]!];
    const first = lookCheckReply(judgeAnswers(qs, no), { noSoFar: 1, update: 'update_layers', finish: 'finish' });
    expect(first.passed).toBe(false);
    expect(first.text).toMatch(/pink ribbon/);
    expect(lookCheckReply(judgeAnswers(qs, no), { noSoFar: LOOK_NO_CAP, update: 'u', finish: 'f' }).passed).toBe(true);
  });

  it('shows a graph once, holds it after a no and lets it through after a yes', () => {
    const looks = new LookChecks();
    const g = graph('Blood siphon', 'realistic', [{ type: 'sweep' }]);
    expect(looks.step(g, 'u1')).toBe('ask');
    // shown and not answered: finish asks for the answer in words (spec 96c), and saves only after LOOK_REMIND_CAP
    for (let i = 0; i < LOOK_REMIND_CAP; i++) expect(looks.step(g, 'u1')).toBe('remind');
    expect(looks.step(g, 'u1')).toBe('pass');
    expect(lookRemindText({ tool: 'look_check', finish: 'call finish_effect' })).toMatch(/not answered/);
    const h = graph('Blood siphon', 'realistic', [{ type: 'sweep', width: 0.1 }]);
    expect(looks.step(h, 'u1')).toBe('ask');
    const qs = lookQuestions(h);
    looks.answer(h, 'e1', qs, [{ id: 'material', yes: false, why: 'reads as a ribbon' }], false, 'u1');
    expect(looks.countNo('e1', 'u1')).toBe(1);
    expect(looks.step(h, 'u1')).toBe('fix');
    looks.answer(h, 'e1', qs, [{ id: 'material', yes: true, why: 'reads wet now' }], true, 'u1');
    expect(looks.step(h, 'u1')).toBe('pass');
    expect(looks.isPassed(h, 'u2')).toBe(false);
    // a recolour after a no is a new graph for the eye (spec 96c), so it is shown again
    const k = graph('Blood siphon', 'realistic', [{ type: 'sweep', width: 0.1, ramp_hi: 0.5 }]);
    expect(looks.step(k, 'u1')).toBe('ask');
  });

  it('keeps the answers with the effect, one line each', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'look-'));
    try {
      const rec = {
        effectId: 'e/1',
        version: null,
        graph: 'k',
        look: 'semi_real' as const,
        questions: [],
        answers: [],
        passed: true,
        bar: { score: 8.1, verdict: 'near the bar' },
        client: 'mcp' as const,
        at: '2026-12-04T00:00:00Z',
      };
      await recordLookCheck(dir, rec);
      await recordLookCheck(dir, { ...rec, version: 3 });
      const read = await readLookChecks(dir, 'e/1');
      expect(read.map((r) => r.version)).toEqual([null, 3]);
      expect(await readLookChecks(dir, 'other')).toEqual([]);
      await recordLookCheck(null, rec); // no folder: nothing kept, no error
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
