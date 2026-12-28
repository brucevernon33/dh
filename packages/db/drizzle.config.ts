import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @dh/db generate --name <name>` writes a new migration from the schema.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
});
