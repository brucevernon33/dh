import { verifyPhoneIn } from '../../../packages/db/src/testing.ts';
import { DATABASE_SUFFIX } from './settings.ts';

await verifyPhoneIn(DATABASE_SUFFIX, process.argv[2] ?? '');
