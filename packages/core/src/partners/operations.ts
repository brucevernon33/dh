import { type ActorIdentity, type Db, schema } from '@dh/db';
import { z } from 'zod';
import { DomainError, ValidationError } from '../errors.ts';
import type { PartnerCaller, PartnerChannel } from '../identity/oauth.ts';
import type { RequestMeta } from '../meta.ts';
import { acceptTest } from '../money/payments.ts';
import { getEarnings, listRewards } from '../money/rewards.ts';
import * as needs from '../needs/index.ts';
import * as referrals from '../referrals/index.ts';
import { consentToken } from '../referrals/shared.ts';
import { type SearchOptions, needs as searchNeeds } from '../search/index.ts';
import { saveCall } from './calls.ts';
import { once } from './once.ts';
import type { PartnerScope } from './scopes.ts';

/*
 * The ten functions of a partner (rule 10.6). The REST API and the MCP server use this one list.
 * Thus, both have the same rules and records (rule 10.4).
 */

export type OperationOptions = {
  db: Db;
  search: Omit<SearchOptions, 'db'>;
  /** The address of the web application. */
  baseUrl: string;
};
type Context = OperationOptions & {
  identity: ActorIdentity & { partnerId: string };
  meta: RequestMeta;
  key: string | undefined;
};

const id = z.uuid();
const cursor = z.string().max(200).optional();
const limit = z.number().int().min(1).max(100).optional();
const money = z.number().int().positive().describe('In the smallest unit of the currency.');

const needInput = z.strictObject({
  organisationId: id.optional().describe('Leave it out to post as a person.'),
  type: z.enum(schema.needType.enumValues),
  title: z.string().max(200),
  description: z.string().max(6000),
  category: z.string().max(100),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  placeId: id.optional(),
  city: z.string().max(200).optional(),
  locality: z.string().max(200).optional(),
  remote: z.boolean().default(false),
  rewardType: z.enum(schema.rewardType.enumValues),
  acceptedFee: money.optional(),
  successFee: money.optional(),
  successConditions: z.string().max(3000),
  protectionDays: z.number().int().optional(),
  endsAt: z.iso.datetime({ offset: true }),
});

/** A partner does not get the internal permissions and scores of the web pages. */
const toNeed = (need: needs.Need, { baseUrl }: Context) => ({
  id: need.id,
  status: need.status,
  type: need.type,
  title: need.title,
  description: need.description,
  category: need.category,
  countryCode: need.countryCode,
  city: need.city,
  locality: need.locality,
  remote: need.remote,
  rewardType: need.rewardType,
  acceptedFee: need.acceptedFee,
  successFee: need.successFee,
  currency: need.currency,
  successConditions: need.successConditions,
  protectionDays: need.protectionDays,
  requesterName: need.requesterName,
  endsAt: need.endsAt,
  publishedAt: need.publishedAt,
  canRefer: need.permissions.refer,
  url: new URL(`/needs/${need.id}`, baseUrl).href,
});

/** The candidate gave consent to the requester, not to the partner. Thus, no contact data. */
const toReferral = (
  referral: referrals.Referral,
  { baseUrl }: Context,
  isTest = referral.isTest,
) => ({
  id: referral.id,
  status: referral.status,
  role: referral.role,
  needId: referral.need.id,
  needTitle: referral.need.title,
  reason: referral.reason,
  closedBy: referral.closedBy,
  dispute: referral.dispute && {
    status: referral.dispute.status,
    decidedFor: referral.dispute.decidedFor,
  },
  actions: referral.actions,
  expiresAt: referral.expiresAt,
  protectedUntil: referral.protectedUntil,
  statusChangedAt: referral.statusChangedAt,
  createdAt: referral.createdAt,
  url: new URL(`/referrals/${referral.id}`, baseUrl).href,
  // No email goes out for test data. The tester opens this page, and the code is 000000.
  ...(isTest &&
    referral.role === 'referrer' && {
      testConsentUrl: new URL(`/consent/${consentToken(referral.id)}`, baseUrl).href,
    }),
});

type Definition<Input extends z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  scope: PartnerScope;
  input: Input;
  /** The operation changes nothing. */
  isRead: boolean;
  /** The caller can send an idempotency key. */
  hasKey: boolean;
  /** The REST address. `{name}` is a value of the input. */
  http: { method: 'get' | 'post'; path: string };
  run(input: z.output<Input>, context: Context): Promise<Record<string, unknown>>;
};
export type Operation = Definition<z.ZodObject>;
const define = <Input extends z.ZodObject>(definition: Definition<Input>) =>
  definition as unknown as Operation;

const requireReason = (reason: string | undefined): string => {
  if (!reason) throw new ValidationError('A reason is necessary.');
  return reason;
};
const reason = z.string().max(1000);

