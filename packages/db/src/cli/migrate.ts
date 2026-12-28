import { envText, loadEnv } from '@dh/config';
import { z } from 'zod';
import { migrateDatabase } from '../migrate.ts';

const env = loadEnv(z.object({ DATABASE_OWNER_URL: envText.postgresUrl() }));
await migrateDatabase(env.DATABASE_OWNER_URL);
console.log('The migrations are complete.');
