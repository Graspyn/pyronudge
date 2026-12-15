// Undo and redo for graph edits. Edits that share a group key (one drag, typing in one field) become one step.

export const HISTORY_LIMIT = 200;

export type History<T> = {
  past: T[];
  present: T;
  future: T[];
  /** Group of the last edit; an edit with the same group replaces the present instead of adding a step. */
  group: string | null;
};

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], group: null });

/**
 * Records an edit. With a `group` equal to the last edit's group, the edit joins that step. Pass `null` for an edit
 * that is always its own step.
 */
export function record<T>(h: History<T>, next: T, group: string | null = null): History<T> {
  if (next === h.present) return h;
  if (group !== null && group === h.group) return { ...h, present: next, future: [] };
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, future: [], group };
}

/** Ends the current group, so the next edit starts a new step even with the same group key. */
export const closeGroup = <T>(h: History<T>): History<T> => (h.group === null ? h : { ...h, group: null });

export function undo<T>(h: History<T>): History<T> {
  const prev = h.past[h.past.length - 1];
  if (prev === undefined) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], group: null };
}

export function redo<T>(h: History<T>): History<T> {
  const next = h.future[0];
  if (next === undefined) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1), group: null };
}

/** Starts over from a new present (opening another version, after a load). */
export const reset = <T>(present: T): History<T> => createHistory(present);
