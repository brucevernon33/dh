import { closeDb, createDb } from './client.ts';
import { countries } from './schema.ts';

const seedCountries: (typeof countries.$inferInsert)[] = [
  {
    code: 'IN',
    name: 'India',
    currency: 'INR',
    defaultLocale: 'en-IN',
    timeZone: 'Asia/Kolkata',
    status: 'active',
  },
  {
    code: 'US',
    name: 'United States',
    currency: 'USD',
    defaultLocale: 'en-US',
    timeZone: 'America/New_York',
    status: 'active',
  },
];

/** Adds the first countries. It does not change a country that exists. */
export async function seedDatabase(ownerUrl: string): Promise<void> {
  const db = createDb(ownerUrl, { max: 1, applicationName: 'dh-seed' });
  try {
    await db.insert(countries).values(seedCountries).onConflictDoNothing();
  } finally {
    await closeDb(db);
  }
}
