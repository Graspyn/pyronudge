// Safe database migrations (spec 94d.6).
//
// drizzle's own migrate() applies a migration only when its journal timestamp (`when`) is newer than the newest one
// already recorded. Two branches that each add a migration and are merged in the other order end up with one whose
// timestamp is older than an applied one, and drizzle skips it without a word (the 0016 clash). This module applies
// every journal entry whose hash is not recorded yet, in journal order, whatever its timestamp, each in its own
// transaction, and records it in the same table drizzle uses, so databases made by either stay compatible.
//
// Before it changes a database that already has data it makes a backup: a copy of the PGlite folder, or a pg_dump file
// for Postgres when pg_dump is on the PATH.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { sql } from 'drizzle-orm';

/** One migration of the journal, with what drizzle stores for it. */
export type MigrationFile = { tag: string; idx: number; when: number; hash: string; statements: string[] };

/** What a database still needs. */
export type MigrationPlan = {
  /** journal entries not applied yet, in journal order */
  pending: MigrationFile[];
  /** how many journal entries are applied */
  applied: number;
  /** pending entries drizzle's own migrator would have skipped (timestamp older than the newest applied one) */
  outOfOrder: string[];
  /** hashes recorded in the database that no journal entry has: a newer app version, or an edited migration file */
  unknown: string[];
};

/** The minimal SQL runner both PGlite and node-postgres drizzle instances give. */
export type SqlRunner = {
  execute: (query: ReturnType<typeof sql.raw>) => Promise<unknown>;
  transaction: <T>(fn: (tx: { execute: (query: ReturnType<typeof sql.raw>) => Promise<unknown> }) => Promise<T>) => Promise<T>;
};

const TABLE = 'drizzle.__drizzle_migrations';

/** The journal and its files, as drizzle reads them (same hash: sha256 of the file). */
export function readMigrations(migrationsFolder: string): MigrationFile[] {
  const files = readMigrationFiles({ migrationsFolder });
  // readMigrationFiles has read the journal already; this second read only adds the tags
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };
  return journal.entries.map((e, i) => ({
    tag: e.tag,
    idx: e.idx,
    when: e.when,
    hash: files[i]!.hash,
    statements: files[i]!.sql.map((s) => s.trim()).filter((s) => s.length > 0),
  }));
}

/**
 * Problems in the journal itself, found before any database is touched: numbers that repeat or skip, tags that do not
 * start with their number, timestamps that do not grow. Empty when all is well. The check_migrations test runs this on
 * every change, so a merge that brings two migrations with the same number fails in CI, not on a user's machine.
 */
