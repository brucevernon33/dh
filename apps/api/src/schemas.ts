import { z } from '@hono/zod-openapi';
import {
  type AdminAgent,
  type AdminAgentSale,
  type AdminAppeal,
  type AdminCountry,
  type AdminCountryCheck,
  type AdminDispute,
  type AdminOrganisation,
  type AdminOverview,
  type AdminPartner,
  type AdminPayment,
  type AdminPayout,
  type AdminPrice,
  type AdminPrivacyRequest,
  type AdminPromotion,
  type AdminPromotionCity,
  type AdminRemoval,
  type AdminReport,
  type AdminReviewAppeal,
  type AdminRole,
  type AdminSignUp,
  type AdminUser,
  type Agent,
  type AgentCall,
  type AgentDetails,
  type AgentOffer,
  type AgentOrder,
  AI_PROVIDERS,
  type AssistantSettings,
  AUDIT_ACTIONS,
  type AuditEvent,
  type Checkout,
  type Connection,
  type ConsentView,
  type Country,
  type CountryPriceOverview,
  type CountryShare,
  type CreditEntry,
  type Dispute,
  type DraftProposal,
  type Earnings,
  ERASURE_REASONS,
  type FoundLogo,
  type FundableAgent,
  type HeldReward,
  type ImageChange,
  type Invitation,
  type Invoice,
  ITEM_TYPES,
  type Me,
  type Member,
  type MyInvitation,
  NEED_TYPES,
  type Need,
  type NetworkException,
  type OAuthClient,
  type OpenedLink,
  type Opportunity,
  type OpportunityConsentView,
  type OpportunityDetails,
  type Organisation,
  type OrganisationPayment,
  type OwnPromotions,
  type OwnRemoval,
  type OwnWarning,
  PARTNER_SCOPES,
  PARTNER_STATUSES,
  PAYMENT_STATUSES,
  type Partner,
  type PartnerCall,
  type PartnerComparison,
  type PartnerCredentials,
  type PartnerDetails,
  type PartnerReport,
  type Payment,
  type Payout,
  type PayoutAccount,
  PERMISSIONS,
  PLATFORM_ROLES,
  type Place,
  type Plan,
  type Price,
  type PrivacyRequest,
  type Profile,
  type PromotionCity,
  type PromotionPeriods,
  REFERRAL_ACTIONS,
  REFERRAL_STATUSES,
  REPORT_REASONS,
  REWARD_TYPES,
  type Referral,
  type ReferralLink,
  type ReferralReviews,
  type Review,
  type Reward,
  type SavedSearch,
  type Score,
  type SearchFilters,
  type SessionSummary,
  type SponsoredNeed,
  type TestCheckout,
  type TestUser,
  type Trade,
  type WebhookDelivery,
} from './client/index.ts';

/*
 * The schemas of the requests and responses. `satisfies` compares each response schema with the
 * type in `client/index.ts`, thus the client and the OpenAPI document cannot be different.
 */

const id = z.uuid();
const time = z.iso.datetime();
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const authStrength = z.enum(['password', 'mfa', 'passkey']);
const userStatus = z.enum(['active', 'suspended', 'deleted']);
const countryStatus = z.enum(['draft', 'active', 'stopped']);
const platformRole = z.enum(PLATFORM_ROLES);
const roleGrant = z.object({ id, role: platformRole, countryCode: countryCode.nullable() });
const count = z.int().min(0);

export const country = z
  .object({
    code: countryCode,
    name: z.string(),
    currency: z.string(),
    defaultLocale: z.string(),
    timeZone: z.string(),
  })
  .openapi('Country') satisfies z.ZodType<Country>;

export const adminCountry = country
  .extend({ status: countryStatus, createdAt: time })
  .openapi('AdminCountry') satisfies z.ZodType<AdminCountry>;

export const me = z
  .object({
    user: z.object({
      id,
      name: z.string(),
      email: z.string(),
      emailVerified: z.boolean(),
      phoneNumber: z.string().nullable(),
      phoneNumberVerified: z.boolean(),
      countryCode,
      status: userStatus,
      twoFactorEnabled: z.boolean(),
      createdAt: time,
      timeZone: z.string(),
    }),
    imageId: id.nullable(),
    roles: z.array(roleGrant),
    permissions: z.array(
      z.object({ permission: z.enum(PERMISSIONS), countryCode: countryCode.nullable() }),
    ),
    authStrength,
    session: z.object({ id, createdAt: time, expiresAt: time, freshUntil: time }),
  })
  .openapi('Me') satisfies z.ZodType<Me>;

export const session = z
  .object({
    id,
    current: z.boolean(),
    authStrength,
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: time,
    expiresAt: time,
  })
  .openapi('Session') satisfies z.ZodType<SessionSummary>;

const verificationStatus = z.enum(['unverified', 'pending', 'verified', 'rejected']);
export const adminOrganisation = z
  .object({
    id,
    name: z.string(),
    countryCode,
    registrationNumber: z.string().nullable(),
    taxNumber: z.string().nullable(),
    verificationStatus,
    verificationReason: z.string().nullable(),
    isOwn: z.boolean(),
    createdAt: time,
  })
  .openapi('AdminOrganisation') satisfies z.ZodType<AdminOrganisation>;
const memberRole = z.enum(['owner', 'admin', 'poster', 'approver', 'buyer', 'finance', 'viewer']);
export const member = z
  .object({
    id,
    userId: id,
    name: z.string(),
    role: memberRole,
    monthlyBudget: z.int().nullable(),
    spent: z.int().nullable(),
    createdAt: time,
  })
  .openapi('Member') satisfies z.ZodType<Member>;
export const invitation = z
  .object({ id, email: z.string(), role: memberRole, expiresAt: time })
  .openapi('Invitation') satisfies z.ZodType<Invitation>;
export const myInvitation = z
  .object({ id, organisationName: z.string(), role: memberRole, expiresAt: time })
  .openapi('MyInvitation') satisfies z.ZodType<MyInvitation>;
