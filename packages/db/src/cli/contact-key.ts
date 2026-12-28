import { envText, loadEnv } from '@dh/config';
import { z } from 'zod';
import { changeDataKey, changeMasterKey, initContactDataKey } from '../contact-key.ts';

/** docs/DEPLOY.md contains the procedure for each command. */
const base = { DATABASE_OWNER_URL: envText.postgresUrl(), CONTACT_DATA_KEY: envText.key256() };
const command = process.argv[2];

if (command === 'init') {
  const env = loadEnv(z.object(base));
  await initContactDataKey(env.DATABASE_OWNER_URL, env.CONTACT_DATA_KEY);
  console.log('The data key is ready.');
} else if (command === 'change-master') {
  const env = loadEnv(z.object({ ...base, CONTACT_DATA_NEW_KEY: envText.key256() }));
  await changeMasterKey(env.DATABASE_OWNER_URL, env.CONTACT_DATA_KEY, env.CONTACT_DATA_NEW_KEY);
  console.log('The new master key is active. Put it in CONTACT_DATA_KEY.');
} else if (command === 'change-data') {
  const env = loadEnv(z.object(base));
  const count = await changeDataKey(env.DATABASE_OWNER_URL, env.CONTACT_DATA_KEY);
  console.log(`The new data key is active. ${count} values changed.`);
} else {
  console.error('Usage: contact-key init | change-master | change-data');
  process.exitCode = 2;
}
