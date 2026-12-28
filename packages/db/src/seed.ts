import { sql } from 'drizzle-orm';
import { closeDb, createDb } from './client.ts';
import { seedPlaces } from './places.ts';
import { countries, countryPrices, places } from './schema.ts';

const seedCountries: (typeof countries.$inferInsert)[] = [
  {
    code: 'IN',
    name: 'India',
    currency: 'INR',
    defaultLocale: 'en-IN',
    timeZone: 'Asia/Kolkata',
    callingCode: '91',
    status: 'active',
    maxPlanPrice: 1_000_000,
    providerMinimum: 100,
  },
  {
    code: 'US',
    name: 'United States',
    currency: 'USD',
    defaultLocale: 'en-US',
    timeZone: 'America/New_York',
    callingCode: '1',
    status: 'active',
    maxPlanPrice: 100_000,
    providerMinimum: 50,
  },
];

/** The start prices: 5 units of local money (rule 21.3.1). The tax values are examples. */
const seedPrices = [
  { countryCode: 'IN', planPrice: 500, commissionBps: 1000, taxBps: 1800 },
  { countryCode: 'US', planPrice: 500, commissionBps: 1000, taxBps: 0 },
];

/** Adds the first countries, prices and places. It does not change a row that exists. */
export async function seedDatabase(ownerUrl: string): Promise<void> {
  const db = createDb(ownerUrl, { max: 1, applicationName: 'dh-seed' });
  try {
    await db.insert(countries).values(seedCountries).onConflictDoNothing();
    for (const price of seedPrices) {
      const isMissing = sql`not exists (select 1 from ${countryPrices}
        where ${countryPrices.countryCode} = ${price.countryCode})`;
      await db.execute(sql`insert into ${countryPrices}
        (country_code, plan_price, commission_bps, tax_bps, starts_at, status, reason)
        select ${price.countryCode}::text, ${price.planPrice}::bigint, ${price.commissionBps}::integer,
          ${price.taxBps}::integer, now(), 'approved', 'Start price' where ${isMissing}`);
    }
    await db
      .insert(places)
      .values(
        seedPlaces.map(({ latitude, longitude, ...place }) => ({
          ...place,
          point: sql`st_makepoint(${longitude}, ${latitude})::geography`,
        })),
      )
      .onConflictDoNothing();
  } finally {
    await closeDb(db);
  }
}
