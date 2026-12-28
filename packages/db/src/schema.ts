import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { decrypt, type EncryptedColumn, encryptForLookup, encryptRandom } from './contact-data.ts';

/*
 * The table definitions. The migration `0001_security.sql` adds row-level security,
 * triggers and grants, because Drizzle cannot describe all of them.
 */

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Text that a query can find with `=` only. The database gets only the encrypted value. */
const encryptedText = (
  name: string,
  column: EncryptedColumn,
  normalise: (text: string) => string = (text) => text,
) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => 'text',
    toDriver: (text) => encryptForLookup(column, normalise(text)),
    fromDriver: (stored) => decrypt(column, stored),
  })(name);
/** Text that no query can find. */
const encryptedValue = (name: string, column: EncryptedColumn) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => 'text',
    toDriver: (text) => encryptRandom(column, text),
    fromDriver: (stored) => decrypt(column, stored),
  })(name);
const createdAt = () => time('created_at').notNull().defaultNow();
const updatedAt = () => time('updated_at').notNull().defaultNow();

export const userStatus = pgEnum('user_status', ['active', 'suspended', 'deleted']);
export const authStrength = pgEnum('auth_strength', ['password', 'mfa', 'passkey']);
export const countryStatus = pgEnum('country_status', ['draft', 'active', 'stopped']);
export const platformRole = pgEnum('platform_role', [
  'moderator',
  'admin',
  'global_superadmin',
  'country_superadmin',
  'country_developer',
]);
export const organisationRole = pgEnum('organisation_role', [
  'owner',
  'admin',
  'poster',
  'approver',
  'buyer',
  'finance',
  'viewer',
]);
export const verificationStatus = pgEnum('verification_status', [
  'unverified',
  'pending',
  'verified',
  'rejected',
]);
export const organisationStatus = pgEnum('organisation_status', ['active', 'suspended', 'deleted']);
export const auditActorType = pgEnum('audit_actor_type', ['user', 'system']);

export const countries = pgTable(
  'countries',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    defaultLocale: text('default_locale').notNull(),
    timeZone: text('time_zone').notNull(),
    status: countryStatus('status').notNull().default('draft'),
    createdAt: createdAt(),
  },
  (t) => [
    check('countries_code_format', sql`${t.code} ~ '^[A-Z]{2}$'`),
    check('countries_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

// ---------------------------------------------------------------------------
// Identity tables. Better Auth uses them in the `identity` context.
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    // Two spellings of one address must give the same value.
    email: encryptedText('email', 'users.email', (email) => email.toLowerCase())
      .notNull()
      .unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    phoneNumber: encryptedText('phone_number', 'users.phone_number').unique(),
    phoneNumberVerified: boolean('phone_number_verified').notNull().default(false),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    ageConfirmed: boolean('age_confirmed').notNull().default(false),
    status: userStatus('status').notNull().default('active'),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('users_country_status_id_idx').on(t.countryCode, t.status, t.id),
    index('users_status_id_idx').on(t.status, t.id),
    // These checks refuse plain text from code that does not use this schema.
    check('users_email_encrypted', sql`${t.email} ~ '^v1[.]'`),
    check('users_phone_number_encrypted', sql`${t.phoneNumber} ~ '^v1[.]'`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: time('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    authStrength: authStrength('auth_strength').notNull().default('password'),
    /** The session that this session replaced, for example after a password change. */
    replacedSessionId: uuid('replaced_session_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('accounts_user_id_idx').on(t.userId),
    uniqueIndex('accounts_provider_account_idx').on(t.providerId, t.accountId),
  ],
);

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    // The identifier can contain a phone number, and the value can contain an email address.
    identifier: encryptedText('identifier', 'verifications.identifier').notNull(),
    value: encryptedValue('value', 'verifications.value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('verifications_identifier_idx').on(t.identifier),
    index('verifications_expires_at_idx').on(t.expiresAt),
    check('verifications_encrypted', sql`${t.identifier} ~ '^v1[.]' and ${t.value} ~ '^v1[.]'`),
  ],
);

export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: boolean('verified').notNull().default(false),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: time('locked_until'),
    createdAt: createdAt(),
  },
  (t) => [index('two_factors_secret_idx').on(t.secret)],
);

export const passkeys = pgTable(
  'passkeys',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    credentialID: text('credential_id').notNull().unique(),
    counter: bigint('counter', { mode: 'number' }).notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    aaguid: text('aaguid'),
    createdAt: createdAt(),
  },
  (t) => [index('passkeys_user_id_idx').on(t.userId)],
);

/** Request limits of Better Auth and of `packages/core/identity`. */
export const rateLimits = pgTable('rate_limits', {
  id: id(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Access, organisations, audit and outbox.
// ---------------------------------------------------------------------------

export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: platformRole('role').notNull(),
    countryCode: text('country_code').references(() => countries.code),
    grantedBy: uuid('granted_by').references(() => users.id),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokedAt: time('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    // `coalesce` makes two global rows equal, because NULL is not equal to NULL.
    uniqueIndex('role_assignments_active_idx')
      .on(t.userId, t.role, sql`coalesce(${t.countryCode}, '')`)
      .where(sql`${t.revokedAt} is null`),
    index('role_assignments_country_idx').on(t.countryCode, t.id),
    check(
      'role_assignments_scope',
      sql`case ${t.role}
        when 'global_superadmin' then ${t.countryCode} is null
        when 'country_superadmin' then ${t.countryCode} is not null
        when 'country_developer' then ${t.countryCode} is not null
        else true end`,
    ),
  ],
);

export const organisations = pgTable(
  'organisations',
  {
    id: id(),
    name: text('name').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    registrationNumber: text('registration_number'),
    taxNumber: text('tax_number'),
    verificationStatus: verificationStatus('verification_status').notNull().default('unverified'),
    status: organisationStatus('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [index('organisations_country_idx').on(t.countryCode, t.id)],
);

export const organisationMembers = pgTable(
  'organisation_members',
  {
    id: id(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: organisationRole('role').notNull(),
    removedAt: time('removed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organisation_members_active_idx')
      .on(t.organisationId, t.userId)
      .where(sql`${t.removedAt} is null`),
    index('organisation_members_user_idx').on(t.userId, t.organisationId),
  ],
);

export type AuditMetadata = Record<string, string | number | boolean | null>;

export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    occurredAt: time('occurred_at').notNull().defaultNow(),
    // No foreign key: an audit row must stay when its user is erased.
    actorUserId: uuid('actor_user_id'),
    actorType: auditActorType('actor_type').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    countryCode: text('country_code').references(() => countries.code),
    requestId: text('request_id'),
    metadata: jsonb('metadata').$type<AuditMetadata>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_events_country_idx').on(t.countryCode, t.id),
    index('audit_events_actor_idx').on(t.actorUserId, t.id),
    index('audit_events_action_idx').on(t.action, t.id),
    check('audit_events_actor', sql`(${t.actorType} = 'user') = (${t.actorUserId} is not null)`),
  ],
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    publishedAt: time('published_at'),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_events_pending_idx').on(t.id).where(sql`${t.publishedAt} is null`)],
);

// Better Auth reads a session and its user in one query with these relations.
export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
}));
export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));
export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));