export const OPERATIONS: readonly Operation[] = [
  define({
    name: 'create_need',
    title: 'Create a need',
    description: 'Makes a draft need with a reward. The draft is not public.',
    scope: 'needs:write',
    input: needInput,
    isRead: false,
    hasKey: true,
    http: { method: 'post', path: '/needs' },
    async run({ endsAt, ...input }, context) {
      const { db, identity, key, meta } = context;
      const need = await once(
        db,
        identity,
        { key, operation: 'create_need', input: { ...input, endsAt } },
        (tx) => needs.create(tx, identity, { ...input, endsAt: new Date(endsAt) }, meta),
        (tx, needId) => needs.get(tx, identity, needId),
      );
      return toNeed(need, context);
    },
  }),
  define({
    name: 'publish_need',
    title: 'Publish a need',
    description:
      'Publishes a draft of the person. A draft of an organisation goes to its approver first. Ask the person to confirm the reward before you call this tool.',
    scope: 'needs:write',
    input: z.strictObject({
      needId: id,
      paymentConfirmed: z
        .literal(true)
        .describe('The person confirmed that they will pay the reward.'),
    }),
    isRead: false,
    hasKey: false,
    http: { method: 'post', path: '/needs/{needId}/publish' },
    async run(input, context) {
      return toNeed(await needs.submit(context.db, context.identity, input, context.meta), context);
    },
  }),
  define({
    name: 'search_needs',
    title: 'Search needs',
    description: 'Finds public needs that the person can see.',
    scope: 'needs:read',
    input: z.strictObject({
      words: z.string().max(300).optional(),
      type: z.enum(schema.needType.enumValues).optional(),
      category: z.string().max(100).optional(),
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional(),
      state: z.string().max(100).optional(),
      city: z.string().max(100).optional(),
      remote: z.boolean().optional(),
      minReward: money
        .optional()
        .describe('In the smallest unit of the currency. Needs `country`.'),
      publishedDays: z.number().int().optional(),
      cursor,
      limit,
    }),
    isRead: true,
    hasKey: false,
    http: { method: 'get', path: '/needs' },
    async run(input, context) {
      const { db, search, identity } = context;
      const page = await searchNeeds({ db, ...search }, identity, input);
      return { ...page, items: page.items.map((need) => toNeed(need, context)) };
    },
  }),
  define({
    name: 'get_need',
    title: 'Get a need',
    description: 'Shows one need.',
    scope: 'needs:read',
    input: z.strictObject({ needId: id }),
    isRead: true,
    hasKey: false,
    http: { method: 'get', path: '/needs/{needId}' },
    async run({ needId }, context) {
      return toNeed(await needs.get(context.db, context.identity, needId), context);
    },
  }),
  define({
    name: 'create_referral',
    title: 'Create a referral',
    description:
      'Refers a person for a need. The platform then asks this person for consent by email. Call this tool only if the referred person permits it.',
    scope: 'referrals:write',
    input: z.strictObject({
      needId: id,
      name: z.string().max(200),
      email: z.string().max(254),
      phoneNumber: z.string().max(20).optional(),
      note: z.string().max(1000).optional(),
      permissionConfirmed: z
        .literal(true)
        .describe('The referred person permits that the platform contacts them.'),
    }),
    isRead: false,
    hasKey: true,
    http: { method: 'post', path: '/needs/{needId}/referrals' },
    async run({ needId, ...input }, context) {
      const { db, identity, key, meta } = context;
      const referral = await once(
        db,
        identity,
        { key, operation: 'create_referral', input: { needId, ...input } },
        (tx) => referrals.send(tx, identity, needId, input, meta),
        (tx, referralId) => referrals.get(tx, identity, referralId),
      );
      return toReferral(referral, context);
    },
  }),
  define({
    name: 'get_referral_status',
    title: 'Get the status of a referral',
    description:
      'Shows the status of a referral that this application sent, or that the person must answer.',
    scope: 'referrals:read',
    input: z.strictObject({ referralId: id }),
    isRead: true,
    hasKey: false,
    http: { method: 'get', path: '/referrals/{referralId}' },
    async run({ referralId }, context) {
      return toReferral(await referrals.get(context.db, context.identity, referralId), context);
    },
  }),
  define({
    name: 'respond_to_referral',
    title: 'Answer a referral',
    description:
      'Accepts or rejects a referral for a need of the person. If a payment is necessary, the answer has a link. The person must open it, because this tool cannot pay.',
    scope: 'referrals:write',
    input: z.strictObject({
      referralId: id,
      decision: z.enum(['accept', 'reject']),
      reason: reason.optional().describe('Necessary to reject.'),
    }),
    isRead: false,
    hasKey: false,
    http: { method: 'post', path: '/referrals/{referralId}/response' },
    async run({ referralId, decision, reason: text }, context) {
      const { db, identity, meta } = context;
      if (decision === 'reject') {
        const input = { referralId, reason: requireReason(text) };
        const referral = await referrals.reject(db, identity, input, meta);
        return { ...toReferral(referral, context), paymentUrl: null };
      }
      const referral = await referrals.get(db, identity, referralId);
      if (!referral.isTest && referral.actions.includes('accept')) {
        const { url } = toReferral(referral, context);
        return { ...toReferral(referral, context), paymentUrl: url };
      }
      // This function gives the correct error if the person cannot accept.
      await acceptTest(db, identity, referralId);
      const accepted = await referrals.get(db, identity, referralId);
      return { ...toReferral(accepted, context), paymentUrl: null };
    },
  }),
  define({
    name: 'confirm_outcome',
    title: 'Confirm the result',
    description:
      'Records the result of an accepted referral. A success releases the reward. Ask the person before you call this tool.',
    scope: 'referrals:write',
    input: z.strictObject({
      referralId: id,
      outcome: z.enum(['successful', 'not_successful']),
      reason: reason.optional().describe('Necessary for not_successful.'),
    }),
    isRead: false,
    hasKey: false,
    http: { method: 'post', path: '/referrals/{referralId}/outcome' },
    async run({ referralId, outcome, reason: text }, context) {
      const { db, identity, meta } = context;
      const referral =
        outcome === 'successful'
          ? await referrals.succeed(db, identity, { referralId }, meta)
          : await referrals.reject(db, identity, { referralId, reason: requireReason(text) }, meta);
      return toReferral(referral, context);
    },
  }),
  define({
    name: 'open_dispute',
    title: 'Open a dispute',
    description: 'Starts a dispute. An administrator of the platform decides it.',
    scope: 'referrals:write',
    input: z.strictObject({ referralId: id, reason }),
    isRead: false,
    hasKey: true,
    http: { method: 'post', path: '/referrals/{referralId}/dispute' },
    async run(input, context) {
      const { db, identity, key, meta } = context;
      const referral = await once(
        db,
        identity,
        { key, operation: 'open_dispute', input },
        (tx) => referrals.openDispute(tx, identity, input, meta),
        (tx, referralId) => referrals.get(tx, identity, referralId),
      );
      return toReferral(referral, context);
    },
  }),
  define({
    name: 'get_earnings',
    title: 'Get the earnings',
    description:
      'Shows the rewards of the person for the referrals of this application, and which rewards are paid out.',
    scope: 'earnings:read',
    input: z.strictObject({ cursor, limit }),
    isRead: true,
    hasKey: false,
    http: { method: 'get', path: '/earnings' },
    async run(input, { db, identity }) {
      const [totals, rewards] = [
        await getEarnings(db, identity),
        await listRewards(db, identity, input),
      ];
      return { totals, ...rewards };
    },
  }),
];

