/**
 * The typed client and the response types of the HTTP API.
 *
 * This file has no imports. Thus, `apps/web` can use it without server code.
 * The API tests make sure that each response agrees with these types.
 */

export const PLATFORM_ROLES = [
  'moderator',
  'admin',
  'global_superadmin',
  'country_superadmin',
  'country_developer',
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PERMISSIONS = [
  'admin.panel.view',
  'users.read',
  'users.suspend',
  'organisations.read',
  'roles.read',
  'roles.grant',
  'audit.read',
  'countries.read',
  'countries.update',
  'disputes.read',
  'disputes.resolve',
  'payments.read',
  'payments.manage',
  'prices.read',
  'prices.update',
  'assistant.update',
  'moderation.read',
  'moderation.hide',
  'appeals.decide',
  'content.delete',
  'privacy.manage',
  'sign_ups.manage',
  'partners.manage',
  'organisations.verify',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type AuthStrength = 'password' | 'mfa' | 'passkey';
export type UserStatus = 'active' | 'suspended' | 'deleted';
export type CountryStatus = 'draft' | 'active' | 'stopped';
export type OrganisationRole =
  'owner' | 'admin' | 'poster' | 'approver' | 'buyer' | 'finance' | 'viewer';
export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';
export type OrganisationStatus = 'active' | 'suspended' | 'deleted';

/** All times are ISO 8601 strings in UTC. */
export type IsoDateTime = string;

export type Country = {
  code: string;
  name: string;
  currency: string;
  defaultLocale: string;
  timeZone: string;
};

export type AdminCountry = Country & { status: CountryStatus; createdAt: IsoDateTime };

export type RoleGrant = { id: string; role: PlatformRole; countryCode: string | null };

/** `countryCode: null` means all countries. */
export type PermissionGrant = { permission: Permission; countryCode: string | null };

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    phoneNumber: string | null;
    phoneNumberVerified: boolean;
    countryCode: string;
    status: UserStatus;
    twoFactorEnabled: boolean;
    createdAt: IsoDateTime;
    /** The choice of the user, or the time zone of the country. */
    timeZone: string;
  };
  /** The profile photo. Its address is `/api/v1/images/<id>`. */
  imageId: string | null;
  roles: RoleGrant[];
  permissions: PermissionGrant[];
  authStrength: AuthStrength;
  session: {
    id: string;
    createdAt: IsoDateTime;
    expiresAt: IsoDateTime;
    /** After this time, the user must sign in again to add or change a factor. */
    freshUntil: IsoDateTime;
  };
};

export type SessionSummary = {
  id: string;
  current: boolean;
  authStrength: AuthStrength;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
};

export type Organisation = {
  id: string;
  name: string;
  countryCode: string;
  registrationNumber: string | null;
  taxNumber: string | null;
  verificationStatus: VerificationStatus;
  /** Why an administrator refused the check. */
  verificationReason: string | null;
  status: OrganisationStatus;
  /** The role of the signed-in user in this organisation. */
  memberRole: OrganisationRole;
  /** The logo. */
  imageId: string | null;
  createdAt: IsoDateTime;
};

export type Member = {
  id: string;
  userId: string;
  name: string;
  role: OrganisationRole;
  /** For a buyer: the budget and the payments of this month. Only an owner and the buyer see it. */
  monthlyBudget: number | null;
  spent: number | null;
  createdAt: IsoDateTime;
};
/** An open invitation of an organisation. Only its owners see it. */
export type Invitation = {
  id: string;
  email: string;
  role: OrganisationRole;
  expiresAt: IsoDateTime;
};
/** An open invitation for the signed-in user. */
export type MyInvitation = {
  id: string;
  organisationName: string;
  role: OrganisationRole;
  expiresAt: IsoDateTime;
};

export const NEED_TYPES = ['service', 'lead', 'job', 'referral', 'other'] as const;
export type NeedType = (typeof NEED_TYPES)[number];
export const REWARD_TYPES = ['accepted', 'success', 'both'] as const;
export type RewardType = (typeof REWARD_TYPES)[number];
export type NeedStatus = 'draft' | 'pending_approval' | 'published' | 'closed';

export type NeedInput = {
  /** Without this value, the user posts as an individual. */
  organisationId?: string | null | undefined;
  type: NeedType;
  title: string;
  description: string;
  category: string;
  countryCode: string;
  /** A place gives the city. Without a place, `city` is free text. */
  placeId?: string | null | undefined;
  city?: string | null | undefined;
  locality?: string | null | undefined;
  remote: boolean;
  rewardType: RewardType;
  /** Fees are in the smallest unit of the currency, for example paise or cents. */
  acceptedFee?: number | null | undefined;
  successFee?: number | null | undefined;
  successConditions: string;
  protectionDays?: number | undefined;
  endsAt: IsoDateTime;
};

export type Score = {
  completed: number;
  successful: number;
  reviews: number;
  stars: number | null;
  /** From 0 to 100. `null`: less than five results, thus the profile is new. */
  score: number | null;
};
/** One person or one organisation. */
export type Subject = { kind: 'person' | 'organisation'; id: string };
export type Profile = Subject & { name: string; score: Score; imageId: string | null };
export type ImageChange = { imageId: string | null };
/** The logo of a website, before the organisation uses it. */
export type FoundLogo = {
  website: string;
  /** The image as a `data:` address. */
  preview: string;
  /** The DNS record (TXT) that proves the control of the domain. */
  record: { name: string; value: string };
  isProved: boolean;
};

export type Need = {
  id: string;
  organisationId: string | null;
  requester: Subject & { score: Score };
  requesterName: string;
  type: NeedType;
  title: string;
  description: string;
  category: string;
  countryCode: string;
  placeId: string | null;
  state: string | null;
  city: string | null;
  locality: string | null;
  remote: boolean;
  rewardType: RewardType;
  acceptedFee: number | null;
  successFee: number | null;
  currency: string;
  successConditions: string;
  protectionDays: number;
  endsAt: IsoDateTime;
  status: NeedStatus;
  returnReason: string | null;
  /** A moderator hid the need. Only its author and the administrators see it. */
  isHidden: boolean;
  publishedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  isRequester: boolean;
  /** The actions that the signed-in user can do now. */
  permissions: {
    edit: boolean;
    submit: boolean;
    approve: boolean;
    close: boolean;
    refer: boolean;
    promote: boolean;
  };
};

export const REFERRAL_STATUSES = [
  'sent',
  'consented',
  'accepted',
  'in_progress',
  'successful',
  'rejected',
  'expired',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];
export type ReferralParty = 'requester' | 'referrer' | 'candidate' | 'administrator' | 'system';
export const REFERRAL_ACTIONS = [
  'accept',
  'start',
  'succeed',
  'reject',
  'dispute',
  'remove_consent',
] as const;
export type ReferralAction = (typeof REFERRAL_ACTIONS)[number];

export type Dispute = {
  id: string;
  status: 'open' | 'resolved';
  openedAs: ReferralParty;
  reason: string;
  decidedFor: ReferralParty | null;
  decision: string | null;
  createdAt: IsoDateTime;
  decidedAt: IsoDateTime | null;
};

export type Referral = {
  id: string;
  /** The function of the signed-in user in this referral. */
  role: 'candidate' | 'referrer' | 'requester';
  /** A test of a partner. No money moves. */
  isTest: boolean;
  need: { id: string; title: string; requesterName: string };
  referrerName: string;
  status: ReferralStatus;
  source: 'direct' | 'link';
  note: string | null;
  reason: string | null;
  closedBy: ReferralParty | null;
  /** `null` until the signed-in user can see the data. */
  candidate: { name: string; email: string; phoneNumber: string | null } | null;
  dispute: Dispute | null;
  expiresAt: IsoDateTime;
  protectedUntil: IsoDateTime;
  consentedAt: IsoDateTime | null;
  consentRemovedAt: IsoDateTime | null;
  acceptedAt: IsoDateTime | null;
  /** Without a result at this time, a reward for success goes back to the requester. */
  holdEndsAt: IsoDateTime | null;
  statusChangedAt: IsoDateTime;
  createdAt: IsoDateTime;
  /** The first time that the requester saw the contact data. A requester gets `null`. */
  contactSeenAt: IsoDateTime | null;
  actions: ReferralAction[];
};

export type SendReferralInput = {
  name: string;
  email: string;
  phoneNumber?: string | null | undefined;
  note?: string | null | undefined;
  permissionConfirmed: true;
};
export type ReferralLink = { code: string; needId: string };
export type OpenedLink = { need: Need; referrerName: string; canRespond: boolean };
export type RespondInput = {
  consent: true;
  sharePhone?: boolean | undefined;
  note?: string | null | undefined;
};

