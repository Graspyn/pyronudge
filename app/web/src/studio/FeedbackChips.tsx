import { FEEDBACK_CHIPS, FEEDBACK_TEXT_MAX, type FeedbackChip } from '@fx/shared';
import type { DraftNote } from './feedback';
import css from './Studio.module.css';

/**
 * Feedback on one layer or the whole effect (spec 97a): chips to toggle and an optional sentence. Every change is an
 * edit of the document, so Ctrl+Z takes it back; typing in the field is one step.
 */
export function FeedbackChips({
  about,
  note,
  disabled,
  onToggle,
  onText,
  onTextDone,
  onClear,
  testId,
}: {
  /** What the note is about, for the labels: "layer 2 (sparks)" or "the whole effect". */
  about: string;
  note: DraftNote | null;
  disabled: boolean;
  onToggle: (chip: FeedbackChip) => void;
  onText: (text: string) => void;
  onTextDone: () => void;
  onClear: () => void;
  testId: string;
}) {
  return (
    <div className={css.feedback} data-testid={testId} aria-label={`Feedback on ${about}`} role="group">
      <div className={css.feedbackChips}>
        {FEEDBACK_CHIPS.map((c) => {
          const on = note?.chips.includes(c.id) ?? false;
          return (
            <button
              key={c.id}
              type="button"
              className={css.feedbackChip}
              data-chip={c.id}
              data-kind={c.ask ? 'fix' : 'praise'}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => onToggle(c.id)}
            >
              {c.label}
            </button>
          );
        })}
      </div>
      <div className={css.feedbackRow}>
        <input
          className={css.text}
          aria-label={`What else about ${about}`}
          placeholder="Anything else? (optional)"
          value={note?.text ?? ''}
          maxLength={FEEDBACK_TEXT_MAX}
          disabled={disabled}
          onChange={(e) => onText(e.target.value)}
          onBlur={onTextDone}
        />
        {note && (
          <button type="button" className={css.smallButton} onClick={onClear} disabled={disabled}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
