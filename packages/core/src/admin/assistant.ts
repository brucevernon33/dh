import { type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { desc, eq } from 'drizzle-orm';
import { scopeOf } from '../access/index.ts';
import type { AiSetting, Connector } from '../assistant/connector.ts';
import { record } from '../audit/index.ts';
import { ForbiddenError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { uuidv7 } from '../uuid.ts';
import { asAdmin } from './shared.ts';

const { aiSettings, users } = schema;

export type AssistantInput = AiSetting & { isEnabled: boolean };

/** One setting applies to all countries. Thus, a country superadmin cannot see or change it. */
const asGlobalAdmin = <T>(
  db: Db,
  identity: ActorIdentity,
  fn: (tx: Tx, userId: string) => Promise<T>,
) =>
  asAdmin(db, identity, 'assistant.update', (tx, actor) => {
    if (scopeOf(actor, 'assistant.update') !== 'global') throw new ForbiddenError();
    return fn(tx, actor.userId);
  });

async function read(tx: Tx, connector: Connector) {
  const [current] = await tx
    .select({
      provider: aiSettings.provider,
      model: aiSettings.model,
      endpoint: aiSettings.endpoint,
      isEnabled: aiSettings.isEnabled,
      updatedByName: users.name,
      createdAt: aiSettings.createdAt,
    })
    .from(aiSettings)
    .leftJoin(users, eq(users.id, aiSettings.updatedBy))
    .orderBy(desc(aiSettings.id))
    .limit(1);
  return {
    /** The providers that have a key. The key itself never goes to a browser. */
    providers: connector.providers,
    current: current ? { ...current, provider: current.provider as AiSetting['provider'] } : null,
  };
}
export type AssistantSettings = Awaited<ReturnType<typeof read>>;

export const getAssistant = (db: Db, identity: ActorIdentity, connector: Connector) =>
  asGlobalAdmin(db, identity, (tx) => read(tx, connector));

/** Selects the provider and the model (rules 9.3 and 9.4). Each change adds a row. */
export const updateAssistant = (
  db: Db,
  identity: ActorIdentity,
  connector: Connector,
  input: AssistantInput,
  meta: RequestMeta,
): Promise<AssistantSettings> =>
  asGlobalAdmin(db, identity, async (tx, userId) => {
    const model = input.model.trim();
    const { provider, isEnabled } = input;
    const endpoint = input.endpoint?.trim() || null;
    if (!/^[\w.:/@-]{1,200}$/.test(model)) {
      throw new ValidationError('The name of the model is not correct.');
    }
    connector.check({ provider, model, endpoint });
    const id = uuidv7();
    await tx
      .insert(aiSettings)
      .values({ id, provider, model, endpoint, isEnabled, updatedBy: userId });
    await record(tx, {
      actorUserId: userId,
      action: 'assistant.updated',
      targetType: 'assistant',
      targetId: id,
      countryCode: null,
      requestId: meta.requestId,
      metadata: { provider, model },
    });
    return read(tx, connector);
  });
