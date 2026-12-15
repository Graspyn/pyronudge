import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { Effect } from '@fx/shared';
import { api, ApiRequestError, errorMessage } from '../api';
import { NameDialog, NewEffectDialog } from '../components/Dialog';
import { ExportDialog } from '../components/ExportDialog';
import { FileDrop } from '../components/FileDrop';
import { RowMenu } from '../components/Menu';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useToasts } from '../components/Toasts';
import ui from '../components/ui.module.css';
import { formatChanged } from '../format';
import { ExemplarGallery } from '../exemplars/ExemplarGallery';
import { ImportIcon, PlusIcon } from '../icons';
import css from './Page.module.css';

export function EffectsTab({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<
    { kind: 'new' } | { kind: 'exemplar' } | { kind: 'rename'; effect: Effect } | { kind: 'export'; effect: Effect } | null
  >(null);
  const input = useRef<HTMLInputElement>(null);
  const effects = useQuery({ queryKey: ['effects', projectId], queryFn: () => api.effects(projectId) });
  // the character and move of every effect (spec 50), and a filter by character
  const [params, setParams] = useSearchParams();
  const only = params.get('character') ?? '';
  const characters = useQuery({ queryKey: ['characters', projectId], queryFn: () => api.characters(projectId) });
  const details = useQueries({
    queries: (characters.data ?? []).map((c) => ({ queryKey: ['character', c.id], queryFn: () => api.character(c.id) })),
  });
  const names = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of characters.data ?? []) out.set(c.id, c.name);
    for (const d of details) for (const m of d.data?.moves ?? []) out.set(m.id, m.animation ? m.name.replaceAll('_', ' ') : '');
    return out;
  }, [characters.data, details]);

  const importGraph = useMutation({
    mutationFn: (file: File) => api.importEffect(projectId, file),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['effects', projectId] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['effects', projectId] });
    void qc.invalidateQueries({ queryKey: ['project', projectId] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
  };
  const create = useMutation({
    mutationFn: (v: { name: string; description: string; target: string }) =>
      api.createEffect(projectId, { name: v.name, target: v.target, ...(v.description ? { description: v.description } : {}) }),
    onSuccess: ({ effect }) => {
      refresh();
      setDialog(null);
      void navigate(`/p/${projectId}/e/${effect.id}`);
    },
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api.renameEffect(v.id, v.name),
    onSuccess: (e) => {
      qc.setQueryData(['effect', e.id], e);
      refresh();
      setDialog(null);
    },
  });
  const duplicate = useMutation({ mutationFn: (id: string) => api.duplicateEffect(id), onSuccess: refresh });
  const toasts = useToasts();
  // a delete happens at once and is taken back with Undo (spec 94d: confirm only what cannot be undone)
  const remove = useMutation({
    mutationFn: (e: Effect) => api.deleteEffect(e.id),
    onSuccess: (_r, e) => {
      refresh();
      toasts.show({
        message: `Deleted ${e.name}.`,
        action: {
          label: 'Undo',
          run: async () => {
            await api.restoreEffect(e.id);
            refresh();
          },
        },
      });
    },
    onError: (err) => toasts.show({ message: errorMessage(err), tone: 'error' }),
  });

  const newButton = (
    <button type="button" className={ui.primary} onClick={() => setDialog({ kind: 'new' })} disabled={readOnly}>
      <PlusIcon />
      New effect
    </button>
  );

  const importButton = (
    <>
      <button type="button" className={ui.button} onClick={() => input.current?.click()} disabled={readOnly || importGraph.isPending}>
        <ImportIcon />
        Import effect graph
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        data-testid="import-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) importGraph.mutate(file);
        }}
      />
    </>
  );

  const all = effects.data ?? [];
  const list = only ? all.filter((e) => e.characterId === only) : all;
  const err = importGraph.error ?? duplicate.error;

  return (
    <FileDrop
      onFiles={(files) => {
        // one graph per drop: the first .json file (the importer names any problem in it)
        const file = files.find((f) => /\.json$/i.test(f.name)) ?? files[0];
        if (file) importGraph.mutate(file);
      }}
      disabled={readOnly || importGraph.isPending}
      label="Drop an effect graph (.json) to import it"
      testId="effects-drop"
    >
      <div className={ui.toolbar}>
        <span className={ui.capsLabel}>Effects</span>
        {(characters.data?.length ?? 0) > 0 && all.length > 0 && (
          <select
            className={`${ui.input} ${css.filter}`}
            aria-label="Character"
            value={only}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              if (e.target.value) next.set('character', e.target.value);
              else next.delete('character');
              setParams(next, { replace: true });
            }}
          >
            <option value="">All characters</option>
            {characters.data!.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <div className={ui.spacer} />
        {importGraph.isPending && <span className={ui.label}>Importing</span>}
        {(all.length > 0 || importGraph.isPending) && (
          <>
            {newButton}
            {importButton}
          </>
        )}
      </div>

      {err && (
        <div className={css.notice}>
          <div className={ui.error} role="alert">
            {errorMessage(err)}
            {err instanceof ApiRequestError && err.details.length > 1 && (
              <ul>
                {err.details.slice(0, 20).map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {effects.isPending ? (
        <LoadingState label="Loading effects" />
      ) : effects.isError ? (
        <ErrorState error={effects.error} what="effects" onRetry={() => void effects.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          title="No effects yet"
          actions={
            !importGraph.isPending && (
              <>
                {newButton}
                {importButton}
              </>
            )
          }
        >
          <p>
            Make a new effect: describe it and let the AI build it, or start from one of the hero exemplars. You can also
            import an effect graph file (.fx.json).
          </p>
        </EmptyState>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.grow}>Name</th>
              <th>Character</th>
              <th>Move</th>
              <th>Style pack</th>
              <th className={ui.num}>Version</th>
              <th>Last changed</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id}>
                <td>
                  <Link to={`/p/${projectId}/e/${e.id}`} className={`${ui.rowLink} mono`}>
                    {e.name}
                  </Link>
                </td>
                <td className={ui.muted}>
                  {e.characterId ? <Link to={`/p/${projectId}/c/${e.characterId}`}>{names.get(e.characterId) ?? ''}</Link> : ''}
                </td>
                <td className={ui.muted}>
                  {e.characterId && e.moveId ? (
                    <Link to={`/p/${projectId}/c/${e.characterId}?move=${e.moveId}`}>{names.get(e.moveId) ?? ''}</Link>
                  ) : (
                    ''
                  )}
                </td>
                <td className={ui.muted}>{e.stylePack}</td>
                <td className={ui.num}>v{e.latestVersion}</td>
                <td className={ui.muted}>{formatChanged(e.updatedAt)}</td>
                <td>
                  {!readOnly && (
                    <RowMenu
                      label={`Actions for ${e.name}`}
                      items={[
                        { label: 'Rename', onSelect: () => setDialog({ kind: 'rename', effect: e }) },
                        { label: 'Duplicate', onSelect: () => duplicate.mutate(e.id) },
                        { label: 'Export…', onSelect: () => setDialog({ kind: 'export', effect: e }) },
                        { label: 'Delete', onSelect: () => remove.mutate(e) },
                      ]}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dialog?.kind === 'new' && (
        <NewEffectDialog
          busy={create.isPending}
          error={create.isError ? errorMessage(create.error) : null}
          onSubmit={(v) => create.mutate(v)}
          onClose={() => {
            create.reset();
            setDialog(null);
          }}
          onFromExemplar={() => {
            create.reset();
            setDialog({ kind: 'exemplar' });
          }}
        />
      )}
      {dialog?.kind === 'exemplar' && (
        <ExemplarGallery
          projectId={projectId}
          mode="create"
          onClose={() => setDialog(null)}
          onDone={(done) => {
            setDialog(null);
            void navigate(`/p/${projectId}/e/${done.effect.id}`);
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title="Rename effect"
          label="Name"
          initial={dialog.effect.name}
          submitLabel="Rename"
          busy={rename.isPending}
          error={rename.isError ? errorMessage(rename.error) : null}
          onSubmit={(name) => rename.mutate({ id: dialog.effect.id, name })}
          onClose={() => {
            rename.reset();
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'export' && (
        <ExportDialog
          effectId={dialog.effect.id}
          effectName={dialog.effect.name}
          version={dialog.effect.latestVersion}
          onClose={() => setDialog(null)}
        />
      )}
    </FileDrop>
  );
}
