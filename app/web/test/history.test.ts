import { describe, expect, it } from 'vitest';
import { closeGroup, createHistory, HISTORY_LIMIT, record, redo, undo } from '../src/studio/history';

describe('undo history', () => {
  it('undoes and redoes single edits', () => {
    let h = createHistory(0);
    h = record(h, 1);
    h = record(h, 2);
    h = undo(h);
    expect(h.present).toBe(1);
    h = redo(h);
    expect(h.present).toBe(2);
  });

  it('joins edits of one group (a drag, typing in a field) into one step', () => {
    let h = createHistory('a');
    h = record(h, 'ab', 'type:1');
    h = record(h, 'abc', 'type:1');
    h = record(h, 'abcd', 'type:1');
    expect(h.past).toEqual(['a']);
    h = undo(h);
    expect(h.present).toBe('a');
  });

  it('starts a new step after the group is closed or a different group comes', () => {
    let h = createHistory(0);
    h = record(h, 1, 'drag:1');
    h = record(h, 2, 'drag:1');
    h = closeGroup(h);
    h = record(h, 3, 'drag:1');
    h = record(h, 4, 'drag:2');
    expect(h.past).toEqual([0, 2, 3]);
  });

  it('clears redo on a new edit', () => {
    let h = record(record(createHistory(0), 1), 2);
    h = undo(h);
    h = record(h, 5);
    expect(h.future).toEqual([]);
    expect(redo(h).present).toBe(5);
  });

  it(`keeps at least 100 steps (limit ${HISTORY_LIMIT})`, () => {
    let h = createHistory(0);
    for (let i = 1; i <= 300; i++) h = record(h, i);
    expect(h.past.length).toBe(HISTORY_LIMIT);
    for (let i = 0; i < 100; i++) h = undo(h);
    expect(h.present).toBe(200);
  });
});