export const newInvitation = z.strictObject({ email: z.string().max(254), role: memberRole });
export const newMemberRole = z.strictObject({ role: memberRole });
export const newBudget = z.strictObject({ monthlyBudget: z.int().min(0).nullable() });
export const invitationAnswer = z.strictObject({ accept: z.boolean() });

export const organisation = z
  .object({
    id,
    name: z.string(),
    countryCode,
    registrationNumber: z.string().nullable(),
    taxNumber: z.string().nullable(),
    verificationStatus,
    verificationReason: z.string().nullable(),
    status: z.enum(['active', 'suspended', 'deleted']),
    memberRole,
    imageId: id.nullable(),
    createdAt: time,
  })
  .openapi('Organisation') satisfies z.ZodType<Organisation>;

export const overview = z
  .object({
    users: z.object({ total: count, active: count, suspended: count }).nullable(),
    organisations: z.object({ total: count, verified: count }).nullable(),
    roles: z.object({ active: count }).nullable(),
    countries: z.object({ total: count, active: count }).nullable(),
  })
  .openapi('AdminOverview') satisfies z.ZodType<AdminOverview>;

export const adminUser = z
  .object({
    id,
    name: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    phoneNumberVerified: z.boolean(),
    countryCode,
    status: userStatus,
    twoFactorEnabled: z.boolean(),
    roles: z.array(roleGrant),
    createdAt: time,
  })
  .openapi('AdminUser') satisfies z.ZodType<AdminUser>;

export const adminRole = z
  .object({
    id,
    user: z.object({ id, name: z.string().nullable(), email: z.string().nullable() }),
    role: platformRole,
    countryCode: countryCode.nullable(),
    grantedBy: id.nullable(),
    createdAt: time,
  })
  .openapi('AdminRole') satisfies z.ZodType<AdminRole>;

export const auditEvent = z
  .object({
    id,
    occurredAt: time,
    actorType: z.enum(['user', 'system', 'candidate']),
    actorUserId: id.nullable(),
    actorName: z.string().nullable(),
    action: z.enum(AUDIT_ACTIONS),
    targetType: z.string(),
    targetId: z.string(),
    countryCode: countryCode.nullable(),
    requestId: z.string().nullable(),
    metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  })
  .openapi('AuditEvent') satisfies z.ZodType<AuditEvent>;

const needType = z.enum(NEED_TYPES);
const rewardType = z.enum(REWARD_TYPES);
const score = z
  .object({
    completed: count,
    successful: count,
    reviews: count,
    stars: z.number().nullable(),
    score: count.max(100).nullable(),
  })
  .openapi('Score') satisfies z.ZodType<Score>;
const subject = z.object({ kind: z.enum(['person', 'organisation']), id });
export const profile = subject
  .extend({ name: z.string(), score, imageId: id.nullable() })
  .openapi('Profile') satisfies z.ZodType<Profile>;
export const imageChange = z.object({ imageId: id.nullable() }) satisfies z.ZodType<ImageChange>;
const address = z.string().min(1).max(500);
export const websiteInput = z.strictObject({ website: address });
export const logoCopy = z.strictObject({ kind: z.enum(['image', 'website']), address });
export const foundLogo = z
  .object({
    website: z.string(),
    preview: z.string(),
    record: z.object({ name: z.string(), value: z.string() }),
    isProved: z.boolean(),
  })
  .openapi('FoundLogo') satisfies z.ZodType<FoundLogo>;
const fee = z.int().positive().nullable();
export const need = z
  .object({
    id,
    organisationId: id.nullable(),
    requesterName: z.string(),
    requester: subject.extend({ score }),
    type: needType,
    title: z.string(),
    description: z.string(),
    category: z.string(),
    countryCode,
    placeId: id.nullable(),
    state: z.string().nullable(),
    city: z.string().nullable(),
    locality: z.string().nullable(),
    remote: z.boolean(),
    rewardType,
    acceptedFee: fee,
    successFee: fee,
    currency: z.string(),
    successConditions: z.string(),
    protectionDays: z.int(),
    endsAt: time,
    status: z.enum(['draft', 'pending_approval', 'published', 'closed']),
    returnReason: z.string().nullable(),
    publishedAt: time.nullable(),
    createdAt: time,
    isRequester: z.boolean(),
    isHidden: z.boolean(),
    permissions: z.object({
      edit: z.boolean(),
      submit: z.boolean(),
      approve: z.boolean(),
      close: z.boolean(),
      refer: z.boolean(),
      promote: z.boolean(),
    }),
  })
  .openapi('Need') satisfies z.ZodType<Need>;

export const place = z
  .object({ id, countryCode, state: z.string(), city: z.string(), timeZone: z.string() })
  .openapi('Place') satisfies z.ZodType<Place>;
/** The core examines the values and the combinations. */
export const searchFilters = z
  .strictObject({
    words: z.string().max(300).optional(),
    type: needType.optional(),
    category: z.string().max(300).optional(),
    country: countryCode.optional(),
    state: z.string().max(300).optional(),
    city: z.string().max(300).optional(),
    locality: z.string().max(300).optional(),
    placeId: z.string().max(36).optional(),
    distanceKm: z.number().optional(),
    remote: z.boolean().optional(),
    minReward: z.number().optional(),
    publishedDays: z.number().optional(),
    minScore: z.number().optional(),
  })
  .openapi('SearchFilters') satisfies z.ZodType<SearchFilters>;
export const savedSearch = z
  .object({
    id,
    name: z.string(),
    filters: searchFilters,
    alerts: z.boolean(),
    createdAt: time,
  })
  .openapi('SavedSearch') satisfies z.ZodType<SavedSearch>;
export const review = z
  .object({
    id,
    stars: z.int().min(1).max(5),
    body: z.string(),
    reply: z.string().nullable(),
    repliedAt: time.nullable(),
    writtenBy: z.enum(['referrer', 'requester']),
    appeal: z.enum(['open', 'resolved']).nullable(),
    createdAt: time,
    permissions: z.object({ reply: z.boolean(), appeal: z.boolean() }),
  })
  .openapi('Review') satisfies z.ZodType<Review>;