export function journalProblems(migrations: Pick<MigrationFile, 'tag' | 'idx' | 'when'>[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  migrations.forEach((m, i) => {
    if (m.idx !== i) problems.push(`${m.tag}: journal index ${m.idx}, expected ${i}`);
    const num = /^(\d{4})_/.exec(m.tag)?.[1];
    if (!num) problems.push(`${m.tag}: the name does not start with a four-digit number`);
    else if (Number(num) !== i) problems.push(`${m.tag}: numbered ${num}, but it is entry ${i} of the journal`);
    if (num && seen.has(num)) problems.push(`${m.tag}: number ${num} is used twice`);
    if (num) seen.add(num);
    const prev = migrations[i - 1];
    if (prev && m.when <= prev.when) problems.push(`${m.tag}: its timestamp is not newer than ${prev.tag}'s`);
  });
  return problems;
}

async function rows(db: SqlRunner, query: string): Promise<Record<string, unknown>[]> {
  const r = (await db.execute(sql.raw(query))) as { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}

/** Reads what is applied and works out what is left. Creates drizzle's bookkeeping table when it is missing. */
export async function planMigrations(db: SqlRunner, migrations: MigrationFile[]): Promise<MigrationPlan> {
  await db.execute(sql.raw('CREATE SCHEMA IF NOT EXISTS drizzle'));
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS ${TABLE} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`));
  const done = await rows(db, `SELECT hash, created_at FROM ${TABLE}`);
  const hashes = new Set(done.map((r) => String(r.hash)));
  const newest = done.reduce((m, r) => Math.max(m, Number(r.created_at ?? 0)), 0);
  const pending = migrations.filter((m) => !hashes.has(m.hash));
  const known = new Set(migrations.map((m) => m.hash));
  return {
    pending,
    applied: migrations.length - pending.length,
    outOfOrder: pending.filter((m) => done.length > 0 && m.when <= newest).map((m) => m.tag),
    unknown: [...hashes].filter((h) => !known.has(h)),
  };
}

export class MigrationError extends Error {
  constructor(
    readonly tag: string,
    readonly backup: string | null,
    cause: unknown,
  ) {
    // drizzle wraps the database's error ("Failed query: ..."); the database's own words say more
    let inner: unknown = cause;
    while (inner instanceof Error && inner.cause instanceof Error) inner = inner.cause;
    const why = (inner instanceof Error ? inner.message : String(inner)).replace(/\s+/g, ' ').trim();
    super(
      `Database upgrade step ${tag} failed: ${why}. Nothing of this step was kept.` +
        (backup ? ` Your data before the upgrade is in ${backup}; see docs/user/troubleshooting.md to restore it.` : ''),
    );
    this.cause = cause;
  }
}

/**
 * Applies every pending migration in journal order, one transaction each. `beforeChange` runs once, only when there is
 * something to apply to a database that has migrations already (a new, empty database needs no backup); it returns
 * where the backup went, or null.
 */
export async function applyMigrations(
  db: SqlRunner,
  migrations: MigrationFile[],
  opts: { beforeChange?: (plan: MigrationPlan) => Promise<string | null>; log?: (line: string) => void } = {},
): Promise<{ plan: MigrationPlan; applied: string[]; backup: string | null }> {
  const log = opts.log ?? (() => undefined);
  const plan = await planMigrations(db, migrations);
  if (plan.unknown.length) {
    log(
      `The database has ${plan.unknown.length} upgrade step(s) this version does not know (made by a newer version, or a changed migration file). Carrying on.`,
    );
  }
  if (!plan.pending.length) return { plan, applied: [], backup: null };
  let backup: string | null = null;
  if (plan.applied > 0 && opts.beforeChange) backup = await opts.beforeChange(plan);
  if (plan.outOfOrder.length) log(`Applying upgrade step(s) that arrived out of order: ${plan.outOfOrder.join(', ')}.`);
  const applied: string[] = [];
  for (const m of plan.pending) {
    try {
      await db.transaction(async (tx) => {
        for (const stmt of m.statements) await tx.execute(sql.raw(stmt));
        await tx.execute(
          sql.raw(`INSERT INTO ${TABLE} ("hash", "created_at") VALUES ('${m.hash}', ${Math.trunc(m.when)})`),
        );
      });
    } catch (err) {
      throw new MigrationError(m.tag, backup, err);
    }
    applied.push(m.tag);
  }
  log(`Database upgraded: ${applied.join(', ')}${backup ? ` (backup in ${backup})` : ''}.`);
  return { plan, applied, backup };
}

/** How many backups are kept; older ones in the backup folder are removed. */
export const KEEP_BACKUPS = 5;

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** Copies a (closed) PGlite folder into `backupDir`; keeps the newest KEEP_BACKUPS copies. */
export function backupPgliteDir(pgliteDir: string, backupDir: string, firstTag: string): string {
  mkdirSync(backupDir, { recursive: true });
  const target = join(backupDir, `db-${stamp()}-before-${firstTag}`);
  cpSync(pgliteDir, target, { recursive: true });
  pruneBackups(backupDir);
  return target;
}

/** Writes a pg_dump of the database into `backupDir`, when pg_dump is installed; null when it is not. */
export function backupPostgres(databaseUrl: string, backupDir: string, firstTag: string): string | null {
  mkdirSync(backupDir, { recursive: true });
  const target = join(backupDir, `db-${stamp()}-before-${firstTag}.sql`);
  const r = spawnSync('pg_dump', ['--no-owner', '--file', target, databaseUrl], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000 });
  if (r.error || r.status !== 0) return null;
  pruneBackups(backupDir);
  return target;
}

function pruneBackups(backupDir: string) {
  const all = readdirSync(backupDir)
    .filter((n) => n.startsWith('db-'))
    .map((n) => ({ n, t: statSync(join(backupDir, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t || b.n.localeCompare(a.n));
  for (const old of all.slice(KEEP_BACKUPS)) rmSync(join(backupDir, old.n), { recursive: true, force: true });
}

/** Whether a PGlite folder already holds a database (a new one is created on first open). */
export const pgliteHasData = (dir: string) => existsSync(join(dir, 'PG_VERSION'));
