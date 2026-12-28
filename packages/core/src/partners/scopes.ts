/** The rights that a person can give to a partner (rule 10.11). */
export const PARTNER_SCOPES = [
  'needs:read',
  'needs:write',
  'referrals:read',
  'referrals:write',
  'earnings:read',
] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];
