import { desc, sql } from 'drizzle-orm';
import { createProjectInput, patchProjectInput, type Project } from '@fx/shared';
import { ensureDefaultCharacters } from '../characters';
import { projects } from '../db/schema';
import { newId } from '../ids';
import { parseInput } from './input';
import { and, eq, iso, isNull, ownedProject, type CurrentUser, type ToolDeps } from './context';

// written out with table names: drizzle leaves column names unqualified in a one-table select
const effectCount = sql<number>`(select count(*) from effects e where e.project_id = "projects"."id" and e.deleted_at is null)`.mapWith(Number);
const assetCount = sql<number>`(select count(*) from assets a where a.project_id = "projects"."id" and a.deleted_at is null and a.origin = 'user')`.mapWith(Number);

type Row = typeof projects.$inferSelect & { effectCount: number; assetCount: number };

const toProject = (r: Row): Project => ({
  id: r.id,
  name: r.name,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
  archivedAt: iso(r.archivedAt),
  effectCount: r.effectCount,
  assetCount: r.assetCount,
});

export function projectTools(deps: ToolDeps) {
  const { db } = deps;

  async function load(user: CurrentUser, id: string): Promise<Project> {
    await ownedProject(deps, user, id);
    const [row] = await db
      .select({ project: projects, effectCount, assetCount })
      .from(projects)
      .where(eq(projects.id, id));
    if (!row) throw new Error('project vanished');
    return toProject({ ...row.project, effectCount: row.effectCount, assetCount: row.assetCount });
  }

  return {
    /** Projects of the user, most recently changed first. Archived ones only with `includeArchived`. */
    async listProjects(user: CurrentUser, input: { includeArchived?: boolean } = {}): Promise<Project[]> {
      const rows = await db
        .select({ project: projects, effectCount, assetCount })
        .from(projects)
        .where(and(eq(projects.ownerId, user.id), input.includeArchived ? undefined : isNull(projects.archivedAt)))
        .orderBy(desc(projects.updatedAt));
      return rows.map((r) => toProject({ ...r.project, effectCount: r.effectCount, assetCount: r.assetCount }));
    },

    getProject: (user: CurrentUser, input: { id: string }) => load(user, input.id),

    async createProject(user: CurrentUser, input: unknown): Promise<Project> {
      const { name } = parseInput(createProjectInput, input);
      const id = newId();
      await db.insert(projects).values({ id, ownerId: user.id, name });
      // every project starts with the humanoid and the "none" character (spec 50)
      await ensureDefaultCharacters(db, { id, ownerId: user.id });
      return load(user, id);
    },

    /** Rename, and archive or restore with `archived`. */
    async updateProject(user: CurrentUser, input: { id: string } & Record<string, unknown>): Promise<Project> {
      const { id, ...rest } = input;
      const patch = parseInput(patchProjectInput, rest);
      await ownedProject(deps, user, id);
      const set: Partial<typeof projects.$inferInsert> = { updatedAt: new Date() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.archived !== undefined) set.archivedAt = patch.archived ? new Date() : null;
      await db.update(projects).set(set).where(eq(projects.id, id));
      return load(user, id);
    },

    /** Archives the project (soft delete); it can be restored with `updateProject({ archived: false })`. */
    async archiveProject(user: CurrentUser, input: { id: string }): Promise<Project> {
      const row = await ownedProject(deps, user, input.id);
      if (!row.archivedAt) {
        await db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, row.id));
      }
      return load(user, row.id);
    },
  };
}
