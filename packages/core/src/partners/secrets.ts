import { contactData } from '@dh/db';

/** The OAuth server and the partner page make the same hash. The database has only this value. */
export const hashClientSecret = (secret: string) => contactData.hash(`oauth-client:${secret}`);
