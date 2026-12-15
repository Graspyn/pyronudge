import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MAPPED_ANCHORS, REQUIRED_ANCHORS, type Asset, type CharacterInfo } from '@fx/shared';
import { api, errorMessage } from '../api';
import { CharacterFileHelp } from '../characters/CharacterFileHelp';
import { sharedPlayer } from '../studio/player';
import ui from './ui.module.css';
import css from './CharacterPanel.module.css';

// The details and the mapping screen of a character asset (docs/fxgraph-0.2.md, section 7): which bone each anchor
// sits on, which animations loop and when their events happen. The upload already guessed the mapping; here the user
// confirms or corrects it.

const ANCHOR_LABELS: Record<string, string> = {
  hips: 'Hips',
  chest: 'Chest',
  head: 'Head',
  hand_l: 'Left hand',
  hand_r: 'Right hand',
  foot_l: 'Left foot',
  foot_r: 'Right foot',
  weapon_grip: 'Weapon grip',
  weapon_tip: 'Weapon tip',
};
const MAPPED_BY: Record<string, string> = {
  vrm: 'from the file (VRM humanoid)',
  rigify: 'from Rigify bone names',
  names: 'guessed from bone names',
  user: 'set by you',
  bounds: 'no skeleton: estimated from the bounds',
};

export function CharacterPanel({ asset, readOnly }: { asset: Asset; readOnly: boolean }) {
  const info = asset.meta?.character as CharacterInfo | undefined;
  const qc = useQueryClient();
  // the Library mounts one panel per asset (key), so the edits start from what is stored
  const [mapping, setMapping] = useState<Record<string, string>>(() => ({ ...(info?.mapping ?? {}) }) as Record<string, string>);
  const [loops, setLoops] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((info?.animations ?? []).map((a) => [a.name, a.loop])),
  );

  const save = useMutation({
    mutationFn: () => {
      const clean = Object.fromEntries(Object.entries(mapping).filter(([, b]) => b));
      return api.setCharacter(asset.id, { ...(info && info.bones.length > 0 ? { mapping: clean } : {}), loop: loops });
    },
    onSuccess: () => {
      sharedPlayer().forgetCharacter(asset.id);
      void qc.invalidateQueries({ queryKey: ['assets', asset.projectId] });
    },
  });

  if (!info) return <p className={css.note}>This character was uploaded before characters were read; upload it again.</p>;
  const changed =
    JSON.stringify(Object.entries(mapping).filter(([, b]) => b).sort()) !==
      JSON.stringify(Object.entries(info.mapping).sort()) ||
    info.animations.some((a) => loops[a.name] !== undefined && loops[a.name] !== a.loop);
  const missing = REQUIRED_ANCHORS.filter((a) => !mapping[a]);

  return (
    <div className={css.panel} data-testid="character-panel">
      <dl className={css.facts}>
        <dt>Triangles</dt>
        <dd className={css.mono}>{info.triangles.toLocaleString('en')}</dd>
        <dt>Bones</dt>
        <dd className={css.mono}>{info.bones.length}</dd>
        <dt>Height</dt>
        <dd className={css.mono}>{info.height} m</dd>
        <dt>Materials</dt>
        <dd className={css.mono}>{info.materials}</dd>
      </dl>
      {info.warnings.length > 0 && (
        <ul className={css.warnings} data-testid="character-warnings">
          {info.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <h3 className={ui.capsLabel}>Anchors</h3>
      {info.bones.length === 0 ? (
        <p className={css.note}>{MAPPED_BY.bounds}</p>
      ) : (
        <>
          <p className={css.note} data-testid="mapped-by">
            Mapping {MAPPED_BY[info.mappedBy ?? ''] ?? 'not set'}.
            {missing.length > 0 && ` Choose a bone for ${missing.map((a) => ANCHOR_LABELS[a]!.toLowerCase()).join(', ')}.`}
          </p>
          {missing.length > 0 && <CharacterFileHelp />}
          <table className={css.mapping}>
            <tbody>
              {MAPPED_ANCHORS.map((a) => (
                <tr key={a}>
                  <th scope="row">
                    {ANCHOR_LABELS[a]}
                    {(REQUIRED_ANCHORS as readonly string[]).includes(a) ? '' : ' (optional)'}
                  </th>
                  <td>
                    <select
                      className={ui.input}
                      aria-label={`Bone for ${ANCHOR_LABELS[a]}`}
                      value={mapping[a] ?? ''}
                      disabled={readOnly}
                      data-anchor={a}
                      onChange={(e) => setMapping((m) => ({ ...m, [a]: e.target.value }))}
                    >
                      <option value="">{(REQUIRED_ANCHORS as readonly string[]).includes(a) ? 'Choose a bone' : 'Estimated'}</option>
                      {info.bones.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3 className={ui.capsLabel}>Animations</h3>
      {info.animations.length === 0 ? (
        <p className={css.note}>No animations: the character stands still in its rest pose.</p>
      ) : (
        <ul className={css.anims}>
          {info.animations.map((a) => (
            <li key={a.name}>
              <span className={css.mono}>{a.name}</span> <span className={css.dim}>{a.length.toFixed(2)} s</span>
              <label className={css.loop}>
                <input
                  type="checkbox"
                  checked={loops[a.name] ?? a.loop}
                  disabled={readOnly}
                  onChange={(e) => setLoops((l) => ({ ...l, [a.name]: e.target.checked }))}
                />
                Loops
              </label>
              {Object.keys(a.events).length > 0 && (
                <span className={css.events}>
                  {Object.entries(a.events)
                    .sort((x, y) => x[1] - y[1])
                    .map(([e, t]) => `${e} ${t.toFixed(2)} s`)
                    .join(' · ')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {!readOnly && (
        <div className={css.actions}>
          <button
            type="button"
            className={ui.primary}
            disabled={!changed || (info.bones.length > 0 && missing.length > 0) || save.isPending}
            onClick={() => save.mutate()}
          >
            Save mapping
          </button>
          {save.isError && <span className={ui.error}>{errorMessage(save.error)}</span>}
        </div>
      )}
    </div>
  );
}
