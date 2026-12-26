/** Adds a role directly. The bootstrap command makes only the first superadmin. */
import { addRoleIn } from '../../../packages/db/src/testing.ts';
import { DATABASE_SUFFIX } from './settings.ts';

const [userId = '', role = '', countryCode = ''] = process.argv.slice(2);
await addRoleIn(DATABASE_SUFFIX, userId, role, countryCode);