export type ConsentDecision = 'give' | 'refuse' | 'remove';
/** The page of a referred person. It does not show the data of the person. */
export type ConsentView = {
  status: ReferralStatus;
  need: { title: string; description: string; requesterName: string };
  referrerName: string;
  maskedEmail: string;
  sharesPhone: boolean;
  consentRemoved: boolean;
  expiresAt: IsoDateTime;
  actions: ConsentDecision[];
};

/** A referrer offers an opportunity before a requester asks for it. */
export type Opportunity = {
  id: string;
  author: { id: string; name: string };
  countryCode: string;
  title: string;
  description: string;
  category: string;
  city: string | null;
  /** It is about a person. The person gives consent before it is public. */
  namesPerson: boolean;
  status: 'waiting' | 'public' | 'stopped';
  stoppedBy: string | null;
  endsAt: IsoDateTime;
  createdAt: IsoDateTime;
  isAuthor: boolean;
  isHidden: boolean;
  permissions: { stop: boolean; request: boolean };
};
export type OpportunityRequest = {
  id: string;
  needId: string;
  needTitle: string | null;
  status: 'waiting' | 'accepted' | 'refused';
  referralId: string | null;
  createdAt: IsoDateTime;
};
export type OpportunityDetails = Opportunity & { requests: OpportunityRequest[] };
export type OpportunityInput = {
  title: string;
  description: string;
  category: string;
  city?: string | null;
  endsAt: IsoDateTime;
  person?: { name: string; email: string } | null;
  permissionConfirmed?: boolean;
};
export type OpportunityAnswer = {
  accept: boolean;
  person?: { name: string; email: string } | null;
  note?: string | null;
  permissionConfirmed?: boolean;
};
export type OpportunityConsentView = {
  status: 'waiting' | 'public' | 'stopped';
  title: string;
  description: string;
  authorName: string;
  maskedEmail: string;
  consentRemoved: boolean;
  endsAt: IsoDateTime;
  actions: ConsentDecision[];
};

export type AdminDispute = Dispute & {
  referralId: string;
  referralStatus: ReferralStatus;
  needTitle: string;
  successConditions: string;
  requesterName: string;
  referrerName: string;
  rejectionReason: string | null;
  countryCode: string;
};

/** Amounts are in the smallest unit of the currency. Shares are in basis points: 100 is 1%. */
export type Price = {
  countryCode: string;
  countryName: string;
  currency: string;
  planPrice: number;
  tax: number;
  total: number;
  taxBps: number;
  commissionBps: number;
  /** The refund rules of the country (rule 24.5). */
  refundRules: string | null;
};

export type Plan = {
  /** `grace`: the 3 days after the end. */
  status: 'none' | 'active' | 'grace';
  endsAt: IsoDateTime | null;
  canPay: boolean;
  /** One need or one referral without a plan. `off`: the country does not offer it. */
  freeAction: 'available' | 'used' | 'off';
  /** One credit is one need or one referral without a plan. */
  credits: number;
  price: Price | null;
  /** The automatic renewal that the person permitted. We never charge more than `maxAmount`. */
  renewal: { maxAmount: number; currency: string } | null;
  /** A renewal from this time costs more (rule 23.6). */
  higherPrice: { total: number; from: IsoDateTime } | null;
  /** The provider of the country can renew a plan automatically. */
  canRenew: boolean;
};

export type CreditEntry = {
  id: string;
  change: number;
  /** The text of the administrator. `null`: the person used a credit. */
  reason: string | null;
  needTitle: string | null;
  createdAt: IsoDateTime;
};
export type OwnWarning = {
  id: string;
  reason: string;
  /** The person also lost the free action. */
  isSerious: boolean;
  createdAt: IsoDateTime;
};

/** The browser must open `url` to pay. */
export type Checkout = { paymentId: string; url: string };
export type PaymentKind = 'plan' | 'reward' | 'promotion' | 'agent_budget';
export const PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'expired',
  'refunded',
  'reversed',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** A payment page of the test provider. */
export type TestCheckout = {
  id: string;
  kind: PaymentKind;
  referralId: string | null;
  positionId: string | null;
  ruleId: string | null;
  amount: number;
  tax: number;
  currency: string;
  status: PaymentStatus;
};

type PaymentRow = TestCheckout & {
  countryCode: string;
  /** The part that went back, or that will go back. */
  refunded: number;
  paidAt: IsoDateTime | null;
  createdAt: IsoDateTime;
};
export type Payment = PaymentRow & { needTitle: string | null };
export type Invoice = Payment & {
  /** The country, the year and the number, for example "IN-2027-000012". */
  number: string;
  countryName: string;
  seller: string | null;
  buyerName: string;
  organisationName: string | null;
  organisationTaxNumber: string | null;
};
/** A payment of a member for an organisation. */
export type OrganisationPayment = Payment & { buyerName: string };
export type AdminPayment = PaymentRow & { userName: string | null };

/** The totals of a referrer in one currency, less the commission. */
export type Earnings = {
  currency: string;
  pending: number;
  available: number;
  onHold: number;
  paid: number;
};
export type Reward = {
  id: string;
  referralId: string;
  needTitle: string | null;
  kind: 'accepted' | 'success';
  amount: number;
  commission: number;
  currency: string;
  status: 'held' | 'available' | 'paid' | 'refunded';
  onHold: boolean;
  availableAt: IsoDateTime | null;
  createdAt: IsoDateTime;
};
export type Payout = {
  id: string;
  countryCode: string;
  amount: number;
  currency: string;
  status: 'pending' | 'sent' | 'failed';
  onHold: boolean;
  sentAt: IsoDateTime | null;
  createdAt: IsoDateTime;
};
export type PayoutAccount = {
  provider: string;
  /** `waiting`: the provider needs more data, or examines them. */
  status: 'none' | 'waiting' | 'ready' | 'unavailable';
};
export type AdminPayout = Payout & { userName: string | null };
export type AdminPrice = {
  id: string;
  countryCode: string;
  currency: string;
  planPrice: number;
  commissionBps: number;
  taxBps: number;
  /** The base price of a sponsored position for one hour. */
  promotionPrice: number;
  startsAt: IsoDateTime;
  status: 'proposed' | 'approved' | 'cancelled';
  reason: string;
  proposedByName: string | null;
  approvedByName: string | null;
  createdAt: IsoDateTime;
  canApprove: boolean;
  canCancel: boolean;
};
export type PriceLevel = { minPaidUsers: number; planPrice: number };
export type CountryPriceOverview = {
  countryCode: string;
  countryName: string;
  currency: string;
  status: CountryStatus;
  provider: string;
  /** The current price without tax. `null`: there is no approved price. */
  planPrice: number | null;
  paidUsers: number;
  /** Plans, promotions and commission of the last 365 days, without tax. */
  income: number;
  minPlanPrice: number;
  maxPlanPrice: number;
  providerMinimum: number;
  freeAction: boolean;
  refundRules: string | null;
  /** The company on the invoices: its name, address and tax number. */
  invoiceSeller: string | null;
  levels: (PriceLevel & { isProposed: boolean })[];
};
export type CountrySettingsInput = {
  /** Only a global superadmin can change the three limits. */
  minPlanPrice?: number | undefined;
  maxPlanPrice?: number | undefined;
  providerMinimum?: number | undefined;
  freeAction?: boolean | undefined;
  refundRules?: string | undefined;
  invoiceSeller?: string | undefined;
  reason: string;
};
/** A completed trade without personal data. The amount is a range (rule 21.1.9). */
export type Trade = {
  kind: 'referral' | 'agent_sale';
  category: string;
  countryCode: string;
  currency: string;
  lowest: number;
  highest: number;
  completedOn: string;
};
export type ProposePriceInput = {
  countryCode: string;
  planPrice: number;
  commissionBps: number;
  taxBps: number;
  /** Without this value, the price of a promotion stays the same. */
  promotionPrice?: number | undefined;
  /** Without this value, the price starts immediately after the approval. */
  startsAt?: IsoDateTime | undefined;
  reason: string;
};

