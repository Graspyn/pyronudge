import { describe, expect, it } from 'vitest';
import { feedbackRequestText, type FxLayer } from '@fx/shared';
import { clearNote, EFFECT_NOTE, NO_DRAFTS, notesOf, sendKind, setNoteText, toggleChip, type Drafts } from '../src/studio/feedback';
import { closeGroup, createHistory, record, redo, undo } from '../src/studio/history';

// Feedback drafts in the studio (spec 97a): chips per layer or for the effect, undone like any other edit.

const layers = [{ type: 'sprite', texture: 'flash_a' }, { type: 'sparks' }, { type: 'smoke' }] as unknown as FxLayer[];
const ids = ['l1', 'l2', 'l3'];
const name = (l: FxLayer) => (l.type === 'sprite' ? 'sprite · flash_a' : l.type);

describe('feedback drafts', () => {
  it('toggles chips; "great" and the chips that ask for a fix exclude each other', () => {
    let d: Drafts = NO_DRAFTS;
    d = toggleChip(d, 'l2', 'too_small');
    d = toggleChip(d, 'l2', 'too_slow');
    expect(d.l2!.chips).toEqual(['too_small', 'too_slow']);
    d = toggleChip(d, 'l2', 'great');
    expect(d.l2!.chips).toEqual(['great']);
    d = toggleChip(d, 'l2', 'too_big');
    expect(d.l2!.chips).toEqual(['too_big']);
    // the last chip off and no sentence: the note is gone
    d = toggleChip(d, 'l2', 'too_big');
    expect(d).toEqual({});
  });

  it('keeps a sentence without chips, and clears a note', () => {
    let d = setNoteText(NO_DRAFTS, EFFECT_NOTE, 'the timing feels off');
    expect(d[EFFECT_NOTE]).toEqual({ chips: [], text: 'the timing feels off' });
    d = clearNote(d, EFFECT_NOTE);
    expect(d).toEqual({});
    expect(setNoteText(NO_DRAFTS, 'l1', 'x'.repeat(900)).l1!.text).toHaveLength(500);
  });

  it('turns the drafts into notes: the effect first, layers in file order, deleted layers left out', () => {
    let d: Drafts = NO_DRAFTS;
    d = toggleChip(d, 'l3', 'too_busy');
    d = toggleChip(d, 'l1', 'wrong_colour');
    d = toggleChip(d, EFFECT_NOTE, 'looks_cheap');
    d = toggleChip(d, 'gone', 'too_big');
    const notes = notesOf(d, ids, layers, name);
    expect(notes.map((n) => (n.target.scope === 'layer' ? n.target.index : 'effect'))).toEqual(['effect', 0, 2]);
    expect(notes[1]).toEqual({ target: { scope: 'layer', index: 0, type: 'sprite', name: 'sprite · flash_a' }, chips: ['wrong_colour'], text: '' });
    expect(sendKind(notes)).toBe('request');
    expect(feedbackRequestText(notes)).toContain('Feedback on layer 1 (sprite · flash_a): wrong colour.');
    expect(sendKind(notesOf(toggleChip(NO_DRAFTS, 'l2', 'great'), ids, layers, name))).toBe('praise');
    expect(sendKind([])).toBe('none');
  });

  it('undoes and redoes with the document, a typed sentence as one step', () => {
    type Doc = { graph: object; notes?: Drafts };
    const graph = {};
    let h = createHistory<Doc>({ graph });
    const edit = (fn: (d: Drafts) => Drafts, group: string | null = null) => {
      h = record(h, { ...h.present, notes: fn(h.present.notes ?? NO_DRAFTS) }, group);
    };
    edit((d) => toggleChip(d, 'l2', 'too_small'));
    for (const t of ['m', 'mo', 'mor', 'more']) edit((d) => setNoteText(d, 'l2', t), 'feedback:l2:text');
    h = closeGroup(h);
    expect(h.present.notes!.l2).toEqual({ chips: ['too_small'], text: 'more' });
    // the graph is the same object throughout: the drafts never make the effect unsaved
    expect(h.present.graph).toBe(graph);
    h = undo(h);
    expect(h.present.notes!.l2).toEqual({ chips: ['too_small'], text: '' });
    h = undo(h);
    expect(h.present.notes ?? {}).toEqual({});
    h = redo(h);
    expect(h.present.notes!.l2!.chips).toEqual(['too_small']);
  });
});
