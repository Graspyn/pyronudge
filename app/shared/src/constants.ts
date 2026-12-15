// Plain constants with no schema behind them, importable without zod (spec 94d: the first screen's code stays small).

/** The header every request of a studio tab carries with the tab's id (studio/presence.ts). */
export const STUDIO_TAB_HEADER = 'x-studio-tab';

/** Every write to Settings > Keys carries this header (spec 95a): a plain form or link from another site cannot send it. */
export const KEYS_WRITE_HEADER = 'x-fx-keys';
