import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { NO_CHARACTER, type Effect, type Move } from '@fx/shared';
import { api, errorMessage } from '../api';
import { Modal } from '../components/Dialog';
import dialogCss from '../components/Dialog.module.css';
import ui from '../components/ui.module.css';

const words = (s: string) => s.replaceAll('_', ' ');

/** The move of `moves` that fits best where an effect made for `like` goes: the same name, else the same role. */
export function bestMove(moves: Move[], like: Pick<Move, 'name' | 'role'> | null): Move | null {
  return moves.find((m) => m.name === like?.name) ?? moves.find((m) => like?.role && m.role === like.role) ?? moves[0] ?? null;
}

/**
 * "Use on another character" (spec 50, section 3): pick a character of the project and one of its moves; the effect
 * is copied onto it as a new effect, cut to that move (impact at its contact, trail on its swing, sizes by its
 * reach). Anchors the character has no bone for are listed before the new effect opens.
 */
export function RetargetDialog({
  projectId,
  effect,
  from,
  onClose,
  onDone,
}: {
  projectId: string;
  effect: Pick<Effect, 'id' | 'name' | 'characterId' | 'moveId'>;
  /** the move the effect is made for now */
  from: Pick<Move, 'name' | 'role'> | null;
  onClose: () => void;
  onDone: (effectId: string) => void;
}) {
  const qc = useQueryClient();
  const characterField = useId();
  const moveField = useId();
  const characters = useQuery({ queryKey: ['characters', projectId], queryFn: () => api.characters(projectId) });
  const choices = (characters.data ?? []).filter((c) => c.source !== NO_CHARACTER);
  const [picked, setPicked] = useState<string | null>(null);
  const characterId = picked ?? choices.find((c) => c.id !== effect.characterId)?.id ?? choices[0]?.id ?? null;
  const character = useQuery({
    queryKey: ['character', characterId],
    queryFn: () => api.character(characterId!),
    enabled: characterId !== null,
  });
  const moves = (character.data?.moves ?? []).filter((m) => m.id !== effect.moveId && m.animation);
  const [pickedMove, setPickedMove] = useState<{ characterId: string; id: string } | null>(null);
  const moveId = pickedMove?.characterId === characterId ? pickedMove.id : (bestMove(moves, from)?.id ?? null);
  const [warnings, setWarnings] = useState<{ id: string; list: string[] } | null>(null);

  const run = useMutation({
    mutationFn: () => api.retargetEffect(effect.id, moveId!),
    onSuccess: ({ effect: made, warnings: w }) => {
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['characters', projectId] });
      void qc.invalidateQueries({ queryKey: ['character'] });
      if (w.length > 0) setWarnings({ id: made.id, list: w });
      else onDone(made.id);
    },
  });

  if (warnings) {
    return (
      <Modal
        title="Made, with stand-ins"
        onClose={onClose}
        onSubmit={() => onDone(warnings.id)}
        actions={
          <>
            <button type="button" className={ui.button} onClick={onClose}>
              Stay here
            </button>
            <button type="submit" className={ui.primary} autoFocus>
              Open the new effect
            </button>
          </>
        }
      >
        <ul className={dialogCss.body} data-testid="retarget-warnings">
          {warnings.list.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </Modal>
    );
  }

  return (
    <Modal
      title={`Use ${effect.name} on another character`}
      onClose={onClose}
      onSubmit={() => {
        if (moveId && !run.isPending) run.mutate();
      }}
      actions={
        <>
          <button type="button" className={ui.button} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.primary} disabled={!moveId || run.isPending}>
            Make the effect
          </button>
        </>
      }
    >
      <p className={dialogCss.body}>
        A new effect, cut to that move: impact at its contact, the trail on its swing, sizes by its reach. This one stays as it is.
      </p>
      <div className={dialogCss.field}>
        <label htmlFor={characterField} className={ui.label}>
          Character
        </label>
        <select id={characterField} className={ui.input} value={characterId ?? ''} onChange={(e) => setPicked(e.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className={dialogCss.field}>
        <label htmlFor={moveField} className={ui.label}>
          Move
        </label>
        <select
          id={moveField}
          className={ui.input}
          value={moveId ?? ''}
          disabled={moves.length === 0}
          onChange={(e) => characterId && setPickedMove({ characterId, id: e.target.value })}
        >
          {moves.length === 0 && <option value="">{character.isPending ? 'Loading moves' : 'No other moves'}</option>}
          {moves.map((m) => (
            <option key={m.id} value={m.id}>
              {words(m.name)}
              {m.events?.contact ? ` · contact ${m.events.contact.t.toFixed(2)} s` : ''}
            </option>
          ))}
        </select>
      </div>
      {(run.isError || character.isError) && (
        <div className={ui.error} role="alert">
          {errorMessage(run.error ?? character.error)}
        </div>
      )}
    </Modal>
  );
}
