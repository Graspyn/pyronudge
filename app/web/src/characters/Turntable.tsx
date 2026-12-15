import { useState } from 'react';
import { HUMANOID, NO_CHARACTER, type Character } from '@fx/shared';
import { api } from '../api';
import humanoidTurntable from '../assets/humanoid-turntable.png';
import css from './Characters.module.css';

/**
 * A character's turntable picture: 8 views side by side (engine/tools/turntable.gd), the first one shown, turning
 * while the pointer is over the card. "None" and a character without a picture show a plain outline.
 */
export function Turntable({ character, size = 'card' }: { character: Pick<Character, 'id' | 'source' | 'turntable'>; size?: 'card' | 'small' }) {
  const [failed, setFailed] = useState(false);
  const src =
    character.source === HUMANOID ? humanoidTurntable : character.turntable && !failed ? api.characterTurntableUrl(character.id) : null;
  const cls = `${css.turntable} ${size === 'small' ? css.turntableSmall : ''}`;
  if (!src) {
    return (
      <div className={cls} aria-hidden="true">
        <svg viewBox="0 0 40 50" className={character.source === NO_CHARACTER ? css.noneFigure : css.plainFigure}>
          <circle cx="20" cy="9" r="5" />
          <path d="M20 15 v16 M11 21 h18 M20 31 l-6 14 M20 31 l6 14" />
        </svg>
      </div>
    );
  }
  return (
    <div className={cls} aria-hidden="true">
      <div className={css.frames} style={{ backgroundImage: `url(${src})` }} />
      {/* only to learn whether the picture loads */}
      <img src={src} alt="" hidden onError={() => setFailed(true)} />
    </div>
  );
}
