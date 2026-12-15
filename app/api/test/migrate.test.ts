import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationsFolder, openDatabase, schema } from '../src/db';
import { applyMigrations, journalProblems, KEEP_BACKUPS, planMigrations, readMigrations, type SqlRunner } from '../src/db/migrate';

const dirs: string[] = [];
const tempDir = async () => {
  const d = await mkdtemp(join(tmpdir(), 'fx-migrate-safe-'));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A copy of the migrations folder with only the first `upTo` + 1 entries. */
async function partialFolder(dir: string, upTo: number) {
  const folder = join(dir, 'drizzle');
  await cp(migrationsFolder, folder, { recursive: true });
  const journal = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, upTo + 1) }));
  for (const f of await readdir(folder)) if (/^\d{4}_/.test(f) && Number(f.slice(0, 4)) > upTo) await rm(join(folder, f));
  return folder;
}

describe('the migration journal', () => {
  it('has one migration per number, in order, with growing timestamps (a merge clash fails here, not for users)', () => {
    const migrations = readMigrations(migrationsFolder);
    expect(migrations.length).toBeGreaterThan(10);
    expect(journalProblems(migrations)).toEqual([]);
  });

  it('names the problems of a clashing journal', () => {
    const problems = journalProblems([
      { tag: '0000_init', idx: 0, when: 10 },
      { tag: '0001_a', idx: 1, when: 20 },
      { tag: '0001_b', idx: 2, when: 15 },
    ]);
    expect(problems.join('\n')).toMatch(/0001_b: numbered 0001, but it is entry 2/);
    expect(problems.join('\n')).toMatch(/number 0001 is used twice/);
    expect(problems.join('\n')).toMatch(/0001_b: its timestamp is not newer than 0001_a's/);
  });
});

describe('safe migrations', () => {
  it('a database made by drizzle\'s own migrator needs nothing more', async () => {
    const client = new PGlite();
    const db = drizzle({ client, schema });
    await migrate(db, { migrationsFolder });
    const plan = await planMigrations(db as unknown as SqlRunner, readMigrations(migrationsFolder));
    expect(plan.pending).toEqual([]);
    expect(plan.unknown).toEqual([]);
    await client.close();
  });

  it('applies a migration whose timestamp is older than an applied one (the case drizzle skips)', async () => {
    const all = readMigrations(migrationsFolder);
    const client = new PGlite();
    const db = drizzle({ client, schema }) as unknown as SqlRunner;
    // the first five, then pretend the last one of the journal arrived first (a branch merged the other way round)
    const head = all.slice(0, 5);
    await applyMigrations(db, head);
    const late = { ...all[5]!, when: head[0]!.when - 1 };
    const plan = await planMigrations(db, [...head, late]);
    expect(plan.pending.map((m) => m.tag)).toEqual([late.tag]);
    expect(plan.outOfOrder).toEqual([late.tag]);
    const { applied } = await applyMigrations(db, [...head, late]);
    expect(applied).toEqual([late.tag]);
    // and then the rest, in journal order
    const rest = await applyMigrations(db, all);
    expect(rest.applied).toEqual(all.slice(6).map((m) => m.tag));
    expect((await planMigrations(db, all)).pending).toEqual([]);
    await client.close();
  });

  it('keeps nothing of a step that fails, and names the step and the backup', async () => {
    const all = readMigrations(migrationsFolder);
    const client = new PGlite();
    const db = drizzle({ client, schema }) as unknown as SqlRunner;
    await applyMigrations(db, all.slice(0, 3));
    const broken = { ...all[3]!, statements: ['CREATE TABLE half_made (id int)', 'SELECT * FROM no_such_table'], hash: 'broken' };
    await expect(applyMigrations(db, [...all.slice(0, 3), broken], { beforeChange: async () => '/backups/x' })).rejects.toThrow(
      /Database upgrade step 0003_texture_pipeline failed: .*no_such_table.*Nothing of this step was kept\. Your data before the upgrade is in \/backups\/x/,
    );
    const r = (await db.execute(
      // the half-made table of the failed step is gone with its transaction
      (await import('drizzle-orm')).sql.raw("select count(*)::int as n from information_schema.tables where table_name = 'half_made'"),
    )) as { rows: { n: number }[] };
    expect(r.rows[0]!.n).toBe(0);
    await client.close();
  });

  it('backs up an existing PGlite database before upgrading it, keeps its data, and keeps at most a few backups', async () => {
    const dir = await tempDir();
    const pgDir = join(dir, 'db');
    const backups = join(dir, 'backups');
    // an older database at migration 0015 with a user and a project in it
    const old = await partialFolder(dir, 15);
    const client = new PGlite(pgDir);
    await migrate(drizzle({ client, schema }), { migrationsFolder: old });
    await client.query("insert into users (id, email, name) values ('00000000-0000-4000-8000-000000000001', 'old@local', 'Old')");
    await client.query(
      "insert into projects (id, owner_id, name) values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'Kept')",
    );
    await client.close();

    const lines: string[] = [];
    const opened = await openDatabase({ pgliteDir: pgDir, backupDir: backups, log: (l) => lines.push(l) });
    const [kept] = await opened.db.select().from(schema.projects);
    expect(kept!.name).toBe('Kept');
    await opened.close();
    const made = await readdir(backups);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatch(/^db-\d{8}-\d{6}-before-0016_/);
    expect(existsSync(join(backups, made[0]!, 'PG_VERSION'))).toBe(true);
    expect(lines.join('\n')).toMatch(/Backed up the database to .*before upgrading it/);
    expect(lines.join('\n')).toMatch(/Database upgraded: 0016_/);

    // opening an up-to-date database makes no backup
    const again = await openDatabase({ pgliteDir: pgDir, backupDir: backups, log: () => undefined });
    await again.close();
    expect(await readdir(backups)).toHaveLength(1);

    // old backups are pruned
    for (let i = 0; i < KEEP_BACKUPS + 2; i++) await cp(join(backups, made[0]!), join(backups, `db-2000010${i}-000000-before-x`), { recursive: true });
    const { backupPgliteDir } = await import('../src/db/migrate');
    backupPgliteDir(pgDir, backups, 'test');
    expect((await readdir(backups)).length).toBe(KEEP_BACKUPS);
  });

  it('a new database needs no backup', async () => {
    const dir = await tempDir();
    const opened = await openDatabase({ pgliteDir: join(dir, 'db'), backupDir: join(dir, 'backups'), log: () => undefined });
    await opened.close();
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });
});
