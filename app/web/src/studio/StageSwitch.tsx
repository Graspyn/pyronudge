// The stage switcher under the viewport (preview only, kept in this browser): grit, the realistic set, is the
// default for every effect; the other sets and the effect's own saved stage are one click away while it plays.

import { useId } from 'react';
import { PREVIEW_STAGES, type PreviewStageChoice } from '@fx/shared';
import css from './Studio.module.css';

const STORE = 'pyronudge.previewStage';
const LABELS: Record<PreviewStageChoice, string> = {
  grit: 'Stone (realistic)',
  calm: 'Calm',
  meadow: 'Meadow',
  dark: 'Dark',
  neutral: 'Neutral grey',
  saved: "Effect's own",
};

export function readPreviewStage(): PreviewStageChoice {
  try {
    const v = localStorage.getItem(STORE);
    return (PREVIEW_STAGES as readonly string[]).includes(v ?? '') ? (v as PreviewStageChoice) : 'grit';
  } catch {
    return 'grit';
  }
}

export function StageSwitch({ value, onChange }: { value: PreviewStageChoice; onChange: (v: PreviewStageChoice) => void }) {
  const id = useId();
  return (
    <span className={css.stageSwitch}>
      <label htmlFor={id}>Stage</label>
      <select
        id={id}
        value={value}
        data-testid="stage-switch"
        title="The stage the preview shows (not saved in the effect)"
        onChange={(e) => {
          const v = e.target.value as PreviewStageChoice;
          try {
            localStorage.setItem(STORE, v);
          } catch {
            // private mode: the pick lasts for this page only
          }
          onChange(v);
        }}
      >
        {PREVIEW_STAGES.map((s) => (
          <option key={s} value={s}>
            {LABELS[s]}
          </option>
        ))}
      </select>
    </span>
  );
}
