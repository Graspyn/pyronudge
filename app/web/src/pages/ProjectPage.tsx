import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiRequestError } from '../api';
import { Shell } from '../components/Shell';
import { ErrorState } from '../components/States';
import ui from '../components/ui.module.css';
import { CharactersTab } from '../characters/CharactersTab';
import { EffectsTab } from './EffectsTab';
import { LibraryTab } from './LibraryTab';
import { NotFoundPage } from './NotFoundPage';
import css from './ProjectPage.module.css';

const TABS = [
  { id: 'characters', label: 'Characters' },
  { id: 'effects', label: 'Effects' },
  { id: 'library', label: 'Library' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function ProjectPage() {
  const { projectId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: TabId = asked === 'library' || asked === 'effects' ? asked : 'characters';
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const qc = useQueryClient();

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => api.project(projectId) });
  const characters = useQuery({ queryKey: ['characters', projectId], queryFn: () => api.characters(projectId) });
  const restore = useMutation({
    mutationFn: () => api.updateProject(projectId, { archived: false }),
    onSuccess: (p) => {
      qc.setQueryData(['project', p.id], p);
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  if (project.error instanceof ApiRequestError && project.error.status === 404) return <NotFoundPage what="project" />;

  const select = (id: TabId) => {
    setParams(id === 'characters' ? {} : { tab: id }, { replace: true });
    tabRefs.current[id]?.focus();
  };
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
    select(next.id);
  };

  const p = project.data;
  const counts: Record<TabId, number | undefined> = {
    characters: characters.data?.length,
    effects: p?.effectCount,
    library: p?.assetCount,
  };

  return (
    <Shell crumbs={[{ label: 'Projects', to: '/' }, { label: p?.name ?? '' }]}>
      <div className={css.tabs} role="tablist" aria-label="Project" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={css.tab}
            onClick={() => select(t.id)}
          >
            {t.label}
            {counts[t.id] !== undefined && <span className={css.count}>{counts[t.id]}</span>}
          </button>
        ))}
      </div>

      {p?.archivedAt && (
        <div className={css.archived}>
          <span>This project is archived. Restore it to add or change things.</span>
          <button type="button" className={ui.button} onClick={() => restore.mutate()} disabled={restore.isPending}>
            Restore
          </button>
        </div>
      )}

      {project.isError && !(project.error instanceof ApiRequestError && project.error.status === 404) ? (
        <ErrorState error={project.error} what="project" onRetry={() => void project.refetch()} />
      ) : (
        <div className={css.panel} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'characters' ? (
            <CharactersTab projectId={projectId} readOnly={!!p?.archivedAt} />
          ) : tab === 'effects' ? (
            <EffectsTab projectId={projectId} readOnly={!!p?.archivedAt} />
          ) : (
            <LibraryTab projectId={projectId} readOnly={!!p?.archivedAt} />
          )}
        </div>
      )}
    </Shell>
  );
}
