// The effect's colour (its palette, docs/fxgraph-0.2.md): every layer takes its colours from the palette's ramp, at the
// part its ramp_lo/ramp_hi (or color_at) picks, so changing the palette here recolours the whole effect at once.

import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import css from './Studio.module.css';

const words = (s: string) => s.replace(/_/g, ' ');

export function EffectColour({ palette, readOnly, onChange }: { palette: string | undefined; readOnly: boolean; onChange: (name: string) => void }) {
  const list = useQuery({ queryKey: ['exemplars'], queryFn: api.exemplars, staleTime: 60_000 });
  const id = useId();
  const palettes = list.data?.palettes ?? [];
  const current = palettes.find((p) => p.name === palette);
  return (
    <div className={css.effectColour} data-testid="effect-colour">
      <label htmlFor={id}>Effect colour</label>
      <span className={css.effectColourSwatch} aria-hidden="true">
        {(current?.colors ?? []).map((c) => (
          <span key={c} style={{ background: c }} />
        ))}
      </span>
      <select id={id} value={palette ?? ''} disabled={readOnly || palettes.length === 0} onChange={(e) => onChange(e.target.value)}>
        {!current && <option value={palette ?? ''}>{palette ? words(palette) : 'default'}</option>}
        {palettes.map((p) => (
          <option key={p.name} value={p.name} title={p.description}>
            {words(p.name)}
          </option>
        ))}
      </select>
    </div>
  );
}
