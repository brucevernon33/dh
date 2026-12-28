import { parseArgs } from 'node:util';
import { envText, loadEnv } from '@dh/config';
import { admin, DomainError } from '@dh/core';
import { closeDb, createDb, loadContactDataKey } from '@dh/db';
import { z } from 'zod';

/** Makes the first global superadmin: `pnpm admin:bootstrap --email <email>`. */
const { values } = parseArgs({ options: { email: { type: 'string' } } });
if (!values.email) {
  console.error('Usage: pnpm admin:bootstrap --email <email>');
  process.exit(2);
}
const env = loadEnv(
  z.object({ DATABASE_URL: envText.postgresUrl(), CONTACT_DATA_KEY: envText.key256() }),
);
const db = createDb(env.DATABASE_URL, { max: 1, applicationName: 'dh-bootstrap' });
try {
  await loadContactDataKey(db, env.CONTACT_DATA_KEY);
  const { userId } = await admin.bootstrap(db, values.email);
  console.log(`The user ${userId} is now the global superadmin.`);
} catch (error) {
  if (!(error instanceof DomainError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await closeDb(db);
}