export const referralReviews = z.object({
  items: z.array(review),
  canReview: z.boolean(),
  referrer: subject.extend({ score }),
}) satisfies z.ZodType<ReferralReviews>;
export const draftProposal = z
  .object({
    type: needType,
    title: z.string(),
    description: z.string(),
    category: z.string(),
    remote: z.boolean(),
    successConditions: z.string(),
  })
  .openapi('DraftProposal') satisfies z.ZodType<DraftProposal>;
export const assistantStatus = z.object({ available: z.boolean() });
const aiProvider = z.enum(AI_PROVIDERS);
export const assistantInput = z.strictObject({
  provider: aiProvider,
  model: z.string().max(200),
  endpoint: z.string().max(500).nullable(),
  isEnabled: z.boolean(),
});
export const assistantSettings = z
  .object({
    providers: z.array(aiProvider),
    current: z
      .object({
        ...assistantInput.shape,
        updatedByName: z.string().nullable(),
        createdAt: time,
      })
      .nullable(),
  })
  .openapi('AssistantSettings') satisfies z.ZodType<AssistantSettings>;

const referralStatus = z.enum(REFERRAL_STATUSES);
const party = z.enum(['requester', 'referrer', 'candidate', 'administrator', 'system']);
const disputeStatus = z.enum(['open', 'resolved']);
const dispute = z
  .object({
    id,
    status: disputeStatus,
    openedAs: party,
    reason: z.string(),
    decidedFor: party.nullable(),
    decision: z.string().nullable(),
    createdAt: time,
    decidedAt: time.nullable(),
  })
  .openapi('Dispute') satisfies z.ZodType<Dispute>;
export const referral = z
  .object({
    id,
    role: z.enum(['candidate', 'referrer', 'requester']),
    isTest: z.boolean(),
    need: z.object({ id, title: z.string(), requesterName: z.string() }),
    referrerName: z.string(),
    status: referralStatus,
    source: z.enum(['direct', 'link']),
    note: z.string().nullable(),
    reason: z.string().nullable(),
    closedBy: party.nullable(),
    candidate: z
      .object({ name: z.string(), email: z.string(), phoneNumber: z.string().nullable() })
      .nullable(),
    dispute: dispute.nullable(),
    expiresAt: time,
    protectedUntil: time,
    consentedAt: time.nullable(),
    consentRemovedAt: time.nullable(),
    acceptedAt: time.nullable(),
    holdEndsAt: time.nullable(),
    statusChangedAt: time,
    createdAt: time,
    contactSeenAt: time.nullable(),
    actions: z.array(z.enum(REFERRAL_ACTIONS)),
  })
  .openapi('Referral') satisfies z.ZodType<Referral>;
export const referralLink = z.object({
  code: z.string(),
  needId: id,
}) satisfies z.ZodType<ReferralLink>;
export const openedLink = z.object({
  need,
  referrerName: z.string(),
  canRespond: z.boolean(),
}) satisfies z.ZodType<OpenedLink>;

const consentDecision = z.enum(['give', 'refuse', 'remove']);
export const consentView = z
  .object({
    status: referralStatus,
    need: z.object({ title: z.string(), description: z.string(), requesterName: z.string() }),
    referrerName: z.string(),
    maskedEmail: z.string(),
    sharesPhone: z.boolean(),
    consentRemoved: z.boolean(),
    expiresAt: time,
    actions: z.array(consentDecision),
  })
  .openapi('ConsentView') satisfies z.ZodType<ConsentView>;
export const maskedEmail = z.object({ maskedEmail: z.string() });
export const adminDispute = dispute
  .extend({
    referralId: id,
    referralStatus,
    needTitle: z.string(),
    successConditions: z.string(),
    requesterName: z.string(),
    referrerName: z.string(),
    rejectionReason: z.string().nullable(),
    countryCode,
  })
  .openapi('AdminDispute') satisfies z.ZodType<AdminDispute>;

const money = z.int().min(0);
const bps = z.int().min(0).max(5000);
export const price = z
  .object({
    countryCode,
    countryName: z.string(),
    currency: z.string(),
    planPrice: money,
    tax: money,
    total: money,
    taxBps: bps,
    commissionBps: bps,
    refundRules: z.string().nullable(),
  })
  .openapi('Price') satisfies z.ZodType<Price>;
export const plan = z
  .object({
    status: z.enum(['none', 'active', 'grace']),
    endsAt: time.nullable(),
    canPay: z.boolean(),
    freeAction: z.enum(['available', 'used', 'off']),
    credits: z.int(),
    price: price.nullable(),
    renewal: z.object({ maxAmount: money, currency: z.string() }).nullable(),
    higherPrice: z.object({ total: money, from: time }).nullable(),
    canRenew: z.boolean(),
  })
  .openapi('Plan') satisfies z.ZodType<Plan>;
export const creditEntry = z
  .object({
    id,
    change: z.int(),
    reason: z.string().nullable(),
    needTitle: z.string().nullable(),
    createdAt: time,
  })
  .openapi('CreditEntry') satisfies z.ZodType<CreditEntry>;
export const ownWarning = z
  .object({ id, reason: z.string(), isSerious: z.boolean(), createdAt: time })
  .openapi('OwnWarning') satisfies z.ZodType<OwnWarning>;
export const creditTotal = z.object({ credits: z.int() });
export const checkout = z
  .object({ paymentId: id, url: z.string() })
  .openapi('Checkout') satisfies z.ZodType<Checkout>;
export const testCheckout = z.object({
  id,
  kind: z.enum(['plan', 'reward', 'promotion', 'agent_budget']),
  referralId: id.nullable(),
  positionId: id.nullable(),
  ruleId: id.nullable(),
  amount: money,
  tax: money,
  currency: z.string(),
  status: z.enum(PAYMENT_STATUSES),
}) satisfies z.ZodType<TestCheckout>;
const paymentRow = testCheckout.extend({
  countryCode,
  refunded: money,
  paidAt: time.nullable(),
  createdAt: time,
});
export const payment = paymentRow
  .extend({ needTitle: z.string().nullable() })
  .openapi('Payment') satisfies z.ZodType<Payment>;
