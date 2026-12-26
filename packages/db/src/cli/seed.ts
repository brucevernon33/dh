import { envText, loadEnv } from '@dh/config';
import { z } from 'zod';
import { seedDatabase } from '../seed.ts';

const env = loadEnv(z.object({ DATABASE_OWNER_URL: envText.postgresUrl() }));
await seedDatabase(env.DATABASE_OWNER_URL);
console.log('The seed is complete.');