export const findOperation = (name: string) => OPERATIONS.find((item) => item.name === name);

/** The person did not give this right to the partner. The API then sends a challenge. */
export class MissingScopeError extends DomainError {
  override readonly name = 'MissingScopeError';
  readonly code = 'FORBIDDEN';
  readonly scope: PartnerScope;
  constructor(scope: PartnerScope) {
    super(`This application does not have the right ${scope}.`);
    this.scope = scope;
  }
}

export type Call = {
  caller: PartnerCaller;
  channel: PartnerChannel;
  /** The input of the caller. This function examines it. */
  input: unknown;
  key?: string | undefined;
  meta: RequestMeta;
};

/** Examines the right and the input, does the operation and records the call (rule 10.14). */
export async function callOperation(
  options: OperationOptions,
  operation: Operation,
  { caller, channel, input, key, meta }: Call,
): Promise<Record<string, unknown>> {
  const start = performance.now();
  let result = 'ok';
  try {
    if (!caller.scopes.includes(operation.scope)) throw new MissingScopeError(operation.scope);
    const parsed = operation.input.safeParse(input);
    if (!parsed.success) {
      const place = parsed.error.issues[0]?.path.join('.');
      throw new ValidationError(
        place ? `The value of ${place} is not correct.` : 'The input is not correct.',
      );
    }
    if (key !== undefined && !operation.hasKey) {
      throw new ValidationError('This operation does not use an idempotency key.');
    }
    // A token never gives a strong factor. Thus, the actor has no administrator rights.
    const identity = {
      userId: caller.userId,
      authStrength: 'password',
      partnerId: caller.partnerId,
    } as const;
    return await operation.run(parsed.data, { ...options, identity, meta, key });
  } catch (error) {
    result = error instanceof DomainError ? error.code : 'INTERNAL_ERROR';
    throw error;
  } finally {
    await saveCall(options.db, {
      partnerId: caller.partnerId,
      userId: caller.userId,
      clientId: caller.clientId,
      channel,
      operation: operation.name,
      result,
      milliseconds: Math.round(performance.now() - start),
    });
  }
}
