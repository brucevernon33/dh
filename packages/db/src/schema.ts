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
  primaryKey,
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
/** A `candidate` is a referred person without an account. */
export const auditActorType = pgEnum('audit_actor_type', ['user', 'system', 'candidate']);
export const needType = pgEnum('need_type', ['service', 'lead', 'job', 'referral', 'other']);
export const rewardType = pgEnum('reward_type', ['accepted', 'success', 'both']);
export const needStatus = pgEnum('need_status', [
  'draft',
  'pending_approval',
  'published',
  'closed',
]);
export const referralStatus = pgEnum('referral_status', [
  'sent',
  'consented',
  'accepted',
  'in_progress',
  'successful',
  'rejected',
  'expired',
]);
export const referralSource = pgEnum('referral_source', ['direct', 'link']);
export const referralParty = pgEnum('referral_party', [
  'requester',
  'referrer',
  'candidate',
  'administrator',
  'system',
]);
export const disputeStatus = pgEnum('dispute_status', ['open', 'resolved']);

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

// ---------------------------------------------------------------------------
// Needs and referrals. See docs/architecture/step-2-referral-core.md.
// ---------------------------------------------------------------------------

export const needs = pgTable(
  'needs',
  {
    id: id(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    /** `null` if the author posts as an individual. */
    organisationId: uuid('organisation_id').references(() => organisations.id),
    type: needType('type').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    city: text('city'),
    remote: boolean('remote').notNull().default(false),
    rewardType: rewardType('reward_type').notNull(),
    /** Fees are in the smallest unit of the currency, for example paise or cents. */
    acceptedFee: bigint('accepted_fee', { mode: 'number' }),
    successFee: bigint('success_fee', { mode: 'number' }),
    currency: text('currency').notNull(),
    successConditions: text('success_conditions').notNull(),
    protectionDays: integer('protection_days').notNull().default(180),
    endsAt: time('ends_at').notNull(),
    status: needStatus('status').notNull().default('draft'),
    returnReason: text('return_reason'),
    paymentConfirmedAt: time('payment_confirmed_at'),
    approvedBy: uuid('approved_by').references(() => users.id),
    publishedAt: time('published_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('needs_status_id_idx').on(t.status, t.id),
    index('needs_country_status_id_idx').on(t.countryCode, t.status, t.id),
    index('needs_author_idx').on(t.authorId, t.id),
    index('needs_organisation_idx').on(t.organisationId, t.id),
    check(
      'needs_reward',
      sql`(${t.acceptedFee} is not null) = (${t.rewardType} in ('accepted', 'both'))
        and (${t.successFee} is not null) = (${t.rewardType} in ('success', 'both'))
        and coalesce(${t.acceptedFee}, 1) > 0 and coalesce(${t.successFee}, 1) > 0`,
    ),
    check('needs_protection_days', sql`${t.protectionDays} between 1 and 730`),
    check(
      'needs_published',
      sql`${t.status} <> 'published' or ${t.paymentConfirmedAt} is not null`,
    ),
  ],
);

export const referralLinks = pgTable(
  'referral_links',
  {
    id: id(),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id),
    code: text('code').notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('referral_links_need_referrer_idx').on(t.needId, t.referrerId),
    index('referral_links_referrer_idx').on(t.referrerId),
  ],
);

export const referrals = pgTable(
  'referrals',
  {
    id: id(),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id),
    /** The country of the need. Row-level security uses it for administrators. */
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    status: referralStatus('status').notNull(),
    source: referralSource('source').notNull(),
    linkId: uuid('link_id').references(() => referralLinks.id),
    /** Only for a candidate who answered a referral link with an account. */
    candidateUserId: uuid('candidate_user_id').references(() => users.id),
    /** A keyed hash of the email address. It finds duplicates and does not show the address. */
    candidateKey: text('candidate_key').notNull(),
    /** A keyed hash of the token in the consent link. */
    consentKey: text('consent_key').unique(),
    note: text('note'),
    reason: text('reason'),
    closedBy: referralParty('closed_by'),
    /** The end of the time for the next answer. */
    expiresAt: time('expires_at').notNull(),
    protectedUntil: time('protected_until').notNull(),
    consentedAt: time('consented_at'),
    consentRemovedAt: time('consent_removed_at'),
    acceptedAt: time('accepted_at'),
    statusChangedAt: time('status_changed_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    // The first valid referral wins, also if two requests come at the same time (rule 2.6).
    uniqueIndex('referrals_candidate_idx')
      .on(t.needId, t.candidateKey)
      .where(sql`${t.status} <> 'expired'`),
    index('referrals_need_idx').on(t.needId, t.id),
    index('referrals_referrer_idx').on(t.referrerId, t.id),
    index('referrals_candidate_user_idx').on(t.candidateUserId, t.id),
    index('referrals_candidate_key_idx').on(t.candidateKey),
    index('referrals_country_idx').on(t.countryCode, t.id),
    index('referrals_expiry_idx').on(t.expiresAt).where(sql`${t.status} in ('sent', 'consented')`),
  ],
);

/** The data that the requester gets only after consent and acceptance (rules 2.5 and 7.4). */
export const referralCandidates = pgTable(
  'referral_candidates',
  {
    referralId: uuid('referral_id')
      .primaryKey()
      .references(() => referrals.id),
    name: encryptedValue('name', 'referral_candidates.name').notNull(),
    email: encryptedValue('email', 'referral_candidates.email').notNull(),
    phoneNumber: encryptedValue('phone_number', 'referral_candidates.phone_number'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'referral_candidates_encrypted',
      sql`${t.name} ~ '^v1[.]' and ${t.email} ~ '^v1[.]'
        and coalesce(${t.phoneNumber}, 'v1.') ~ '^v1[.]'`,
    ),
  ],
);

export const consentCodes = pgTable('consent_codes', {
  referralId: uuid('referral_id')
    .primaryKey()
    .references(() => referrals.id),
  codeHash: text('code_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  /** The number of codes that went out in the window. */
  sentCount: integer('sent_count').notNull().default(1),
  windowEndsAt: time('window_ends_at').notNull(),
  createdAt: createdAt(),
});

export const disputes = pgTable(
  'disputes',
  {
    id: id(),
    referralId: uuid('referral_id')
      .notNull()
      .unique()
      .references(() => referrals.id),
    openedBy: uuid('opened_by')
      .notNull()
      .references(() => users.id),
    openedAs: referralParty('opened_as').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    reason: text('reason').notNull(),
    status: disputeStatus('status').notNull().default('open'),
    /** The party that the decision supports. */
    decidedFor: referralParty('decided_for'),
    decision: text('decision'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('disputes_country_status_idx').on(t.countryCode, t.status, t.id),
    check('disputes_opened_as', sql`${t.openedAs} in ('requester', 'referrer')`),
    check(
      'disputes_decided_for',
      sql`${t.decidedFor} is null or ${t.decidedFor} in ('requester', 'referrer')`,
    ),
  ],
);

/** The outbox events that a consumer completed. Delivery is at least once. */
export const eventDeliveries = pgTable(
  'event_deliveries',
  {
    eventId: uuid('event_id').notNull(),
    consumer: text('consumer').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.consumer] })],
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
