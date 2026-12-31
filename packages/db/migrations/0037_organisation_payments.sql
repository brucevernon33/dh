-- The payments of an organisation for its owners and its finance members (rules 4.5, 4.8 and 7.6).
-- The function examines the role. Thus, the policies of the payments, the needs and the users do
-- not change. A checkout that nobody completed is not in the result.
CREATE FUNCTION app.organisation_payments(
    p_organisation_id uuid, p_payment_id uuid, p_before uuid, p_limit integer)
  RETURNS TABLE (id uuid, kind text, referral_id uuid, position_id uuid, rule_id uuid,
    country_code text, amount bigint, tax bigint, refunded bigint, currency text, status text,
    paid_at timestamptz, created_at timestamptz, need_title text, buyer_name text,
    country_name text, year integer, number integer, seller text, organisation_name text,
    organisation_tax_number text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.id, p.kind::text, p.referral_id, p.position_id, p.rule_id, p.country_code, p.amount,
    p.tax, coalesce((SELECT sum(f.amount) FROM public.refunds f
      WHERE f.payment_id = p.id AND f.status <> 'failed'), 0)::bigint,
    p.currency, p.status::text, p.paid_at, p.created_at, n.title, u.name, c.name, i.year, i.number,
    i.seller, o.name, o.tax_number
  FROM public.payments p
    JOIN public.organisations o ON o.id = p.organisation_id
    JOIN public.users u ON u.id = p.user_id
    JOIN public.countries c ON c.code = p.country_code
    JOIN public.invoices i ON i.payment_id = p.id
    LEFT JOIN public.referrals r ON r.id = p.referral_id
    LEFT JOIN public.needs n ON n.id = r.need_id
  WHERE p.organisation_id = p_organisation_id AND p.paid_at IS NOT NULL
    AND app.partner_id() IS NULL
    AND app.has_organisation_role(p_organisation_id, ARRAY['owner', 'finance'])
    AND (p_payment_id IS NULL OR p.id = p_payment_id)
    AND (p_before IS NULL OR p.id < p_before)
  ORDER BY p.id DESC
  LIMIT p_limit
$$;
REVOKE ALL ON FUNCTION app.organisation_payments(uuid, uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.organisation_payments(uuid, uuid, uuid, integer) TO dh_app;
