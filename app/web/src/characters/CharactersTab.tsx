import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { REQUIRED_ANCHORS, type Asset } from '@fx/shared';
import { api, errorMessage, uploadAsset } from '../api';
import ui from '../components/ui.module.css';
import { FileDrop } from '../components/FileDrop';
import { ErrorState, LoadingState } from '../components/States';
import { PlusIcon } from '../icons';
import pageCss from '../pages/Page.module.css';
import css from './Characters.module.css';
import { CharacterFileHelp } from './CharacterFileHelp';
import { Turntable } from './Turntable';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The project's characters (docs/archive/specs/50-character-first.md, section 4): the humanoid and "none" first, then uploaded
 * ones, each with its turntable picture and its numbers of moves and effects. "Add character" uploads a .glb through
 * the Library's upload (same limits; the bone mapping is finished in the Library when it could not be guessed).
 */
export function CharactersTab({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ name: string; progress: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unmapped, setUnmapped] = useState<Asset | null>(null);
  const characters = useQuery({ queryKey: ['characters', projectId], queryFn: () => api.characters(projectId) });

  /** Uploads one file; the error to show, or null. */
  const add = async (file: File): Promise<string | null> => {
    setUpload({ name: file.name, progress: 0 });
    try {
      const asset = await uploadAsset(projectId, file, (progress) => setUpload({ name: file.name, progress }));
      void qc.invalidateQueries({ queryKey: ['characters', projectId] });
      void qc.invalidateQueries({ queryKey: ['assets', projectId] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      if (asset.kind !== 'character') return `${file.name} is not a character. Characters are .glb files; other files go to the Library.`;
      const mapping = asset.meta?.character?.mapping ?? {};
      if (REQUIRED_ANCHORS.some((a) => !mapping[a])) setUnmapped(asset);
      return null;
    } catch (err) {
      return errorMessage(err);
    } finally {
      setUpload(null);
    }
  };

  // dropped or picked files: .glb and .fbx files are added one after the other; anything else is named and not uploaded
  const addFiles = async (files: File[]) => {
    setError(null);
    setUnmapped(null);
    const glbs = files.filter((f) => /\.(glb|fbx)$/i.test(f.name));
    const others = files.filter((f) => !glbs.includes(f));
    const errors: string[] = [];
    if (others.length > 0) {
      errors.push(
        `${others.map((f) => f.name).join(', ')} ${others.length === 1 ? 'is not a .glb or .fbx file' : 'are not .glb or .fbx files'}. ` +
          'Characters are glTF binary (.glb) or FBX (.fbx) files; pictures and videos go to the Library.',
      );
    }
    for (const f of glbs) {
      const err = await add(f);
      if (err) errors.push(err);
    }
    setError(errors.length > 0 ? errors.join(' ') : null);
  };

  const list = characters.data ?? [];
  return (
    <FileDrop
      onFiles={(files) => void addFiles(files)}
      disabled={readOnly || upload !== null}
      label="Drop .glb files to add them as characters"
      testId="characters-drop"
    >
      <div className={ui.toolbar}>
        <span className={ui.capsLabel}>Characters</span>
        <div className={ui.spacer} />
        {!readOnly && <span className={ui.label}>Drop a .glb or .fbx here or</span>}
        <button type="button" className={ui.primary} onClick={() => input.current?.click()} disabled={readOnly || upload !== null}>
          <PlusIcon />
          Add character
        </button>
        <input
          ref={input}
          type="file"
          accept=".glb,.fbx,model/gltf-binary"
          multiple
          hidden
          aria-hidden="true"
          tabIndex={-1}
          data-testid="character-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length > 0) void addFiles(files);
          }}
        />
      </div>
      <div className={pageCss.notice}>
        <CharacterFileHelp open={error !== null} />
      </div>
      {(error || unmapped) && (
        <div className={pageCss.notice}>
          {error && (
            <div className={ui.error} role="alert">
              {error}
            </div>
          )}
          {unmapped && (
            <p role="status">
              Some bones of {unmapped.fileName} could not be matched to the hands, feet and head.{' '}
              <Link to={`/p/${projectId}?tab=library&kind=character&asset=${unmapped.id}`}>Choose them in the Library</Link>.
            </p>
          )}
        </div>
      )}
      {characters.isPending ? (
        <LoadingState label="Loading characters" />
      ) : characters.isError ? (
        <ErrorState error={characters.error} what="characters" onRetry={() => void characters.refetch()} />
      ) : (
        <ul className={css.grid} aria-label="Characters">
          {list.map((c) => (
            <li key={c.id} style={{ display: 'contents' }}>
              <Link to={`/p/${projectId}/c/${c.id}`} className={css.card} data-testid="character-card">
                <Turntable character={c} />
                <div className={css.cardBody}>
                  <span className={css.cardName}>{c.name}</span>
                  <span className={css.cardMeta}>
                    {plural(c.moveCount, 'move')} · {plural(c.effectCount, 'effect')}
                  </span>
                </div>
              </Link>
            </li>
          ))}
          {upload && (
            <li className={css.uploading} role="status">
              Uploading {upload.name} {Math.round(upload.progress * 100)}%
            </li>
          )}
        </ul>
      )}
    </FileDrop>
  );
}