export const organisationPayment = payment
  .extend({ buyerName: z.string() })
  .openapi('OrganisationPayment') satisfies z.ZodType<OrganisationPayment>;
export const invoice = payment
  .extend({
    number: z.string(),
    countryName: z.string(),
    seller: z.string().nullable(),
    buyerName: z.string(),
    organisationName: z.string().nullable(),
    organisationTaxNumber: z.string().nullable(),
  })
  .openapi('Invoice') satisfies z.ZodType<Invoice>;
export const timeZoneChoice = z.strictObject({ timeZone: z.string().max(60).nullable() });
export const adminPayment = paymentRow
  .extend({ userName: z.string().nullable() })
  .openapi('AdminPayment') satisfies z.ZodType<AdminPayment>;
export const earnings = z
  .object({
    currency: z.string(),
    pending: money,
    available: money,
    onHold: money,
    paid: money,
  })
  .openapi('Earnings') satisfies z.ZodType<Earnings>;
export const reward = z
  .object({
    id,
    referralId: id,
    needTitle: z.string().nullable(),
    kind: z.enum(['accepted', 'success']),
    amount: money,
    commission: money,
    currency: z.string(),
    status: z.enum(['held', 'available', 'paid', 'refunded']),
    onHold: z.boolean(),
    availableAt: time.nullable(),
    createdAt: time,
  })
  .openapi('Reward') satisfies z.ZodType<Reward>;
export const payout = z
  .object({
    id,
    countryCode,
    amount: money,
    currency: z.string(),
    status: z.enum(['pending', 'sent', 'failed']),
    onHold: z.boolean(),
    sentAt: time.nullable(),
    createdAt: time,
  })
  .openapi('Payout') satisfies z.ZodType<Payout>;
export const adminPayout = payout
  .extend({ userName: z.string().nullable() })
  .openapi('AdminPayout') satisfies z.ZodType<AdminPayout>;
export const adminPrice = z
  .object({
    id,
    countryCode,
    currency: z.string(),
    planPrice: money,
    commissionBps: bps,
    taxBps: bps,
    promotionPrice: money,
    startsAt: time,
    status: z.enum(['proposed', 'approved', 'cancelled']),
    reason: z.string(),
    proposedByName: z.string().nullable(),
    approvedByName: z.string().nullable(),
    createdAt: time,
    canApprove: z.boolean(),
    canCancel: z.boolean(),
  })
  .openapi('AdminPrice') satisfies z.ZodType<AdminPrice>;

const itemType = z.enum(ITEM_TYPES);
const removalKind = z.enum(['hidden', 'deleted']);
const openStatus = z.enum(['open', 'resolved']);
const signUpStatus = z.enum(['approved', 'waiting', 'refused']);
const item = { type: itemType, itemId: id, label: z.string().nullable() };
const decided = {
  status: openStatus,
  isAccepted: z.boolean().nullable(),
  decision: z.string().nullable(),
};
export const ownRemoval = z
  .object({
    id,
    ...item,
    kind: removalKind,
    reason: z.string(),
    appealStatus: openStatus.nullable(),
    appealDecision: z.string().nullable(),
    createdAt: time,
  })
  .openapi('OwnRemoval') satisfies z.ZodType<OwnRemoval>;
export const adminReport = z
  .object({
    id,
    ...item,
    ...decided,
    countryCode,
    reason: z.enum(REPORT_REASONS),
    details: z.string().nullable(),
    createdAt: time,
  })
  .openapi('AdminReport') satisfies z.ZodType<AdminReport>;
export const adminRemoval = z
  .object({
    id,
    ...item,
    countryCode,
    kind: removalKind,
    reason: z.string(),
    erasureReason: z.enum(ERASURE_REASONS).nullable(),
    isErasureApproved: z.boolean(),
    requestedByMe: z.boolean(),
    erasedAt: time.nullable(),
    createdAt: time,
  })
  .openapi('AdminRemoval') satisfies z.ZodType<AdminRemoval>;
export const adminAppeal = z
  .object({
    id,
    ...item,
    ...decided,
    countryCode,
    kind: removalKind,
    removalReason: z.string(),
    reason: z.string(),
    canDecide: z.boolean(),
    createdAt: time,
  })
  .openapi('AdminAppeal') satisfies z.ZodType<AdminAppeal>;
export const adminReviewAppeal = z
  .object({
    id,
    ...decided,
    reviewId: id,
    stars: z.int(),
    body: z.string(),
    reply: z.string().nullable(),
    countryCode,
    reason: z.string(),
    createdAt: time,
  })
  .openapi('AdminReviewAppeal') satisfies z.ZodType<AdminReviewAppeal>;
export const privacyRequest = z
  .object({
    id,
    ...decided,
    kind: z.enum(['correct', 'delete']),
    details: z.string().nullable(),
    createdAt: time,
  })
  .openapi('PrivacyRequest') satisfies z.ZodType<PrivacyRequest>;
export const adminPrivacyRequest = privacyRequest
  .extend({ userId: id, userName: z.string().nullable(), countryCode })
  .openapi('AdminPrivacyRequest') satisfies z.ZodType<AdminPrivacyRequest>;
export const adminCountryCheck = z
  .object({
    id,
    userId: id,
    userName: z.string().nullable(),
    countryCode,
    source: z.enum(['phone', 'payment']),
    foundCountry: z.string(),
    canMove: z.boolean(),
    decision: z.enum(['keep', 'move']).nullable(),
    reason: z.string().nullable(),
    createdAt: time,
  })
  .openapi('AdminCountryCheck') satisfies z.ZodType<AdminCountryCheck>;
export const adminSignUp = z
  .object({
    id,
    userId: id,
    userName: z.string(),
    countryCode,
    network: z.enum(['clear', 'blocked', 'unknown']),
    status: signUpStatus,
    sameNetwork: z.int(),
    createdAt: time,
  })
  .openapi('AdminSignUp') satisfies z.ZodType<AdminSignUp>;
