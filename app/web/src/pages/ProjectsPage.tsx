import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Project } from '@fx/shared';
import { api, errorMessage } from '../api';
import { NameDialog } from '../components/Dialog';
import { RowMenu } from '../components/Menu';
import { Shell } from '../components/Shell';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useToasts } from '../components/Toasts';
import ui from '../components/ui.module.css';
import { formatChanged } from '../format';
import { PlusIcon } from '../icons';
import css from './Page.module.css';

type DialogState = { kind: 'new' } | { kind: 'rename'; project: Project } | null;

export function ProjectsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const projects = useQuery({ queryKey: ['projects', showArchived], queryFn: () => api.projects(showArchived) });
  const toasts = useToasts();
  // spec 94d: a new user starts with the welcome (once); an older server without the route is left alone
  const onboarding = useQuery({ queryKey: ['onboarding'], queryFn: api.onboarding, retry: false, staleTime: Infinity });
  useEffect(() => {
    if (onboarding.data && !onboarding.data.done) void navigate('/welcome', { replace: true });
  }, [onboarding.data, navigate]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['projects'] });
  const create = useMutation({
    mutationFn: (name: string) => api.createProject(name),
    onSuccess: (p) => {
      void refresh();
      setDialog(null);
      void navigate(`/p/${p.id}`);
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; name?: string; archived?: boolean }) => api.updateProject(v.id, v),
    onSuccess: (p, v) => {
      qc.setQueryData(['project', p.id], p);
      void refresh();
      setDialog(null);
      // archiving is taken back with Undo, not asked first (spec 94d)
      if (v.archived === true) {
        toasts.show({
          message: `Archived ${p.name}.`,
          action: {
            label: 'Undo',
            run: async () => {
              const back = await api.updateProject(p.id, { archived: false });
              qc.setQueryData(['project', back.id], back);
              await refresh();
            },
          },
        });
      }
    },
  });

  const newButton = (
    <button type="button" className={ui.primary} onClick={() => setDialog({ kind: 'new' })}>
      <PlusIcon />
      New project
    </button>
  );

  const list = projects.data ?? [];
  const hasAny = list.length > 0;

  return (
    <Shell crumbs={[{ label: 'Projects' }]}>
      <div className={ui.toolbar}>
        <h1>Projects</h1>
        <div className={ui.spacer} />
        <label className={css.check}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived
        </label>
        {(hasAny || showArchived) && newButton}
      </div>

      {projects.isPending ? (
        <LoadingState label="Loading projects" />
      ) : projects.isError ? (
        <ErrorState error={projects.error} what="projects" onRetry={() => void projects.refetch()} />
      ) : !hasAny ? (
        <EmptyState
          title={showArchived ? 'No projects, archived or not' : 'No projects yet'}
          actions={
            <>
              {newButton}
              {!showArchived && (
                <Link to="/welcome" className={ui.button}>
                  Make the sample project
                </Link>
              )}
            </>
          }
        >
          {!showArchived && (
            <p>
              A project holds the effects and reference files for one game. Make one for your game, or start with the
              sample project: three finished effects to open and take apart.
            </p>
          )}
        </EmptyState>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.grow}>Name</th>
              <th className={ui.num}>Effects</th>
              <th className={ui.num}>Assets</th>
              <th>Last changed</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className={p.archivedAt ? css.archivedRow : undefined}>
                <td>
                  <Link to={`/p/${p.id}`} className={ui.rowLink}>
                    {p.name}
                  </Link>
                  {p.archivedAt && (
                    <>
                      {' '}
                      <span className={ui.badge}>archived</span>
                    </>
                  )}
                </td>
                <td className={ui.num}>{p.effectCount}</td>
                <td className={ui.num}>{p.assetCount}</td>
                <td className={ui.muted}>{formatChanged(p.updatedAt)}</td>
                <td>
                  <RowMenu
                    label={`Actions for ${p.name}`}
                    items={[
                      { label: 'Rename', onSelect: () => setDialog({ kind: 'rename', project: p }) },
                      p.archivedAt
                        ? { label: 'Restore', onSelect: () => update.mutate({ id: p.id, archived: false }) }
                        : { label: 'Archive', onSelect: () => update.mutate({ id: p.id, archived: true }) },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {update.isError && !dialog && (
        <div className={css.status}>
          <div className={ui.error} role="alert">
            {errorMessage(update.error)}
          </div>
        </div>
      )}

      {dialog?.kind === 'new' && (
        <NameDialog
          title="New project"
          label="Name"
          submitLabel="Create project"
          busy={create.isPending}
          error={create.isError ? errorMessage(create.error) : null}
          onSubmit={(name) => create.mutate(name)}
          onClose={() => {
            create.reset();
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title="Rename project"
          label="Name"
          initial={dialog.project.name}
          submitLabel="Rename"
          busy={update.isPending}
          error={update.isError ? errorMessage(update.error) : null}
          onSubmit={(name) => update.mutate({ id: dialog.project.id, name })}
          onClose={() => {
            update.reset();
            setDialog(null);
          }}
        />
      )}
    </Shell>
  );
}
