import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, eq, isNull } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { asProviders, type PaymentProvider, type PaymentProviders } from './provider.ts';

const { agentOrders, payoutAccounts, rewards, users } = schema;

type Providers = PaymentProvider | PaymentProviders;

export async function readAccount(tx: Tx, userId: string, provider: string) {
  const [account] = await tx
    .select()
    .from(payoutAccounts)
    .where(and(eq(payoutAccounts.userId, userId), eq(payoutAccounts.provider, provider)));
  return account;
}

/** The country of the person, and the providers that hold money for this person. */
function readNeeds(db: Db, providers: Providers, identity: ActorIdentity) {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    const [user] = await tx
      .select({ countryCode: users.countryCode })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new NotFoundError();
    const earned = await tx
      .selectDistinct({ code: rewards.countryCode })
      .from(rewards)
      .where(and(eq(rewards.userId, userId), isNull(rewards.payoutId)))
      .union(
        tx
          .selectDistinct({ code: agentOrders.countryCode })
          .from(agentOrders)
          .where(and(eq(agentOrders.sellerUserId, userId), isNull(agentOrders.payoutId))),
      );
    const codes = [user.countryCode, ...earned.map(({ code }) => code)];
    const needed = new Set(codes.map((code) => asProviders(providers).forCountry(code)));
    const accounts = await tx
      .select()
      .from(payoutAccounts)
      .where(eq(payoutAccounts.userId, userId));
    return { countryCode: user.countryCode, needed: [...needed], accounts };
  });
}

export type PayoutAccount = {
  provider: string;
  /** `unavailable`: the provider cannot pay a person in this country. */
  status: 'none' | 'waiting' | 'ready' | 'unavailable';
};

/** The accounts that the person needs for payouts. It asks the provider if an account is not ready. */
export async function listPayoutAccounts(
  db: Db,
  providers: Providers,
  identity: ActorIdentity,
): Promise<PayoutAccount[]> {
  const { countryCode, needed, accounts } = await readNeeds(db, providers, identity);
  const list: PayoutAccount[] = [];
  for (const { name: provider, accounts: service } of needed) {
    if (!service) continue;
    const account = accounts.find((item) => item.provider === provider);
    if (!account) {
      list.push({ provider, status: service.isPossible(countryCode) ? 'none' : 'unavailable' });
      continue;
    }
    // A provider that does not answer must not stop the page.
    const isReady =
      account.isReady || (await service.isReady(account.accountRef).catch(() => false));
    if (isReady && !account.isReady) {
      await withContext(db, 'system', (tx) =>
        tx
          .update(payoutAccounts)
          .set({ isReady })
          .where(
            and(eq(payoutAccounts.userId, identity.userId), eq(payoutAccounts.provider, provider)),
          ),
      );
    }
    list.push({ provider, status: isReady ? 'ready' : 'waiting' });
  }
  return list;
}

/** Gives the page of the provider where the person writes the bank data. We never see these data. */
export async function openPayoutAccount(
  db: Db,
  providers: Providers,
  identity: ActorIdentity,
  name: string,
  meta: RequestMeta,
): Promise<{ url: string }> {
  const { userId } = identity;
  const { countryCode, needed, accounts } = await readNeeds(db, providers, identity);
  const service = needed.find((provider) => provider.name === name)?.accounts;
  if (!service) throw new NotFoundError();
  let ref = accounts.find((item) => item.provider === name)?.accountRef;
  if (!ref) {
    if (!service.isPossible(countryCode)) {
      throw new ConflictError('Payouts are not possible in your country yet.');
    }
    await withActor(db, identity, (tx) =>
      record(tx, {
        actorUserId: userId,
        action: 'payout.account_opened',
        targetType: 'user',
        targetId: userId,
        countryCode,
        requestId: meta.requestId,
        metadata: { provider: name },
      }),
    );
    // A second call at the same time gets the same account, because the person is the key.
    const created = await service.create({ userId, countryCode });
    ref = await withContext(db, 'system', async (tx) => {
      await tx
        .insert(payoutAccounts)
        .values({ userId, provider: name, accountRef: created.ref })
        .onConflictDoNothing();
      return (await readAccount(tx, userId, name))?.accountRef ?? created.ref;
    });
  }
  return service.open(ref, '/earnings');
}
