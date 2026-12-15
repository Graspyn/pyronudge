import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link } from 'react-router';
import {
  eventTime,
  resolveStage,
  ROLES,
  stageCharactersOf,
  stageOptions,
  userMoves,
  type FxGraph,
  type SetStageInput,
  type StageCharacter,
} from '@fx/shared';
import { api } from '../api';
import ui from '../components/ui.module.css';
import css from './StagePanel.module.css';

// The Stage section of the studio's left panel (docs/fxgraph-0.2.md, section 3): the role, who stands in each slot
// and what they do. "Automatic" leaves a field out of the file, so the role decides it; the line on top says what the
// stage shows and why. The backdrop is picked with the Stage switch under the viewport, so it has no field here.

/** The project's characters as the stage sees them. */
export function useStageCharacters(projectId: string): Record<string, StageCharacter> {
  const chars = useQuery({ queryKey: ['assets', projectId, 'character'], queryFn: () => api.assets(projectId, 'character') });
  return useMemo(() => stageCharactersOf(chars.data ?? []), [chars.data]);
}

/** The character and move an effect is made for, with links to the character page (spec 50, section 4). */
export type EffectPlacement = { character: string; move: string | null; characterLink: string; moveLink: string };

export function useEffectPlacement(projectId: string, characterId: string | null, moveId: string | null): EffectPlacement | null {
  const c = useQuery({
    queryKey: ['character', characterId],
    queryFn: () => api.character(characterId!),
    enabled: !!characterId,
  });
  if (!characterId || !c.data) return null;
  const move = c.data.moves.find((m) => m.id === moveId) ?? null;
  const characterLink = `/p/${projectId}/c/${characterId}`;
  return {
    character: c.data.name,
    move: move && move.animation ? words(move.name) : null,
    characterLink,
    moveLink: move ? `${characterLink}?move=${move.id}` : characterLink,
  };
}

export type StageMarker = { slot: 'performer' | 'target'; event: string; time: number };

/** Effect times of the characters' animation events, for the timeline. Empty slots have none. */
export function stageMarkers(graph: FxGraph, users: Record<string, StageCharacter>): StageMarker[] {
  const r = resolveStage(graph, userMoves(users));
  const out: StageMarker[] = [];
  for (const slot of ['performer', 'target'] as const) {
    const s = r[slot];
    if (s.character === 'none') continue;
    for (const event of Object.keys(s.events)) out.push({ slot, event, time: eventTime(s, event) });
  }
  return out.sort((a, b) => a.time - b.time);
}

const ROLE_LABELS: Record<string, string> = {
  strike: 'Strike',
  cast: 'Cast',
  shot: 'Shot',
  hit: 'Hit',
  area: 'Area',
  buff: 'Buff',
};
const FROM: Record<string, string> = { role: 'set', tag: 'from the tag', 'projectile layer': 'from the projectile', fallback: 'default' };

export function StageSection({
  graph,
  users,
  readOnly,
  onChange,
  placement,
}: {
  graph: FxGraph;
  users: Record<string, StageCharacter>;
  readOnly: boolean;
  onChange: (input: SetStageInput) => void;
  /** the effect's character and move: shown read-only, changed on the character page */
  placement?: EffectPlacement | null;
}) {
  const options = useMemo(() => stageOptions(users), [users]);
  const now = resolveStage(graph, userMoves(users));
  const auto = graph.role === undefined;

  const slotRow = (slot: 'performer' | 'target', label: string) => {
    const set = graph.stage?.[slot];
    const shown = now[slot];
    const char = options.characters.find((c) => c.id === shown.character);
    return (
      <div className={css.slot} data-testid={`stage-${slot}`}>
        <span className={css.label}>{label}</span>
        <select
          className={ui.input}
          aria-label={`${label} character`}
          value={set?.character ?? ''}
          disabled={readOnly}
          onChange={(e) => onChange({ [slot]: { character: e.target.value || null, animation: null } })}
        >
          <option value="">Automatic ({nameOf(options, shown.character)})</option>
          {options.characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.id === 'none' ? 'Nobody' : c.name}
            </option>
          ))}
        </select>
        {shown.character !== 'none' && (
          <select
            className={ui.input}
            aria-label={`${label} move`}
            value={set?.animation ?? ''}
            disabled={readOnly}
            onChange={(e) => onChange({ [slot]: { animation: e.target.value || null } })}
          >
            <option value="">Automatic ({words(shown.animation)})</option>
            {(char?.moves ?? []).map((m) => (
              <option key={m.name} value={m.name}>
                {words(m.name)}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <div className={css.stage}>
      <p className={css.why} data-testid="stage-why">
        {now.why}
        {auto && <span className={css.dim}> · role {FROM[now.roleFrom] ?? now.roleFrom}</span>}
      </p>
      <div className={css.slot}>
        <span className={css.label}>Role</span>
        <select
          className={ui.input}
          aria-label="Role"
          value={graph.role ?? ''}
          disabled={readOnly}
          onChange={(e) => onChange({ role: (e.target.value || null) as SetStageInput['role'] })}
        >
          <option value="">Automatic ({ROLE_LABELS[now.role]?.toLowerCase()})</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      {placement ? (
        <>
          <div className={css.slot} data-testid="stage-placement">
            <span className={css.label}>Character</span>
            <span className={css.fixed}>{placement.character}</span>
            <Link to={placement.characterLink} className={css.change}>
              Change
            </Link>
          </div>
          <div className={css.slot}>
            <span className={css.label}>Move</span>
            <span className={css.fixed}>{placement.move ?? 'no move'}</span>
          </div>
          <p className={`${css.why} ${css.dim}`}>
            {(['performer', 'target'] as const)
              .map((k) => (now[k].character === 'none' ? null : `${k}: ${nameOf(options, now[k].character)}, ${words(now[k].animation)}`))
              .filter(Boolean)
              .join(' · ') || 'nobody on the stage'}
          </p>
        </>
      ) : (
        <>
          {slotRow('performer', 'Performer')}
          {slotRow('target', 'Target')}
        </>
      )}
      {now.warnings.length > 0 && (
        <ul className={css.warnings}>
          {now.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Fighter", "Nobody", or a user character's name. */
export function stageSummary(graph: FxGraph, users: Record<string, StageCharacter>): string {
  const now = resolveStage(graph, userMoves(users));
  return graph.role === undefined && graph.stage === undefined ? `${now.role}, automatic` : now.role;
}

const words = (s: string) => s.replaceAll('_', ' ');
const nameOf = (o: ReturnType<typeof stageOptions>, id: string) =>
  id === 'none' ? 'nobody' : (o.characters.find((c) => c.id === id)?.name ?? id).toLowerCase();