/** The id is a keyed hash of the address, not a UUID. */
export const networkId = z.object({ id: z.string() });
export const networkException = networkId
  .extend({ countryCode, maxAccounts: z.int(), reason: z.string(), createdAt: time })
  .openapi('NetworkException') satisfies z.ZodType<NetworkException>;
export const heldReward = z
  .object({
    id,
    userName: z.string().nullable(),
    needTitle: z.string(),
    kind: z.enum(['accepted', 'success']),
    countryCode,
    amount: money,
    currency: z.string(),
    status: z.enum(['held', 'available', 'paid', 'refunded']),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    createdAt: time,
  })
  .openapi('HeldReward') satisfies z.ZodType<HeldReward>;
export const idOnly = z.object({ id });
export const health = z.object({ status: z.enum(['ok', 'unavailable']) });
const partnerStatus = z.enum(PARTNER_STATUSES);
const partnerMode = z.enum(['live', 'test']);
export const partner = z
  .object({
    id,
    name: z.string(),
    website: z.string(),
    countryCode,
    mode: partnerMode,
    status: partnerStatus,
    decision: z.string().nullable(),
    createdAt: time,
  })
  .openapi('Partner') satisfies z.ZodType<Partner>;
const partnerApplication = z.object({
  id,
  name: z.string(),
  redirectUris: z.array(z.string()),
  scopes: z.array(z.string()),
  hasSecret: z.boolean(),
  status: partnerStatus,
  createdAt: time,
});
export const partnerDetails = partner
  .extend({
    clients: z.array(partnerApplication.extend({ clientId: z.string() })),
    webhooks: z.array(
      z.object({ id, url: z.string(), status: z.enum(['active', 'stopped']), createdAt: time }),
    ),
    shareBps: count,
    earnings: z.array(z.object({ currency: z.string(), pending: money, earned: money })),
  })
  .openapi('PartnerDetails') satisfies z.ZodType<PartnerDetails>;
export const partnerCredentials = z.object({
  id,
  clientId: z.string(),
  clientSecret: z.string().nullable(),
}) satisfies z.ZodType<PartnerCredentials>;
export const webhookSecret = z.object({ id, secret: z.string() });
export const webhookDelivery = z
  .object({
    id,
    eventId: id,
    url: z.string(),
    referralId: id,
    referralStatus,
    status: z.enum(['pending', 'sent', 'failed']),
    attempts: count,
    nextAttemptAt: time,
    result: z.string().nullable(),
    createdAt: time,
  })
  .openapi('WebhookDelivery') satisfies z.ZodType<WebhookDelivery>;
export const partnerCall = z
  .object({
    id,
    clientId: z.string(),
    channel: z.enum(['api', 'mcp']),
    operation: z.string(),
    result: z.string(),
    milliseconds: count,
    createdAt: time,
  })
  .openapi('PartnerCall') satisfies z.ZodType<PartnerCall>;
export const testUser = z.object({
  id,
  name: z.string(),
  email: z.string(),
  password: z.string(),
}) satisfies z.ZodType<TestUser>;
export const connection = z
  .object({
    clientId: z.string(),
    clientName: z.string(),
    partnerName: z.string(),
    scopes: z.array(z.string()),
    createdAt: time,
  })
  .openapi('Connection') satisfies z.ZodType<Connection>;
export const oauthClient = z
  .object({
    clientName: z.string(),
    partnerName: z.string(),
    website: z.string(),
    mode: partnerMode,
    canConnect: z.boolean(),
  })
  .openapi('OAuthClient') satisfies z.ZodType<OAuthClient>;
export const adminPartner = partner
  .extend({
    ownerName: z.string().nullable(),
    canDecide: z.boolean(),
    clients: z.array(partnerApplication),
    shareBps: count,
    proposals: z.array(
      z.object({
        id,
        shareBps: count,
        reason: z.string(),
        createdAt: time,
        canApprove: z.boolean(),
      }),
    ),
  })
  .openapi('AdminPartner') satisfies z.ZodType<AdminPartner>;

export const failure = z
  .object({ error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }) })
  .openapi('Error');

// Requests. A strict object refuses an unknown key.

const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
};
export const pageQuery = z.strictObject(page);
export const usersQuery = z.strictObject({
  ...page,
  query: z.string().max(254).optional(),
  country: countryCode.optional(),
  status: userStatus.optional(),
});
export const auditQuery = z.strictObject({
  ...page,
  action: z.enum(AUDIT_ACTIONS).optional(),
  actor: z.string().max(36).optional(),
});

// The core gives 404 for an id that has an incorrect format.
export const idParam = z.object({ id: z.string() });
export const memberParam = z.object({ id: z.string(), memberId: z.string() });
export const organisationPaymentParam = z.object({ id: z.string(), paymentId: z.string() });
export const invitationParam = z.object({ id: z.string(), invitationId: z.string() });
export const codeParam = z.object({ code: z.string() });

const optionalNumber = z.string().trim().min(1).max(50).optional();
export const newOrganisation = z.strictObject({
  name: z.string().trim().min(1).max(200),
  countryCode,
  registrationNumber: optionalNumber,
  taxNumber: optionalNumber,
});
const reason = z.string().max(1000);
export const reasonBody = z.strictObject({ reason });
export const newRole = z.strictObject({
  userId: z.string(),
  role: platformRole,
  countryCode: countryCode.nullable(),
  reason,
});
export const countryChange = z.strictObject({ status: countryStatus, reason });