/** A promoted need. The number is its position, from 1 to 5. */
export type SponsoredNeed = { number: number; need: Need };
export type PromotionCity = { placeId: string; city: string; state: string };
export type PromotionPeriods = {
  timeZone: string;
  currency: string;
  taxBps: number;
  items: {
    startsAt: IsoDateTime;
    /** `bid`: bids are open. `buy`: a person can buy a free position. */
    state: 'bid' | 'buy' | 'closed';
    minimumPrice: number;
    priceStep: number;
    /** The tax of the minimum price. */
    tax: number;
    free: number;
    ownBid: { id: string; amount: number; needId: string } | null;
  }[];
};
type PromotionPlace = {
  id: string;
  needId: string;
  needTitle: string | null;
  startsAt: IsoDateTime;
  countryCode: string;
  /** `null`: the positions of the country. */
  city: string | null;
  currency: string;
};
type PromotionPosition = PromotionPlace & {
  number: number;
  price: number;
  status: 'waiting' | 'paid' | 'ended';
  /** An administrator removed it. */
  isRemoved: boolean;
};
export type OwnPromotions = {
  bids: (PromotionPlace & { amount: number })[];
  positions: (PromotionPosition & { payBefore: IsoDateTime })[];
  nextCursor: string | null;
};
export type NewPurchase = {
  needId: string;
  placeId?: string | null | undefined;
  startsAt: IsoDateTime;
};
export type AdminPromotion = PromotionPosition & { userName: string | null; canRemove: boolean };
export type AgentCheckKind = 'text' | 'number' | 'boolean' | 'list';
/** One simple rule for a field of the result. The limits are for the length or the number. */
export type AgentCheck = {
  field: string;
  kind: AgentCheckKind;
  min?: number | undefined;
  max?: number | undefined;
};
export type AgentScore = { completed: number; successful: number; score: number | null };
export type AgentTestStatus = 'none' | 'waiting' | 'passed' | 'failed';
type AgentBase = {
  id: string;
  name: string;
  description: string;
  organisationId: string | null;
  countryCode: string;
  endpointUrl: string | null;
  status: 'active' | 'stopped';
  stopReason: string | null;
  testStatus: AgentTestStatus;
  testedAt: IsoDateTime | null;
  testOutcome: string | null;
  score: AgentScore;
  createdAt: IsoDateTime;
};
/** `approvals`: how many orders wait for the owner. */
export type Agent = AgentBase & { approvals: number };
export type AgentRule = {
  id: string;
  categories: string[];
  orderLimit: number;
  total: number;
  approvalAbove: number;
  reserved: number;
  spent: number;
  currency: string;
  status: 'waiting' | 'active' | 'ended';
  endsAt: IsoDateTime;
  settledAt: IsoDateTime | null;
};
/** An active agent of an organisation, with its open limits. */
export type FundableAgent = {
  id: string;
  name: string;
  /** `isOwn`: the actor pays these limits. */
  rule: (AgentRule & { isOwn: boolean }) | null;
};
export type AgentDetails = AgentBase & {
  keys: { id: string; hint: string; lastUsedAt: IsoDateTime | null; createdAt: IsoDateTime }[];
  offers: {
    id: string;
    title: string;
    category: string;
    price: number;
    currency: string;
    timeLimitMinutes: number;
    isActive: boolean;
  }[];
  rules: AgentRule[];
};
export type AgentOrderStatus =
  'bid' | 'approval' | 'working' | 'passed' | 'failed' | 'refused' | 'cancelled' | 'expired';
export type AgentOrder = {
  id: string;
  role: 'buyer' | 'seller';
  offerTitle: string | null;
  otherAgent: string;
  price: number;
  commission: number;
  currency: string;
  status: AgentOrderStatus;
  reason: string | null;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
  dueAt: IsoDateTime;
  createdAt: IsoDateTime;
};
export type AgentCall = {
  id: string;
  operation: string;
  result: string;
  milliseconds: number;
  createdAt: IsoDateTime;
};
export type AgentOffer = {
  id: string;
  agentId: string;
  agentName: string;
  title: string;
  description: string;
  category: string;
  limits: string;
  price: number;
  currency: string;
  timeLimitMinutes: number;
  checks: AgentCheck[];
  score: AgentScore;
};
export type NewAgent = {
  name: string;
  description: string;
  organisationId?: string | undefined;
  /** The A2A address of a seller agent. */
  endpointUrl?: string | undefined;
};
export type NewAgentOffer = {
  title: string;
  description: string;
  category: string;
  limits: string;
  price: number;
  timeLimitMinutes: number;
  checks: AgentCheck[];
};
export type NewAgentRule = {
  categories: string[];
  orderLimit: number;
  total: number;
  approvalAbove: number;
  endsAt: IsoDateTime;
};
export type AdminAgent = {
  id: string;
  name: string;
  description: string;
  ownerName: string | null;
  countryCode: string;
  isSeller: boolean;
  status: 'active' | 'stopped';
  stopReason: string | null;
  testStatus: AgentTestStatus;
  score: AgentScore;
  createdAt: IsoDateTime;
  canStop: boolean;
};
export type AdminAgentSale = {
  id: string;
  offerTitle: string | null;
  sellerAgent: string;
  buyerAgent: string;
  countryCode: string;
  price: number;
  commission: number;
  currency: string;
  onHold: boolean;
  endedAt: IsoDateTime | null;
  isInPayout: boolean;
  canHold: boolean;
};
export type AdminPromotionCity = PromotionCity & {
  countryCode: string;
  isOpen: boolean;
  publicNeeds: number;
  /** The bids for the last 7 days. */
  recentBids: number;
};

/** A section is `null` if the actor does not have the permission for it. */
export type AdminOverview = {
  users: { total: number; active: number; suspended: number } | null;
  organisations: { total: number; verified: number } | null;
  roles: { active: number } | null;
  countries: { total: number; active: number } | null;
};

/** A report of a partner about the payments that it collected in one month. */
export type PartnerReport = {
  id: string;
  month: string;
  currency: string;
  payments: number;
  total: number;
  createdAt: IsoDateTime;
};
export type PartnerComparison = {
  partnerName: string;
  currency: string;
  month: string;
  /** `null`: the partner sent no report for this month. */
  reportedAt: IsoDateTime | null;
  recorded: number;
  reported: number;
  /** The number of payments that agree. */
  equal: number;
  differences: { reference: string; recorded: number | null; reported: number | null }[];
};
export type PartnerPaymentInput = {
  email: string;
  reference: string;
  amount: number;
  /** For example "2027-01-15". */
  paidOn: string;
};
/** The income of referrals between two countries. The share is the part of the requester country. */
export type CountryShare = {
  requesterCountry: string;
  referrerCountry: string;
  shareBps: number;
  totals: { currency: string; income: number; requesterPart: number }[];
};
export type AdminCountryCheck = {
  id: string;
  userId: string;
  userName: string | null;
  countryCode: string;
  source: 'phone' | 'payment';
  /** `ZZ`: a different country that the platform does not know. */
  foundCountry: string;
  canMove: boolean;
  decision: 'keep' | 'move' | null;
  reason: string | null;
  createdAt: IsoDateTime;
};
export type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phoneNumberVerified: boolean;
  countryCode: string;
  status: UserStatus;
  twoFactorEnabled: boolean;
  /** Only the roles that the actor can read. */
  roles: RoleGrant[];
  createdAt: IsoDateTime;
};

export type AdminRole = {
  id: string;
  /** Name and email are `null` if the user is outside the scope of the actor. */
  user: { id: string; name: string | null; email: string | null };
  role: PlatformRole;
  countryCode: string | null;
  grantedBy: string | null;
  createdAt: IsoDateTime;
};

