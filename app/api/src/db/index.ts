import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { syncCharacters } from '../characters';
import {
  applyMigrations,
  backupPgliteDir,
  backupPostgres,
  pgliteHasData,
  planMigrations,
  readMigrations,
  type SqlRunner,
} from './migrate';
import * as schema from './schema';

export { schema };

/** The query builder is the same for PGlite and node-postgres; this one type stands for both. */
export type Db = PgliteDatabase<typeof schema>;

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export type Database = { db: Db; close: () => Promise<void> };

export type OpenOptions = {
  databaseUrl?: string;
  pgliteDir?: string;
  /** Where backups before an upgrade go. Default: `backups` next to the PGlite folder; none for Postgres without it. */
  backupDir?: string;
  /** Lines about upgrades and backups. Default: console.log. */
  log?: (line: string) => void;
};

/**
 * Opens the database, applies the migrations (safely: db/migrate.ts, with a backup first when an existing database
 * changes) and the data step of spec 50 (characters for every project, every effect assigned to a move; see
 * characters/index.ts).
 * `databaseUrl` set: Postgres. Otherwise PGlite in `pgliteDir`, or in memory when that is empty (tests).
 */
export async function openDatabase(opts: OpenOptions): Promise<Database> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const migrations = readMigrations(migrationsFolder);
  if (opts.databaseUrl) {
    const pool = new pg.Pool({ connectionString: opts.databaseUrl });
    const db = drizzlePg({ client: pool, schema });
    const backupDir = opts.backupDir;
    await applyMigrations(db as unknown as SqlRunner, migrations, {
      log,
      beforeChange: async (plan) => {
        if (!backupDir) {
          log('No backup before the database upgrade: set BACKUP_DIR to have one made with pg_dump.');
          return null;
        }
        const file = backupPostgres(opts.databaseUrl!, backupDir, plan.pending[0]!.tag);
        if (!file) log('No backup before the database upgrade: pg_dump is not installed or failed. Back up the database yourself.');
        return file;
      },
    });
    await syncCharacters(db as unknown as Db);
    return { db: db as unknown as Db, close: () => pool.end() };
  }
  if (!opts.pgliteDir) {
    const client = new PGlite();
    const db = drizzlePglite({ client, schema });
    await applyMigrations(db as unknown as SqlRunner, migrations, { log: () => undefined });
    await syncCharacters(db);
    return { db, close: () => client.close() };
  }
  const dir = opts.pgliteDir;
  mkdirSync(dir, { recursive: true });
  let client = new PGlite(dir);
  let db = drizzlePglite({ client, schema });
  // a copy of a folder PGlite has open is not safe: look first, and for a backup close, copy and open again
  if (pgliteHasData(dir)) {
    const plan = await planMigrations(db as unknown as SqlRunner, migrations);
    if (plan.pending.length && plan.applied > 0) {
      await client.close();
      const backup = backupPgliteDir(dir, opts.backupDir ?? join(dirname(dir), 'backups'), plan.pending[0]!.tag);
      log(`Backed up the database to ${backup} before upgrading it.`);
      client = new PGlite(dir);
      db = drizzlePglite({ client, schema });
      await applyMigrations(db as unknown as SqlRunner, migrations, { log, beforeChange: async () => backup });
    } else {
      await applyMigrations(db as unknown as SqlRunner, migrations, { log });
    }
  } else {
    await applyMigrations(db as unknown as SqlRunner, migrations, { log: () => undefined });
  }
  await syncCharacters(db);
  const open = client;
  return { db, close: () => open.close() };
}
