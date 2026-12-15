import { defineConfig } from 'drizzle-kit';

// Migrations are generated from src/db/schema.ts and applied on start, to PGlite in development and tests and to
// Postgres in production. Same files for both.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