const number = z.coerce.number().optional();
export const needsQuery = z.strictObject({
  ...page,
  ...searchFilters.shape,
  distanceKm: number,
  minReward: number,
  publishedDays: number,
  minScore: number,
  remote: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export const placesQuery = z.strictObject({ country: countryCode });
export const profileParam = z.object({ kind: subject.shape.kind, id: z.string() });
export const newSavedSearch = z.strictObject({
  name: z.string().max(200),
  filters: searchFilters,
  alerts: z.boolean(),
});
export const savedSearchChange = z.strictObject({ alerts: z.boolean() });
export const newReview = z.strictObject({ stars: z.number(), body: z.string().max(10_000) });
export const replyBody = z.strictObject({ reply: z.string().max(10_000) });
export const assistantText = z.strictObject({ text: z.string().max(10_000) });
export const disputesQuery = z.strictObject({ ...page, status: disputeStatus.optional() });
export const openQuery = z.strictObject({ ...page, status: openStatus.optional() });
export const removalsQuery = z.strictObject({ ...page, kind: removalKind.optional() });
export const signUpsQuery = z.strictObject({ ...page, status: signUpStatus.optional() });
export const organisationsQuery = z.strictObject({
  ...page,
  status: verificationStatus.optional(),
});
export const newVerification = z.strictObject({
  registrationNumber: z.string().trim().min(1).max(50),
  taxNumber: z.string().trim().min(1).max(50),
});
export const decisionBody = z.strictObject({ isAccepted: z.boolean(), reason });
export const newReport = z.strictObject({
  type: itemType,
  id: z.string(),
  reason: z.enum(REPORT_REASONS),
  details: z.string().max(10_000).nullable().optional(),
});
export const newRemoval = z.strictObject({
  type: itemType,
  id: z.string(),
  kind: removalKind,
  reason,
});
export const erasureBody = z.strictObject({ erasureReason: z.enum(ERASURE_REASONS), reason });
export const newPrivacyRequest = z.strictObject({
  kind: z.enum(['correct', 'delete']),
  details: z.string().max(10_000).nullable().optional(),
});
export const newNetworkException = z.strictObject({
  ip: z.string().max(100),
  countryCode,
  maxAccounts: z.number(),
  reason,
});
export const tokenParam = z.object({ token: z.string().max(100) });
export const linkParam = z.object({ code: z.string().max(100) });

// The core examines the length and the content of each text. These limits only stop large input.
const text = z.string().max(10_000);
const feeInput = z.number().nullable().optional();
export const needInput = z.strictObject({
  organisationId: z.string().nullable().optional(),
  type: needType,
  title: text,
  description: text,
  category: text,
  countryCode,
  placeId: z.string().nullable().optional(),
  city: text.nullable().optional(),
  locality: text.nullable().optional(),
  remote: z.boolean(),
  rewardType,
  acceptedFee: feeInput,
  successFee: feeInput,
  successConditions: text,
  protectionDays: z.number().optional(),
  endsAt: time,
});
export const submitNeed = z.strictObject({ paymentConfirmed: z.literal(true) });
export const newReferral = z.strictObject({
  name: text,
  email: text,
  phoneNumber: text.nullable().optional(),
  note: text.nullable().optional(),
  permissionConfirmed: z.literal(true),
});
export const acceptReferral = z.strictObject({ termsAccepted: z.literal(true) });
export const linkResponse = z.strictObject({
  consent: z.literal(true),
  sharePhone: z.boolean().optional(),
  note: text.nullable().optional(),
});
export const consentInput = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
  decision: consentDecision,
});
export const disputeDecision = z.strictObject({
  decidedFor: z.enum(['requester', 'referrer']),
  reason,
});

export const providerParam = z.object({ provider: z.string().max(30) });
export const testOutcome = z.strictObject({ outcome: z.enum(['paid', 'failed']) });
const priceLevel = z.strictObject({ minPaidUsers: z.int(), planPrice: z.int() });
export const priceLevels = z.strictObject({ levels: z.array(priceLevel).max(20), reason });
export const newWarning = z.strictObject({ reason, isSerious: z.boolean() });
export const creditChange = z.strictObject({ reason, change: z.int() });
export const countrySettings = z.strictObject({
  minPlanPrice: z.int().optional(),
  maxPlanPrice: z.int().optional(),
  providerMinimum: z.int().optional(),
  freeAction: z.boolean().optional(),
  refundRules: z.string().max(4000).optional(),
  invoiceSeller: z.string().max(1000).optional(),
  reason,
});
export const countryPriceOverview = z
  .object({
    countryCode,
    countryName: z.string(),
    currency: z.string(),
    status: countryStatus,
    provider: z.string(),
    planPrice: money.nullable(),
    paidUsers: z.int(),
    income: money,
    minPlanPrice: money,
    maxPlanPrice: money,
    providerMinimum: money,
    freeAction: z.boolean(),
    refundRules: z.string().nullable(),
    invoiceSeller: z.string().nullable(),
    levels: z.array(z.object({ minPaidUsers: z.int(), planPrice: money, isProposed: z.boolean() })),
  })
  .openapi('CountryPriceOverview') satisfies z.ZodType<CountryPriceOverview>;
export const trade = z
  .object({
    kind: z.enum(['referral', 'agent_sale']),
    category: z.string(),
    countryCode,
    currency: z.string(),
    lowest: money,
    highest: money,
    completedOn: z.string(),
  })
  .openapi('Trade') satisfies z.ZodType<Trade>;
export const planCheckout = z.strictObject({ renews: z.boolean().optional() });
export const payoutAccount = z
  .object({
    provider: z.string(),
    status: z.enum(['none', 'waiting', 'ready', 'unavailable']),
  })
  .openapi('PayoutAccount') satisfies z.ZodType<PayoutAccount>;
export const payoutRequest = z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/) });
export const pricesQuery = z.strictObject({ ...page, countryCode: countryCode.optional() });
export const newPrice = z.strictObject({
  countryCode,
  planPrice: z.number(),
  commissionBps: z.number(),
  taxBps: z.number(),
  promotionPrice: z.number().optional(),
  startsAt: time.optional(),
  reason,
});

export const newPartner = z.strictObject({ name: text, website: text, mode: partnerMode });
export const newPartnerApplication = z.strictObject({
  name: text,
  redirectUris: z.array(z.string().max(500)).max(20),
  scopes: z.array(z.enum(PARTNER_SCOPES)),
  hasSecret: z.boolean(),
});
export const newWebhook = z.strictObject({ url: text });
export const partnersQuery = z.strictObject({ ...page, status: partnerStatus.optional() });
const partnerDecision = z.enum(['approve', 'stop']);
export const decidePartner = z.strictObject({ decision: partnerDecision, reason });
export const decideApplication = z.strictObject({ decision: partnerDecision });
export const newShare = z.strictObject({ shareBps: z.number(), reason });
export const applicationParam = z.object({ id, clientId: id });
export const webhookParam = z.object({ id, webhookId: id });
/** The name of the application in OAuth. It is not a UUID. */
export const oauthClientParam = z.object({ clientId: z.string().max(100) });
export const removedConnection = z.object({ clientId: z.string() });

