// npm run db:init -w @fx/api (run by npm run setup): creates the database and applies every migration, then exits.
// The same as the first start of the API does: PGlite in DATA_DIR/db, or Postgres when DATABASE_URL is set.
import { join } from 'node:path';
import { loadEnvFile } from '../src/boot';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';

loadEnvFile();
const cfg = loadConfig();
const where = cfg.databaseUrl ? 'Postgres (DATABASE_URL)' : join(cfg.dataDir, 'db');
try {
  const { close } = await openDatabase({ databaseUrl: cfg.databaseUrl, pgliteDir: join(cfg.dataDir, 'db') });
  await close();
  console.log(`Database ready: ${where}`);
} catch (e) {
  console.error(`The database could not be created at ${where}: ${(e as Error).message}`);
  process.exit(1);
}
