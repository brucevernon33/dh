export {
  type CreateDbOptions,
  closeDb,
  createDb,
  type Db,
  type Schema,
  type Tx,
} from './client.ts';
export * as contactData from './contact-data.ts';
export { loadContactDataKey } from './contact-key.ts';
export {
  type Actor,
  type ActorIdentity,
  ActorNotActiveError,
  type ActorRole,
  type AuthStrength,
  loadActor,
  type PlatformRole,
  withActor,
  withConsent,
  withContext,
} from './context.ts';
export * as schema from './schema.ts';