export const sponsoredNeed = z
  .object({ number: z.int().min(1).max(5), need })
  .openapi('SponsoredNeed') satisfies z.ZodType<SponsoredNeed>;
export const promotionCity = z
  .object({ placeId: id, city: z.string(), state: z.string() })
  .openapi('PromotionCity') satisfies z.ZodType<PromotionCity>;
export const promotionPeriods = z
  .object({
    timeZone: z.string(),
    currency: z.string(),
    taxBps: bps,
    items: z.array(
      z.object({
        startsAt: time,
        state: z.enum(['bid', 'buy', 'closed']),
        minimumPrice: money,
        priceStep: money,
        tax: money,
        free: z.int().min(0).max(5),
        ownBid: z.object({ id, amount: money, needId: id }).nullable(),
      }),
    ),
  })
  .openapi('PromotionPeriods') satisfies z.ZodType<PromotionPeriods>;
const promotionPlace = {
  id,
  needId: id,
  needTitle: z.string().nullable(),
  startsAt: time,
  countryCode,
  city: z.string().nullable(),
  currency: z.string(),
};
const position = {
  ...promotionPlace,
  number: z.int().min(1).max(5),
  price: money,
  status: z.enum(['waiting', 'paid', 'ended']),
  isRemoved: z.boolean(),
};
export const ownPromotions = z
  .object({
    bids: z.array(z.object({ ...promotionPlace, amount: money })),
    positions: z.array(z.object({ ...position, payBefore: time })),
    nextCursor: z.string().nullable(),
  })
  .openapi('OwnPromotions') satisfies z.ZodType<OwnPromotions>;
export const adminPromotion = z
  .object({ ...position, userName: z.string().nullable(), canRemove: z.boolean() })
  .openapi('AdminPromotion') satisfies z.ZodType<AdminPromotion>;
export const adminPromotionCity = z
  .object({
    placeId: id,
    countryCode,
    state: z.string(),
    city: z.string(),
    isOpen: z.boolean(),
    publicNeeds: count,
    recentBids: count,
  })
  .openapi('AdminPromotionCity') satisfies z.ZodType<AdminPromotionCity>;
export const currentPromotionsQuery = z.strictObject({ placeId: id.optional() });
export const countryQuery = z.strictObject({ country: countryCode });
export const periodsQuery = z.strictObject({
  country: countryCode,
  placeId: id.optional(),
  from: time.optional(),
});
export const newPurchase = z.strictObject({ needId: id, placeId: id.nullish(), startsAt: time });
export const newBid = newPurchase.extend({ amount: z.number() });

const agentCheck = z.object({
  field: z.string().max(50),
  kind: z.enum(['text', 'number', 'boolean', 'list']),
  min: z.number().optional(),
  max: z.number().optional(),
});
const agentScore = z.object({
  completed: count,
  successful: count,
  score: z.int().min(0).max(100).nullable(),
});
const agentStatus = z.enum(['active', 'stopped']);
const agentTestStatus = z.enum(['none', 'waiting', 'passed', 'failed']);
const agentData = z.record(z.string(), z.unknown());
const agentBase = z.object({
  id,
  name: z.string(),
  description: z.string(),
  organisationId: id.nullable(),
  countryCode,
  endpointUrl: z.string().nullable(),
  status: agentStatus,
  stopReason: z.string().nullable(),
  testStatus: agentTestStatus,
  testedAt: time.nullable(),
  testOutcome: z.string().nullable(),
  score: agentScore,
  createdAt: time,
});
export const agent = agentBase
  .extend({ approvals: count })
  .openapi('Agent') satisfies z.ZodType<Agent>;
const agentRule = z.object({
  id,
  categories: z.array(z.string()),
  orderLimit: money,
  total: money,
  approvalAbove: money,
  reserved: money,
  spent: money,
  currency: z.string(),
  status: z.enum(['waiting', 'active', 'ended']),
  endsAt: time,
  settledAt: time.nullable(),
});
export const fundableAgent = z
  .object({ id, name: z.string(), rule: agentRule.extend({ isOwn: z.boolean() }).nullable() })
  .openapi('FundableAgent') satisfies z.ZodType<FundableAgent>;
export const agentDetails = agentBase
  .extend({
    keys: z.array(z.object({ id, hint: z.string(), lastUsedAt: time.nullable(), createdAt: time })),
    offers: z.array(
      z.object({
        id,
        title: z.string(),
        category: z.string(),
        price: money,
        currency: z.string(),
        timeLimitMinutes: count,
        isActive: z.boolean(),
      }),
    ),
    rules: z.array(agentRule),
  })
  .openapi('AgentDetails') satisfies z.ZodType<AgentDetails>;
export const agentOrder = z
  .object({
    id,
    role: z.enum(['buyer', 'seller']),
    offerTitle: z.string().nullable(),
    otherAgent: z.string(),
    price: money,
    commission: money,
    currency: z.string(),
    status: z.enum([
      'bid',
      'approval',
      'working',
      'passed',
      'failed',
      'refused',
      'cancelled',
      'expired',
    ]),
    reason: z.string().nullable(),
    input: agentData,
    result: agentData.nullable(),
    dueAt: time,
    createdAt: time,
  })
  .openapi('AgentOrder') satisfies z.ZodType<AgentOrder>;
export const agentCall = z
  .object({
    id,
    operation: z.string(),
    result: z.string(),
    milliseconds: count,
    createdAt: time,
  })
  .openapi('AgentCall') satisfies z.ZodType<AgentCall>;