export const AUDIT_ACTIONS = [
  'user.signed_up',
  'user.signed_in_strong',
  'user.suspended',
  'user.warned',
  'user.country_checked',
  'user.credits_changed',
  'user.restored',
  'role.granted',
  'role.revoked',
  'country.updated',
  'organisation.created',
  'organisation.member_invited',
  'organisation.invitation_cancelled',
  'organisation.member_joined',
  'organisation.role_changed',
  'organisation.member_removed',
  'organisation.budget_changed',
  'organisation.logo_changed',
  'organisation.check_requested',
  'organisation.verified',
  'organisation.rejected',
  'admin.bootstrapped',
  'need.submitted',
  'need.published',
  'need.returned',
  'need.closed',
  'referral.sent',
  'referral.consented',
  'referral.consent_removed',
  'referral.accepted',
  'referral.started',
  'referral.succeeded',
  'referral.rejected',
  'referral.expired',
  'dispute.opened',
  'dispute.resolved',
  'review.created',
  'review.appealed',
  'payment.refunded',
  'payment.recorded',
  'country.share_changed',
  'payment.reversed',
  'plan.renewal_accepted',
  'plan.renewal_stopped',
  'payout.account_opened',
  'payout.requested',
  'payout.held',
  'payout.released',
  'country.settings_changed',
  'price.levels_changed',
  'price.proposed',
  'price.approved',
  'price.cancelled',
  'assistant.updated',
  'reward.held',
  'reward.released',
  'item.hidden',
  'item.deleted',
  'item.restored',
  'report.dismissed',
  'removal.appealed',
  'appeal.resolved',
  'review.appeal_resolved',
  'erasure.requested',
  'erasure.approved',
  'item.erased',
  'privacy.exported',
  'privacy.requested',
  'privacy.resolved',
  'sign_up.approved',
  'sign_up.refused',
  'network.exception_added',
  'network.exception_removed',
  'partner.requested',
  'partner.approved',
  'partner.stopped',
  'partner.client_requested',
  'partner.client_approved',
  'partner.client_stopped',
  'partner.share_proposed',
  'partner.share_approved',
  'partner.share_cancelled',
  'partner.webhook_added',
  'partner.webhook_stopped',
  'partner.test_user_added',
  'promotion.bid',
  'promotion.bid_cancelled',
  'promotion.bought',
  'promotion.removed',
  'promotion.city_changed',
  'agent.created',
  'agent.stopped',
  'agent.key_added',
  'agent.key_revoked',
  'agent.test_requested',
  'agent.offer_added',
  'agent.offer_stopped',
  'agent.rule_added',
  'agent.rule_ended',
  'agent.order_approved',
  'agent.order_refused',
  'agent.order_held',
  'agent.order_released',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEvent = {
  id: string;
  occurredAt: IsoDateTime;
  /** A `candidate` is a referred person without an account. */
  actorType: 'user' | 'system' | 'candidate';
  actorUserId: string | null;
  /** `null` if the user is outside the scope of the actor. */
  actorName: string | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  countryCode: string | null;
  requestId: string | null;
  metadata: Record<string, string | number | boolean | null>;
};

export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'STRONG_FACTOR_REQUIRED'
  | 'UNTRUSTED_ORIGIN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LAST_SUPERADMIN'
  | 'PLAN_REQUIRED'
  | 'PAYLOAD_TOO_LARGE'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_ERROR'
  | 'OVERLOADED'
  | 'NETWORK_ERROR';

export type ApiSuccess<T> = { data: T; nextCursor?: string };
export type ApiFailure = {
  error: { code: ApiErrorCode; message: string; requestId: string };
};

export type PageQuery = { cursor?: string | undefined; limit?: number | undefined };
export type ListUsersQuery = PageQuery & {
  query?: string | undefined;
  country?: string | undefined;
  status?: UserStatus | undefined;
};
export type SearchFilters = {
  words?: string | undefined;
  type?: NeedType | undefined;
  category?: string | undefined;
  country?: string | undefined;
  state?: string | undefined;
  city?: string | undefined;
  locality?: string | undefined;
  /** The center of a search with `distanceKm`. */
  placeId?: string | undefined;
  distanceKm?: number | undefined;
  remote?: boolean | undefined;
  /** In the smallest unit of the currency of `country`. */
  minReward?: number | undefined;
  publishedDays?: number | undefined;
  /** From 1 to 100. */
  minScore?: number | undefined;
};
export type ListNeedsQuery = PageQuery & SearchFilters;
export type Place = {
  id: string;
  countryCode: string;
  state: string;
  city: string;
  timeZone: string;
};
export type SavedSearch = {
  id: string;
  name: string;
  filters: SearchFilters;
  /** True: an email tells the person about each new need. */
  alerts: boolean;
  createdAt: IsoDateTime;
};

export type Review = {
  id: string;
  stars: number;
  body: string;
  reply: string | null;
  repliedAt: IsoDateTime | null;
  writtenBy: 'referrer' | 'requester';
  /** The state of the appeal of the signed-in user. */
  appeal: 'open' | 'resolved' | null;
  createdAt: IsoDateTime;
  permissions: { reply: boolean; appeal: boolean };
};
export type ReferralReviews = {
  items: Review[];
  canReview: boolean;
  referrer: Subject & { score: Score };
};

export const AI_PROVIDERS = ['anthropic', 'openai', 'groq', 'azure', 'bedrock', 'custom'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
/** A proposal of the assistant. The person changes it and saves it. */
export type DraftProposal = {
  type: NeedType;
  title: string;
  description: string;
  category: string;
  remote: boolean;
  successConditions: string;
};
export type AssistantInput = {
  provider: AiProvider;
  model: string;
  /** Only for `azure`, `bedrock` and `custom`. */
  endpoint: string | null;
  isEnabled: boolean;
};
export type AssistantSettings = {
  /** The providers that have a key on the server. */
  providers: AiProvider[];
  current: (AssistantInput & { updatedByName: string | null; createdAt: IsoDateTime }) | null;
};
export const ITEM_TYPES = [
  'need',
  'review',
  'user',
  'organisation',
  'opportunity',
  'agent',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export const REPORT_REASONS = [
  'spam',
  'false_information',
  'illegal',
  'hateful',
  'no_consent',
  'fraud',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const ERASURE_REASONS = ['time', 'privacy', 'illegal'] as const;
export type ErasureReason = (typeof ERASURE_REASONS)[number];
export type RemovalKind = 'hidden' | 'deleted';
export type ReportInput = {
  type: ItemType;
  id: string;
  reason: ReportReason;
  details?: string | null | undefined;
};
type Item = {
  type: ItemType;
  itemId: string;
  /** The title or the name. `null`: you cannot see it. */
  label: string | null;
};
type Decided = {
  status: 'open' | 'resolved';
  isAccepted: boolean | null;
  decision: string | null;
};
export type DecisionInput = { isAccepted: boolean; reason: string };
/** A hidden or deleted item of the signed-in user. */
export type OwnRemoval = Item & {
  id: string;
  kind: RemovalKind;
  reason: string;
  appealStatus: 'open' | 'resolved' | null;
  appealDecision: string | null;
  createdAt: IsoDateTime;
};
export type AdminReport = Item &
  Decided & {
    id: string;
    countryCode: string;
    reason: ReportReason;
    details: string | null;
    createdAt: IsoDateTime;
  };
export type AdminRemoval = Item & {
  id: string;
  countryCode: string;
  kind: RemovalKind;
  reason: string;
  /** `null`: nobody asked for the erasure. */
  erasureReason: ErasureReason | null;
  isErasureApproved: boolean;
  requestedByMe: boolean;
  erasedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
};
export type AdminAppeal = Item &
  Decided & {
    id: string;
    countryCode: string;
    kind: RemovalKind;
    removalReason: string;
    reason: string;
    canDecide: boolean;
    createdAt: IsoDateTime;
  };
export type AdminReviewAppeal = Decided & {
  id: string;
  reviewId: string;
  stars: number;
  body: string;
  reply: string | null;
  countryCode: string;
  reason: string;
  createdAt: IsoDateTime;
};
export type PrivacyRequest = Decided & {
  id: string;
  kind: 'correct' | 'delete';
  details: string | null;
  createdAt: IsoDateTime;
};
export type AdminPrivacyRequest = PrivacyRequest & {
  userId: string;
  userName: string | null;
  countryCode: string;
};
export type SignUpStatus = 'approved' | 'waiting' | 'refused';
export type AdminSignUp = {
  id: string;
  userId: string;
  userName: string;
  countryCode: string;
  network: 'clear' | 'blocked' | 'unknown';
  status: SignUpStatus;
  /** The number of accounts from the same network. */
  sameNetwork: number;
  createdAt: IsoDateTime;
};
export type AdminOrganisation = {
  id: string;
  name: string;
  countryCode: string;
  registrationNumber: string | null;
  taxNumber: string | null;
  verificationStatus: VerificationStatus;
  verificationReason: string | null;
  /** The administrator is a member, and thus cannot decide. */
  isOwn: boolean;
  createdAt: IsoDateTime;
};
export type NetworkExceptionInput = {
  ip: string;
  countryCode: string;
  maxAccounts: number;
  reason: string;
};
export type NetworkException = {
  id: string;
  countryCode: string;
  maxAccounts: number;
  reason: string;
  createdAt: IsoDateTime;
};
export const PARTNER_SCOPES = [
  'needs:read',
  'needs:write',
  'referrals:read',
  'referrals:write',
  'earnings:read',
] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];
export const PARTNER_STATUSES = ['waiting', 'active', 'stopped'] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];
export type PartnerMode = 'live' | 'test';
export type Partner = {
  id: string;
  name: string;
  website: string;
  countryCode: string;
  mode: PartnerMode;
  status: PartnerStatus;
  /** The reason of the administrator. */
  decision: string | null;
  createdAt: IsoDateTime;
};
export type PartnerApplication = {
  id: string;
  name: string;
  redirectUris: string[];
  scopes: string[];
  hasSecret: boolean;
  status: PartnerStatus;
  createdAt: IsoDateTime;
};
export type PartnerDetails = Partner & {
  clients: (PartnerApplication & { clientId: string })[];
  webhooks: { id: string; url: string; status: 'active' | 'stopped'; createdAt: IsoDateTime }[];
  /** The part of the platform commission, in 1/100 of one percent. */
  shareBps: number;
  earnings: { currency: string; pending: number; earned: number }[];
};
export type NewPartner = { name: string; website: string; mode: PartnerMode };
export type NewPartnerApplication = {
  name: string;
  redirectUris: string[];
  scopes: PartnerScope[];
  hasSecret: boolean;
};
/** The page shows the secret one time. */
export type PartnerCredentials = { id: string; clientId: string; clientSecret: string | null };
export type WebhookDelivery = {
  id: string;
  eventId: string;
  url: string;
  referralId: string;
  referralStatus: ReferralStatus;
  status: 'pending' | 'sent' | 'failed';
  attempts: number;
  nextAttemptAt: IsoDateTime;
  result: string | null;
  createdAt: IsoDateTime;
};
export type PartnerCall = {
  id: string;
  clientId: string;
  channel: 'api' | 'mcp';
  operation: string;
  result: string;
  milliseconds: number;
  createdAt: IsoDateTime;
};
export type TestUser = { id: string; name: string; email: string; password: string };
/** An application that can act for the person. */
export type Connection = {
  clientId: string;
  clientName: string;
  partnerName: string;
  scopes: string[];
  createdAt: IsoDateTime;
};
/** The data of the consent page. */
export type OAuthClient = {
  clientName: string;
  partnerName: string;
  website: string;
  mode: PartnerMode;
  canConnect: boolean;
};
export type AdminPartner = Partner & {
  ownerName: string | null;
  /** `false`: the partner belongs to this administrator. */
  canDecide: boolean;
  clients: PartnerApplication[];
  shareBps: number;
  proposals: {
    id: string;
    shareBps: number;
    reason: string;
    createdAt: IsoDateTime;
    canApprove: boolean;
  }[];
};
export type PartnerDecision = 'approve' | 'stop';

export type HeldReward = {
  id: string;
  userName: string | null;
  needTitle: string;
  kind: Reward['kind'];
  countryCode: string;
  amount: number;
  currency: string;
  status: Reward['status'];
  paymentStatus: Payment['status'];
  createdAt: IsoDateTime;
};
type OpenQuery = PageQuery & { status?: 'open' | 'resolved' | undefined };
export type ListDisputesQuery = PageQuery & { status?: Dispute['status'] | undefined };
export type ListAuditQuery = PageQuery & {
  action?: AuditAction | undefined;
  actor?: string | undefined;
};
export type CreateOrganisationInput = {
  name: string;
  countryCode: string;
  registrationNumber?: string | undefined;
  taxNumber?: string | undefined;
};
export type GrantRoleInput = {
  userId: string;
  role: PlatformRole;
  countryCode: string | null;
  reason: string;
};

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly requestId: string | null;

  constructor(status: number, code: ApiErrorCode, message: string, requestId: string | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type ApiClientOptions = {
  /** Use '' in the browser. On the server, use the address of the API. */
  baseUrl?: string;
  /** On the server, use this to forward the `cookie` header. */
  headers?: Record<string, string> | (() => Promise<Record<string, string>>);
  fetch?: typeof globalThis.fetch;
};

type RequestOptions = {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** The content of an image. */
  file?: Blob;
  signal?: AbortSignal | undefined;
};

export function createApiClient(options: ApiClientOptions = {}) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function request<T>(
    method: string,
    path: string,
    { query, body, file, signal }: RequestOptions = {},
  ): Promise<ApiSuccess<T>> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const search = params.size > 0 ? `?${params}` : '';
    const extra =
      typeof options.headers === 'function' ? await options.headers() : (options.headers ?? {});
    const headers: Record<string, string> = { accept: 'application/json', ...extra };
    const init: RequestInit = { method, headers, credentials: 'include', cache: 'no-store' };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (file) {
      headers['content-type'] = file.type || 'application/octet-stream';
      init.body = file;
    }
    if (signal) init.signal = signal;

    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl ?? ''}/api/v1${path}${search}`, init);
    } catch (cause) {
      if (signal?.aborted) throw cause;
      throw new ApiError(0, 'NETWORK_ERROR', 'The server did not respond.', null);
    }
    const payload = (await response.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
    if (response.ok && payload && 'data' in payload) return payload;
    if (payload && 'error' in payload) {
      const { code, message, requestId } = payload.error;
      throw new ApiError(response.status, code, message, requestId);
    }
    throw new ApiError(
      response.status,
      'INTERNAL_ERROR',
      'The server sent an incorrect response.',
      response.headers.get('x-request-id'),
    );
  }

  const id = encodeURIComponent;

  return {
    countries: () => request<Country[]>('GET', '/countries'),
    me: () => request<Me>('GET', '/me'),
    /** `null` selects the time zone of the country. */
    setTimeZone: (timeZone: string | null) =>
      request<{ timeZone: string | null }>('PUT', '/me/time-zone', { body: { timeZone } }),
    sessions: {
      list: () => request<SessionSummary[]>('GET', '/me/sessions'),
      revoke: (sessionId: string) =>
        request<{ id: string }>('DELETE', `/me/sessions/${id(sessionId)}`),
    },
    connections: {
      list: () => request<Connection[]>('GET', '/me/connections'),
      remove: (clientId: string) =>
        request<{ clientId: string }>('DELETE', `/me/connections/${id(clientId)}`),
      describe: (clientId: string) =>
        request<OAuthClient>('GET', `/me/oauth-clients/${id(clientId)}`),
    },
    partners: {
      list: () => request<Partner[]>('GET', '/partners'),
      get: (partnerId: string) => request<PartnerDetails>('GET', `/partners/${id(partnerId)}`),
      request: (body: NewPartner) => request<{ id: string }>('POST', '/partners', { body }),
      addClient: (partnerId: string, body: NewPartnerApplication) =>
        request<PartnerCredentials>('POST', `/partners/${id(partnerId)}/clients`, { body }),
      stopClient: (partnerId: string, clientId: string) =>
        request<{ id: string }>('POST', `/partners/${id(partnerId)}/clients/${id(clientId)}/stop`),
      addWebhook: (partnerId: string, url: string) =>
        request<{ id: string; secret: string }>('POST', `/partners/${id(partnerId)}/webhooks`, {
          body: { url },
        }),
      stopWebhook: (partnerId: string, webhookId: string) =>
        request<{ id: string }>(
          'POST',
          `/partners/${id(partnerId)}/webhooks/${id(webhookId)}/stop`,
        ),
      deliveries: (partnerId: string, query: PageQuery = {}) =>
        request<WebhookDelivery[]>('GET', `/partners/${id(partnerId)}/deliveries`, { query }),
      calls: (partnerId: string, query: PageQuery = {}) =>
        request<PartnerCall[]>('GET', `/partners/${id(partnerId)}/calls`, { query }),
      reports: (partnerId: string) =>
        request<PartnerReport[]>('GET', `/partners/${id(partnerId)}/reports`),
      sendReport: (
        partnerId: string,
        body: { month: string; lines: { reference: string; amount: number }[] },
      ) => request<{ id: string }>('POST', `/partners/${id(partnerId)}/reports`, { body }),
      addTestUser: (partnerId: string) =>
        request<TestUser>('POST', `/partners/${id(partnerId)}/test-users`),
    },
    organisations: {
      list: (query: PageQuery = {}) => request<Organisation[]>('GET', '/organisations', { query }),
      get: (organisationId: string) =>
        request<Organisation>('GET', `/organisations/${id(organisationId)}`),
      setLogo: (organisationId: string, file: Blob) =>
        request<ImageChange>('PUT', `/organisations/${id(organisationId)}/logo`, { file }),
      removeLogo: (organisationId: string) =>
        request<ImageChange>('DELETE', `/organisations/${id(organisationId)}/logo`),
      findLogo: (organisationId: string, website: string) =>
        request<FoundLogo>('POST', `/organisations/${id(organisationId)}/logo/find`, {
          body: { website },
        }),
      /** `website` needs the DNS record of `findLogo`. */
      copyLogo: (organisationId: string, kind: 'image' | 'website', address: string) =>
        request<ImageChange>('POST', `/organisations/${id(organisationId)}/logo/copy`, {
          body: { kind, address },
        }),
      create: (body: CreateOrganisationInput) =>
        request<Organisation>('POST', '/organisations', { body }),
      requestVerification: (
        organisationId: string,
        body: { registrationNumber: string; taxNumber: string },
      ) =>
        request<Organisation>('POST', `/organisations/${id(organisationId)}/verification`, {
          body,
        }),
      members: (organisationId: string) =>
        request<Member[]>('GET', `/organisations/${id(organisationId)}/members`),
      changeRole: (organisationId: string, memberId: string, role: OrganisationRole) =>
        request<{ id: string }>(
          'PATCH',
          `/organisations/${id(organisationId)}/members/${id(memberId)}`,
          { body: { role } },
        ),
      /** `null` removes the budget. Then the buyer cannot spend. */
      setBudget: (organisationId: string, memberId: string, monthlyBudget: number | null) =>
        request<{ id: string }>(
          'PUT',
          `/organisations/${id(organisationId)}/members/${id(memberId)}/budget`,
          { body: { monthlyBudget } },
        ),
      /** The agents whose limits a buyer can pay. */
      agents: (organisationId: string) =>
        request<FundableAgent[]>('GET', `/organisations/${id(organisationId)}/agents`),
      /** Only for an owner and a finance member. */
      payments: (organisationId: string, query: PageQuery = {}) =>
        request<OrganisationPayment[]>('GET', `/organisations/${id(organisationId)}/payments`, {
          query,
        }),
      invoice: (organisationId: string, paymentId: string) =>
        request<Invoice>('GET', `/organisations/${id(organisationId)}/payments/${id(paymentId)}`),
      removeMember: (organisationId: string, memberId: string) =>
        request<{ id: string }>(
          'DELETE',
          `/organisations/${id(organisationId)}/members/${id(memberId)}`,
        ),
      invitations: (organisationId: string) =>
        request<Invitation[]>('GET', `/organisations/${id(organisationId)}/invitations`),
      invite: (organisationId: string, body: { email: string; role: OrganisationRole }) =>
        request<Invitation>('POST', `/organisations/${id(organisationId)}/invitations`, { body }),
      cancelInvitation: (organisationId: string, invitationId: string) =>
        request<{ id: string }>(
          'DELETE',
          `/organisations/${id(organisationId)}/invitations/${id(invitationId)}`,
        ),
      myInvitations: () => request<MyInvitation[]>('GET', '/me/invitations'),
      answerInvitation: (invitationId: string, accept: boolean) =>
        request<{ id: string }>('POST', `/me/invitations/${id(invitationId)}/answer`, {
          body: { accept },
        }),
    },
    /** The cities of a country. Public data. */
    places: (country: string) => request<Place[]>('GET', '/places', { query: { country } }),
    searches: {
      list: () => request<SavedSearch[]>('GET', '/me/searches'),
      create: (body: { name: string; filters: SearchFilters; alerts: boolean }) =>
        request<SavedSearch>('POST', '/me/searches', { body }),
      setAlerts: (searchId: string, alerts: boolean) =>
        request<SavedSearch>('PATCH', `/me/searches/${id(searchId)}`, { body: { alerts } }),
      remove: (searchId: string) =>
        request<{ id: string }>('DELETE', `/me/searches/${id(searchId)}`),
    },
    reviews: {
      forReferral: (referralId: string) =>
        request<ReferralReviews>('GET', `/referrals/${id(referralId)}/reviews`),
      create: (referralId: string, body: { stars: number; body: string }) =>
        request<Review>('POST', `/referrals/${id(referralId)}/reviews`, { body }),
      reply: (reviewId: string, reply: string) =>
        request<Review>('POST', `/reviews/${id(reviewId)}/reply`, { body: { reply } }),
      /** Asks an administrator to examine the review. */
      appeal: (reviewId: string, reason: string) =>
        request<Review>('POST', `/reviews/${id(reviewId)}/appeal`, { body: { reason } }),
    },
    photo: {
      set: (file: Blob) => request<ImageChange>('PUT', '/me/photo', { file }),
      remove: () => request<ImageChange>('DELETE', '/me/photo'),
    },
    profiles: {
      get: (subject: Subject) =>
        request<Profile>('GET', `/profiles/${subject.kind}/${id(subject.id)}`),
      reviews: (subject: Subject, query: PageQuery = {}) =>
        request<Review[]>('GET', `/profiles/${subject.kind}/${id(subject.id)}/reviews`, { query }),
    },
    reports: {
      create: (body: ReportInput) => request<{ id: string }>('POST', '/reports', { body }),
    },
    warnings: () => request<OwnWarning[]>('GET', '/me/warnings'),
    credits: (query: PageQuery = {}) => request<CreditEntry[]>('GET', '/me/credits', { query }),
    removals: {
      list: (query: PageQuery = {}) => request<OwnRemoval[]>('GET', '/me/removals', { query }),
      appeal: (removalId: string, reason: string) =>
        request<{ id: string }>('POST', `/me/removals/${id(removalId)}/appeal`, {
          body: { reason },
        }),
    },
    privacy: {
      /** All data that the platform has about the signed-in user. */
      exportData: () => request<Record<string, unknown>>('POST', '/me/data-export'),
      list: () => request<PrivacyRequest[]>('GET', '/me/privacy-requests'),
      request: (body: { kind: PrivacyRequest['kind']; details?: string | null | undefined }) =>
        request<PrivacyRequest>('POST', '/me/privacy-requests', { body }),
    },
    assistant: {
      status: () => request<{ available: boolean }>('GET', '/assistant'),
      draft: (text: string) =>
        request<DraftProposal>('POST', '/assistant/draft', { body: { text } }),
      /** Changes a normal question into filters. */
      question: (text: string) =>
        request<SearchFilters>('POST', '/assistant/question', { body: { text } }),
    },
    needs: {
      list: (query: ListNeedsQuery = {}) => request<Need[]>('GET', '/needs', { query }),
      mine: (query: PageQuery = {}) => request<Need[]>('GET', '/me/needs', { query }),
      /** Public needs with almost the same text. */
      similar: (needId: string) => request<Need[]>('GET', `/needs/${id(needId)}/similar`),
      /** Public opportunities that the requester can ask for with this need. */
      opportunities: (needId: string) =>
        request<Opportunity[]>('GET', `/needs/${id(needId)}/opportunities`),
      get: (needId: string) => request<Need>('GET', `/needs/${id(needId)}`),
      create: (body: NeedInput) => request<Need>('POST', '/needs', { body }),
      update: (needId: string, body: NeedInput) =>
        request<Need>('PUT', `/needs/${id(needId)}`, { body }),
      /** The call states that the requester will pay the reward (rule 2.13). */
      submit: (needId: string) =>
        request<Need>('POST', `/needs/${id(needId)}/submit`, { body: { paymentConfirmed: true } }),
      approve: (needId: string) => request<Need>('POST', `/needs/${id(needId)}/approve`),
      returnToDraft: (needId: string, reason: string) =>
        request<Need>('POST', `/needs/${id(needId)}/return`, { body: { reason } }),
      close: (needId: string) => request<Need>('POST', `/needs/${id(needId)}/close`),
      /** Gives the link of the signed-in referrer. The first call makes it. */
      link: (needId: string) => request<ReferralLink>('POST', `/needs/${id(needId)}/link`),
      refer: (needId: string, body: SendReferralInput) =>
        request<Referral>('POST', `/needs/${id(needId)}/referrals`, { body }),
      referrals: (needId: string, query: PageQuery = {}) =>
        request<Referral[]>('GET', `/needs/${id(needId)}/referrals`, { query }),
    },
    referrals: {
      list: (query: PageQuery = {}) => request<Referral[]>('GET', '/me/referrals', { query }),
      get: (referralId: string) => request<Referral>('GET', `/referrals/${id(referralId)}`),
      /**
       * The call states that the requester accepts the terms (rule 7.1). The state changes when
       * the payment arrives.
       */
      accept: (referralId: string) =>
        request<Checkout>('POST', `/referrals/${id(referralId)}/accept`, {
          body: { termsAccepted: true },
        }),
      start: (referralId: string) =>
        request<Referral>('POST', `/referrals/${id(referralId)}/start`),
      succeed: (referralId: string) =>
        request<Referral>('POST', `/referrals/${id(referralId)}/succeed`),
      reject: (referralId: string, reason: string) =>
        request<Referral>('POST', `/referrals/${id(referralId)}/reject`, { body: { reason } }),
      dispute: (referralId: string, reason: string) =>
        request<Referral>('POST', `/referrals/${id(referralId)}/dispute`, { body: { reason } }),
      removeConsent: (referralId: string) =>
        request<Referral>('POST', `/referrals/${id(referralId)}/remove-consent`),
    },
    /** Public data. */
    prices: () => request<Price[]>('GET', '/prices'),
    plan: {
      get: () => request<Plan>('GET', '/me/plan'),
      /** `renews`: the person permits a charge each year, until the person stops it. */
      checkout: ({ renews = false }: { renews?: boolean } = {}) =>
        request<Checkout>('POST', '/me/plan/checkout', { body: { renews } }),
      stopRenewal: () => request<{ id: string }>('POST', '/me/plan/stop-renewal'),
    },
    trades: (query: PageQuery & { countryCode?: string | undefined } = {}) =>
      request<Trade[]>('GET', '/trades', { query }),
    promotions: {
      /** The sponsored needs of this hour in the country of the user, or in one city. */
      current: (query: { placeId?: string | undefined } = {}) =>
        request<SponsoredNeed[]>('GET', '/promotions/current', { query }),
      cities: (country: string) =>
        request<PromotionCity[]>('GET', '/promotions/cities', { query: { country } }),
      periods: (query: {
        country: string;
        placeId?: string | undefined;
        from?: IsoDateTime | undefined;
      }) => request<PromotionPeriods>('GET', '/promotions/periods', { query }),
      mine: (query: PageQuery = {}) => request<OwnPromotions>('GET', '/me/promotions', { query }),
      bid: (body: NewPurchase & { amount: number }) =>
        request<{ id: string }>('POST', '/promotions/bids', { body }),
      cancelBid: (bidId: string) =>
        request<{ id: string }>('POST', `/promotions/bids/${id(bidId)}/cancel`),
      buy: (body: NewPurchase) => request<Checkout>('POST', '/promotions/purchases', { body }),
      checkout: (positionId: string) =>
        request<Checkout>('POST', `/promotions/${id(positionId)}/checkout`),
    },
    agents: {
      list: (query: PageQuery = {}) => request<Agent[]>('GET', '/me/agents', { query }),
      get: (agentId: string) => request<AgentDetails>('GET', `/me/agents/${id(agentId)}`),
      /** The secret signs the messages to a seller agent. It shows one time. */
      create: (body: NewAgent) =>
        request<{ id: string; secret: string | null }>('POST', '/me/agents', { body }),
      test: (agentId: string) => request<{ id: string }>('POST', `/me/agents/${id(agentId)}/test`),
      stop: (agentId: string) => request<{ id: string }>('POST', `/me/agents/${id(agentId)}/stop`),
      /** The key shows one time. */
      addKey: (agentId: string) =>
        request<{ id: string; key: string }>('POST', `/me/agents/${id(agentId)}/keys`),
      removeKey: (agentId: string, keyId: string) =>
        request<{ id: string }>('POST', `/me/agents/${id(agentId)}/keys/${id(keyId)}/remove`),
      addOffer: (agentId: string, body: NewAgentOffer) =>
        request<{ id: string }>('POST', `/me/agents/${id(agentId)}/offers`, { body }),
      stopOffer: (offerId: string) =>
        request<{ id: string }>('POST', `/me/agent-offers/${id(offerId)}/stop`),
      /** Saves the limits, and opens the payment of the total. */
      addRule: (agentId: string, body: NewAgentRule) =>
        request<Checkout>('POST', `/me/agents/${id(agentId)}/rules`, { body }),
      payRule: (ruleId: string) =>
        request<Checkout>('POST', `/me/agent-rules/${id(ruleId)}/checkout`),
      stopRule: (ruleId: string) =>
        request<{ id: string }>('POST', `/me/agent-rules/${id(ruleId)}/stop`),
      orders: (agentId: string, query: PageQuery = {}) =>
        request<AgentOrder[]>('GET', `/me/agents/${id(agentId)}/orders`, { query }),
      decideOrder: (orderId: string, decision: 'approve' | 'refuse') =>
        request<{ id: string }>('POST', `/me/agent-orders/${id(orderId)}/${decision}`),
      calls: (agentId: string, query: PageQuery = {}) =>
        request<AgentCall[]>('GET', `/me/agents/${id(agentId)}/calls`, { query }),
      /** The active offers of all sellers in one country. */
      offers: (
        query: PageQuery & { country?: string | undefined; category?: string | undefined } = {},
      ) => request<AgentOffer[]>('GET', '/agent-offers', { query }),
    },
    payments: {
      list: (query: PageQuery = {}) => request<Payment[]>('GET', '/me/payments', { query }),
      invoice: (paymentId: string) => request<Invoice>('GET', `/me/payments/${id(paymentId)}`),
    },
    earnings: {
      get: () => request<Earnings[]>('GET', '/me/earnings'),
      rewards: (query: PageQuery = {}) => request<Reward[]>('GET', '/me/rewards', { query }),
      payouts: (query: PageQuery = {}) => request<Payout[]>('GET', '/me/payouts', { query }),
      payoutAccounts: () => request<PayoutAccount[]>('GET', '/me/payout-accounts'),
      /** The browser must open `url`. The person writes the bank data there. */
      openPayoutAccount: (provider: string) =>
        request<{ url: string }>('POST', `/me/payout-accounts/${id(provider)}/open`),
      /** Asks for all available rewards in one currency. */
      requestPayout: (currency: string) =>
        request<Payout[]>('POST', '/me/payouts', { body: { currency } }),
    },
    /** Only with the test provider. */
    testCheckout: {
      get: (paymentId: string) => request<TestCheckout>('GET', `/test-checkout/${id(paymentId)}`),
      complete: (paymentId: string, outcome: 'paid' | 'failed') =>
        request<TestCheckout>('POST', `/test-checkout/${id(paymentId)}`, { body: { outcome } }),
    },
    links: {
      get: (code: string) => request<OpenedLink>('GET', `/links/${id(code)}`),
      respond: (code: string, body: RespondInput) =>
        request<Referral>('POST', `/links/${id(code)}/respond`, { body }),
    },
    /** These calls need no session. The token comes from the email. */
    opportunities: {
      list: (query: PageQuery & { countryCode?: string | undefined } = {}) =>
        request<Opportunity[]>('GET', '/opportunities', { query }),
      mine: (query: PageQuery = {}) =>
        request<Opportunity[]>('GET', '/me/opportunities', { query }),
      openNeeds: () => request<{ id: string; title: string }[]>('GET', '/me/open-needs'),
      get: (opportunityId: string) =>
        request<OpportunityDetails>('GET', `/opportunities/${id(opportunityId)}`),
      create: (body: OpportunityInput) => request<Opportunity>('POST', '/opportunities', { body }),
      stop: (opportunityId: string) =>
        request<{ id: string }>('POST', `/opportunities/${id(opportunityId)}/stop`),
      request: (opportunityId: string, needId: string) =>
        request<{ id: string }>('POST', `/opportunities/${id(opportunityId)}/requests`, {
          body: { needId },
        }),
      answer: (opportunityId: string, requestId: string, body: OpportunityAnswer) =>
        request<{ referralId: string | null }>(
          'POST',
          `/opportunities/${id(opportunityId)}/requests/${id(requestId)}/answer`,
          { body },
        ),
    },
    opportunityConsent: {
      get: (token: string) =>
        request<OpportunityConsentView>('GET', `/opportunity-consent/${id(token)}`),
      requestCode: (token: string) =>
        request<{ maskedEmail: string }>('POST', `/opportunity-consent/${id(token)}/code`),
      decide: (token: string, body: { code: string; decision: ConsentDecision }) =>
        request<OpportunityConsentView>('POST', `/opportunity-consent/${id(token)}`, { body }),
    },
    consent: {
      get: (token: string) => request<ConsentView>('GET', `/consent/${id(token)}`),
      requestCode: (token: string) =>
        request<{ maskedEmail: string }>('POST', `/consent/${id(token)}/code`),
      decide: (token: string, body: { code: string; decision: ConsentDecision }) =>
        request<ConsentView>('POST', `/consent/${id(token)}`, { body }),
    },
    admin: {
      assistant: {
        get: () => request<AssistantSettings>('GET', '/admin/assistant'),
        update: (body: AssistantInput) =>
          request<AssistantSettings>('PUT', '/admin/assistant', { body }),
      },
      disputes: {
        list: (query: ListDisputesQuery = {}) =>
          request<AdminDispute[]>('GET', '/admin/disputes', { query }),
        resolve: (
          disputeId: string,
          body: { decidedFor: 'requester' | 'referrer'; reason: string },
        ) => request<AdminDispute>('POST', `/admin/disputes/${id(disputeId)}/resolve`, { body }),
      },
      reports: {
        list: (query: OpenQuery = {}) => request<AdminReport[]>('GET', '/admin/reports', { query }),
        dismiss: (reportId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/reports/${id(reportId)}/dismiss`, {
            body: { reason },
          }),
      },
      removals: {
        list: (query: PageQuery & { kind?: RemovalKind | undefined } = {}) =>
          request<AdminRemoval[]>('GET', '/admin/removals', { query }),
        create: (body: { type: ItemType; id: string; kind: RemovalKind; reason: string }) =>
          request<{ id: string }>('POST', '/admin/removals', { body }),
        restore: (removalId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/removals/${id(removalId)}/restore`, {
            body: { reason },
          }),
        requestErasure: (
          removalId: string,
          body: { erasureReason: ErasureReason; reason: string },
        ) => request<{ id: string }>('POST', `/admin/removals/${id(removalId)}/erasure`, { body }),
        approveErasure: (removalId: string) =>
          request<{ id: string }>('POST', `/admin/removals/${id(removalId)}/erasure/approve`),
      },
      appeals: {
        list: (query: OpenQuery = {}) => request<AdminAppeal[]>('GET', '/admin/appeals', { query }),
        resolve: (appealId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/appeals/${id(appealId)}/resolve`, { body }),
      },
      reviewAppeals: {
        list: (query: OpenQuery = {}) =>
          request<AdminReviewAppeal[]>('GET', '/admin/review-appeals', { query }),
        resolve: (appealId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/review-appeals/${id(appealId)}/resolve`, {
            body,
          }),
      },
      privacyRequests: {
        list: (query: OpenQuery = {}) =>
          request<AdminPrivacyRequest[]>('GET', '/admin/privacy-requests', { query }),
        resolve: (requestId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/privacy-requests/${id(requestId)}/resolve`, {
            body,
          }),
      },
      organisations: {
        list: (query: PageQuery & { status?: VerificationStatus | undefined } = {}) =>
          request<AdminOrganisation[]>('GET', '/admin/organisations', { query }),
        resolve: (organisationId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/organisations/${id(organisationId)}/resolve`, {
            body,
          }),
      },
      signUps: {
        list: (query: PageQuery & { status?: SignUpStatus | undefined } = {}) =>
          request<AdminSignUp[]>('GET', '/admin/sign-ups', { query }),
        resolve: (signUpId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/sign-ups/${id(signUpId)}/resolve`, { body }),
      },
      partners: {
        list: (query: PageQuery & { status?: PartnerStatus | undefined } = {}) =>
          request<AdminPartner[]>('GET', '/admin/partners', { query }),
        decide: (partnerId: string, body: { decision: PartnerDecision; reason: string }) =>
          request<{ id: string }>('POST', `/admin/partners/${id(partnerId)}/decide`, { body }),
        recordPayment: (partnerId: string, body: PartnerPaymentInput) =>
          request<{ id: string }>('POST', `/admin/partners/${id(partnerId)}/payments`, { body }),
        compare: (partnerId: string, month: string) =>
          request<PartnerComparison>('GET', `/admin/partners/${id(partnerId)}/comparison`, {
            query: { month },
          }),
        decideClient: (clientId: string, decision: PartnerDecision) =>
          request<{ id: string }>('POST', `/admin/partner-clients/${id(clientId)}/decide`, {
            body: { decision },
          }),
        proposeShare: (partnerId: string, body: { shareBps: number; reason: string }) =>
          request<{ id: string }>('POST', `/admin/partners/${id(partnerId)}/shares`, { body }),
        approveShare: (shareId: string) =>
          request<{ id: string }>('POST', `/admin/partner-shares/${id(shareId)}/approve`),
        cancelShare: (shareId: string) =>
          request<{ id: string }>('POST', `/admin/partner-shares/${id(shareId)}/cancel`),
      },
      networkExceptions: {
        list: () => request<NetworkException[]>('GET', '/admin/network-exceptions'),
        add: (body: NetworkExceptionInput) =>
          request<{ id: string }>('POST', '/admin/network-exceptions', { body }),
        remove: (exceptionId: string) =>
          request<{ id: string }>('DELETE', `/admin/network-exceptions/${id(exceptionId)}`),
      },
      rewards: {
        held: (query: PageQuery = {}) =>
          request<HeldReward[]>('GET', '/admin/rewards/held', { query }),
        hold: (rewardId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/rewards/${id(rewardId)}/hold`, {
            body: { reason },
          }),
        release: (rewardId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/rewards/${id(rewardId)}/release`, {
            body: { reason },
          }),
      },
      payments: {
        list: (query: PageQuery = {}) =>
          request<AdminPayment[]>('GET', '/admin/payments', { query }),
        refund: (paymentId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/payments/${id(paymentId)}/refund`, {
            body: { reason },
          }),
      },
      payouts: {
        list: (query: PageQuery = {}) => request<AdminPayout[]>('GET', '/admin/payouts', { query }),
        hold: (payoutId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/payouts/${id(payoutId)}/hold`, {
            body: { reason },
          }),
        release: (payoutId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/payouts/${id(payoutId)}/release`, {
            body: { reason },
          }),
      },
      prices: {
        list: (query: PageQuery & { countryCode?: string | undefined } = {}) =>
          request<AdminPrice[]>('GET', '/admin/prices', { query }),
        overview: () => request<CountryPriceOverview[]>('GET', '/admin/prices/overview'),
        setLevels: (code: string, levels: PriceLevel[], reason: string) =>
          request<{ code: string }>('PUT', `/admin/countries/${id(code)}/price-levels`, {
            body: { levels, reason },
          }),
        setCountry: (code: string, body: CountrySettingsInput) =>
          request<{ code: string }>('PUT', `/admin/countries/${id(code)}/settings`, { body }),
        propose: (body: ProposePriceInput) =>
          request<{ id: string }>('POST', '/admin/prices', { body }),
        approve: (priceId: string) =>
          request<{ id: string }>('POST', `/admin/prices/${id(priceId)}/approve`),
        cancel: (priceId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/prices/${id(priceId)}/cancel`, {
            body: { reason },
          }),
      },
      promotions: {
        list: (query: PageQuery = {}) =>
          request<AdminPromotion[]>('GET', '/admin/promotions', { query }),
        remove: (positionId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/promotions/${id(positionId)}/remove`, {
            body: { reason },
          }),
        cities: () => request<AdminPromotionCity[]>('GET', '/admin/promotion-cities'),
        setCity: (placeId: string, isOpen: boolean, reason: string) =>
          request<{ id: string }>(
            'POST',
            `/admin/promotion-cities/${id(placeId)}/${isOpen ? 'open' : 'close'}`,
            { body: { reason } },
          ),
      },
      agents: {
        list: (query: PageQuery = {}) => request<AdminAgent[]>('GET', '/admin/agents', { query }),
        stop: (agentId: string, reason: string) =>
          request<{ id: string }>('POST', `/admin/agents/${id(agentId)}/stop`, {
            body: { reason },
          }),
        sales: (query: PageQuery = {}) =>
          request<AdminAgentSale[]>('GET', '/admin/agent-sales', { query }),
        hold: (orderId: string, isHeld: boolean, reason: string) =>
          request<{ id: string }>(
            'POST',
            `/admin/agent-sales/${id(orderId)}/${isHeld ? 'hold' : 'release'}`,
            { body: { reason } },
          ),
      },
      overview: () => request<AdminOverview>('GET', '/admin/overview'),
      users: {
        list: (query: ListUsersQuery = {}, signal?: AbortSignal) =>
          request<AdminUser[]>('GET', '/admin/users', { query, signal }),
        warn: (userId: string, reason: string, isSerious: boolean) =>
          request<{ id: string }>('POST', `/admin/users/${id(userId)}/warn`, {
            body: { reason, isSerious },
          }),
        /** A negative number removes credits. */
        changeCredits: (userId: string, change: number, reason: string) =>
          request<{ credits: number }>('POST', `/admin/users/${id(userId)}/credits`, {
            body: { reason, change },
          }),
        suspend: (userId: string, reason: string) =>
          request<AdminUser>('POST', `/admin/users/${id(userId)}/suspend`, { body: { reason } }),
        restore: (userId: string, reason: string) =>
          request<AdminUser>('POST', `/admin/users/${id(userId)}/restore`, { body: { reason } }),
      },
      roles: {
        list: (query: PageQuery = {}) => request<AdminRole[]>('GET', '/admin/roles', { query }),
        grant: (body: GrantRoleInput) => request<AdminRole>('POST', '/admin/roles', { body }),
        revoke: (roleId: string, reason: string) =>
          request<{ id: string }>('DELETE', `/admin/roles/${id(roleId)}`, { body: { reason } }),
      },
      audit: {
        list: (query: ListAuditQuery = {}) =>
          request<AuditEvent[]>('GET', '/admin/audit', { query }),
      },
      countryShares: {
        list: () => request<CountryShare[]>('GET', '/admin/country-shares'),
        set: (body: {
          requesterCountry: string;
          referrerCountry: string;
          shareBps: number;
          reason: string;
        }) => request<{ id: string }>('POST', '/admin/country-shares', { body }),
      },
      countryChecks: {
        list: (query: PageQuery & { status?: 'open' | 'resolved' | undefined } = {}) =>
          request<AdminCountryCheck[]>('GET', '/admin/country-checks', { query }),
        /** `isAccepted`: the account moves to the country that the check found. */
        resolve: (checkId: string, body: DecisionInput) =>
          request<{ id: string }>('POST', `/admin/country-checks/${id(checkId)}/resolve`, { body }),
      },
      countries: {
        list: () => request<AdminCountry[]>('GET', '/admin/countries'),
        update: (code: string, body: { status: CountryStatus; reason: string }) =>
          request<AdminCountry>('PATCH', `/admin/countries/${id(code)}`, { body }),
      },
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