export const agentOffer = z
  .object({
    id,
    agentId: id,
    agentName: z.string(),
    title: z.string(),
    description: z.string(),
    category: z.string(),
    limits: z.string(),
    price: money,
    currency: z.string(),
    timeLimitMinutes: count,
    checks: z.array(agentCheck),
    score: agentScore,
  })
  .openapi('AgentOffer') satisfies z.ZodType<AgentOffer>;
export const agentCredentials = z.object({ id, secret: z.string().nullable() });
export const agentKey = z.object({ id, key: z.string() });
export const agentKeyParam = z.object({ id, keyId: id });
export const agentOffersQuery = z.strictObject({
  ...page,
  country: countryCode.optional(),
  category: z.string().max(60).optional(),
});
export const newAgent = z.strictObject({
  name: text,
  description: text,
  organisationId: id.optional(),
  endpointUrl: z.string().max(500).optional(),
});
export const newAgentOffer = z.strictObject({
  title: text,
  description: text,
  category: text,
  limits: text,
  price: z.number(),
  timeLimitMinutes: z.number(),
  checks: z.array(agentCheck.strict()).max(50),
});
export const newAgentRule = z.strictObject({
  categories: z.array(z.string().max(100)).max(50),
  orderLimit: z.number(),
  total: z.number(),
  approvalAbove: z.number(),
  endsAt: time,
});
export const adminAgent = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    ownerName: z.string().nullable(),
    countryCode,
    isSeller: z.boolean(),
    status: agentStatus,
    stopReason: z.string().nullable(),
    testStatus: agentTestStatus,
    score: agentScore,
    createdAt: time,
    canStop: z.boolean(),
  })
  .openapi('AdminAgent') satisfies z.ZodType<AdminAgent>;
export const adminAgentSale = z
  .object({
    id,
    offerTitle: z.string().nullable(),
    sellerAgent: z.string(),
    buyerAgent: z.string(),
    countryCode,
    price: money,
    commission: money,
    currency: z.string(),
    onHold: z.boolean(),
    endedAt: time.nullable(),
    isInPayout: z.boolean(),
    canHold: z.boolean(),
  })
  .openapi('AdminAgentSale') satisfies z.ZodType<AdminAgentSale>;

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const monthQuery = z.strictObject({ month: month.optional() });
export const newPartnerReport = z.strictObject({
  month,
  lines: z.array(z.strictObject({ reference: z.string().max(60), amount: z.int() })).max(1500),
});
export const newPartnerPayment = z.strictObject({
  email: z.string().max(254),
  reference: z.string().max(60),
  amount: z.int(),
  paidOn: z.iso.date(),
});
export const partnerReport = z
  .object({
    id,
    month: z.string(),
    currency: z.string(),
    payments: z.int(),
    total: money,
    createdAt: time,
  })
  .openapi('PartnerReport') satisfies z.ZodType<PartnerReport>;
export const partnerComparison = z
  .object({
    partnerName: z.string(),
    currency: z.string(),
    month: z.string(),
    reportedAt: time.nullable(),
    recorded: money,
    reported: money,
    equal: z.int(),
    differences: z.array(
      z.object({
        reference: z.string(),
        recorded: money.nullable(),
        reported: money.nullable(),
      }),
    ),
  })
  .openapi('PartnerComparison') satisfies z.ZodType<PartnerComparison>;
export const countryShare = z
  .object({
    requesterCountry: countryCode,
    referrerCountry: countryCode,
    shareBps: z.int(),
    totals: z.array(z.object({ currency: z.string(), income: money, requesterPart: money })),
  })
  .openapi('CountryShare') satisfies z.ZodType<CountryShare>;
export const newCountryShare = z.strictObject({
  requesterCountry: countryCode,
  referrerCountry: countryCode,
  shareBps: z.int().min(0).max(10_000),
  reason,
});

const opportunityStatus = z.enum(['waiting', 'public', 'stopped']);
const opportunityFields = {
  id,
  author: z.object({ id, name: z.string() }),
  countryCode,
  title: z.string(),
  description: z.string(),
  category: z.string(),
  city: z.string().nullable(),
  namesPerson: z.boolean(),
  status: opportunityStatus,
  stoppedBy: z.string().nullable(),
  endsAt: time,
  createdAt: time,
  isAuthor: z.boolean(),
  isHidden: z.boolean(),
  permissions: z.object({ stop: z.boolean(), request: z.boolean() }),
};
export const opportunity = z
  .object(opportunityFields)
  .openapi('Opportunity') satisfies z.ZodType<Opportunity>;
export const opportunityDetails = z
  .object({
    ...opportunityFields,
    requests: z.array(
      z.object({
        id,
        needId: id,
        needTitle: z.string().nullable(),
        status: z.enum(['waiting', 'accepted', 'refused']),
        referralId: id.nullable(),
        createdAt: time,
      }),
    ),
  })
  .openapi('OpportunityDetails') satisfies z.ZodType<OpportunityDetails>;
export const opportunitiesQuery = pageQuery.extend({ countryCode: countryCode.optional() });
export const openNeed = z.object({ id, title: z.string() });
const opportunityPerson = z
  .strictObject({ name: z.string().max(200), email: z.string().max(254) })
  .nullable()
  .optional();
export const newOpportunity = z.strictObject({
  title: text,
  description: text,
  category: text,
  city: text.nullable().optional(),
  endsAt: z.iso.datetime(),
  person: opportunityPerson,
  permissionConfirmed: z.boolean().optional(),
});
export const opportunityRequest = z.strictObject({ needId: z.string() });
export const requestParams = z.object({ id: z.string(), requestId: z.string() });
export const opportunityAnswer = z.strictObject({
  accept: z.boolean(),
  person: opportunityPerson,
  note: text.nullable().optional(),
  permissionConfirmed: z.boolean().optional(),
});
export const answeredRequest = z.object({ referralId: id.nullable() });
export const opportunityConsentView = z
  .object({
    status: opportunityStatus,
    title: z.string(),
    description: z.string(),
    authorName: z.string(),
    maskedEmail: z.string(),
    consentRemoved: z.boolean(),
    endsAt: time,
    actions: z.array(consentDecision),
  })
  .openapi('OpportunityConsentView') satisfies z.ZodType<OpportunityConsentView>;
