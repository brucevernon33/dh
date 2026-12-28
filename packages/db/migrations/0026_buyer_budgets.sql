ALTER TABLE "organisation_members" ADD COLUMN "monthly_budget" bigint;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_organisation_idx" ON "payments" USING btree ("organisation_id","user_id") WHERE "payments"."organisation_id" is not null;--> statement-breakpoint
ALTER TABLE "organisation_members" ADD CONSTRAINT "organisation_members_budget" CHECK ("organisation_members"."monthly_budget" is null or ("organisation_members"."role" = 'buyer' and "organisation_members"."monthly_budget" >= 0));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- The monthly budget of a buyer (rule 4.7)
-- ---------------------------------------------------------------------------

-- The payments of one person for one organisation in the current month of its country, less the
-- refunds. A checkout that is open counts, so many checkouts cannot be more than the budget.
CREATE FUNCTION app.spent_this_month(p_organisation_id uuid, p_user_id uuid) RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(sum(p.amount - coalesce((SELECT sum(r.amount) FROM public.refunds r
      WHERE r.payment_id = p.id AND r.status <> 'failed'), 0)), 0)::bigint
  FROM public.payments p
    JOIN public.organisations o ON o.id = p.organisation_id
    JOIN public.countries c ON c.code = o.country_code
  WHERE p.organisation_id = p_organisation_id AND p.user_id = p_user_id
    AND (p.status IN ('paid', 'refunded') OR (p.status = 'pending' AND p.expires_at > now()))
    AND coalesce(p.paid_at, p.created_at)
      >= date_trunc('month', now() AT TIME ZONE c.time_zone) AT TIME ZONE c.time_zone
$$;

-- Only an owner and the buyer see the budget.
CREATE FUNCTION app.member_budget(p_member_id uuid)
  RETURNS TABLE (monthly_budget bigint, spent bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT m.monthly_budget, app.spent_this_month(m.organisation_id, m.user_id)
  FROM public.organisation_members m
  WHERE m.id = p_member_id AND m.role = 'buyer' AND m.removed_at IS NULL
    AND (m.user_id = app.user_id() OR app.has_organisation_role(m.organisation_id, ARRAY['owner']))
$$;

-- Sets the organisation of a payment, and refuses a payment above the budget of a buyer. The lock
-- of the member puts two payments in sequence.
CREATE FUNCTION app.check_buyer_budget() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_budget bigint;
  v_currency text;
BEGIN
  NEW.organisation_id := CASE
    WHEN NEW.referral_id IS NOT NULL THEN (SELECT n.organisation_id FROM public.referrals r
      JOIN public.needs n ON n.id = r.need_id WHERE r.id = NEW.referral_id)
    WHEN NEW.position_id IS NOT NULL THEN (SELECT n.organisation_id
      FROM public.promotion_positions p JOIN public.needs n ON n.id = p.need_id
      WHERE p.id = NEW.position_id)
    WHEN NEW.rule_id IS NOT NULL THEN (SELECT a.organisation_id FROM public.agent_rules r
      JOIN public.agents a ON a.id = r.agent_id WHERE r.id = NEW.rule_id)
    END;
  IF NEW.organisation_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(m.monthly_budget, 0) INTO v_budget FROM public.organisation_members m
    WHERE m.organisation_id = NEW.organisation_id AND m.user_id = NEW.user_id
      AND m.role = 'buyer' AND m.removed_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  SELECT c.currency INTO v_currency FROM public.organisations o
    JOIN public.countries c ON c.code = o.country_code WHERE o.id = NEW.organisation_id;
  IF NEW.currency <> v_currency
    OR app.spent_this_month(NEW.organisation_id, NEW.user_id) + NEW.amount > v_budget
  THEN
    RAISE EXCEPTION 'the payment is above the budget of the buyer'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_budget';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payments_check_budget BEFORE INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION app.check_buyer_budget();

-- The policy `owner_update` permits this change only for an owner.
GRANT UPDATE (monthly_budget) ON organisation_members TO dh_app;

-- A buyer sees the needs and referrals of the organisation, because the buyer pays for them.
CREATE OR REPLACE FUNCTION app.is_requester(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id
      AND CASE WHEN n.organisation_id IS NULL THEN n.author_id = app.user_id()
        ELSE app.has_organisation_role(n.organisation_id,
          ARRAY['owner', 'admin', 'poster', 'approver', 'buyer']) END)
$$;
ALTER POLICY actor_read ON needs
  USING ((SELECT app.user_id()) IS NOT NULL
    AND ((status = 'published' AND hidden_at IS NULL
        AND test_partner_id IS NOT DISTINCT FROM (SELECT app.test_partner_id()))
      OR (organisation_id IS NULL AND author_id = (SELECT app.user_id()))
      OR (organisation_id IS NOT NULL AND app.has_organisation_role(organisation_id,
        ARRAY['owner', 'admin', 'poster', 'approver', 'buyer']))
      OR (SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_referral_party(id)));
-- But a buyer does not change a need.
ALTER POLICY requester_update ON needs
  USING (app.is_requester(id) AND (organisation_id IS NULL
    OR NOT app.has_organisation_role(organisation_id, ARRAY['buyer'])))
  WITH CHECK (app.is_requester(id) AND (organisation_id IS NULL
    OR NOT app.has_organisation_role(organisation_id, ARRAY['buyer'])));

-- A buyer pays the limits of an agent of the organisation, but does not control the agent.
CREATE FUNCTION app.funds_agent(p_agent_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.controls_agent(p_agent_id) OR (app.partner_id() IS NULL AND EXISTS (
    SELECT 1 FROM public.agents a WHERE a.id = p_agent_id AND a.organisation_id IS NOT NULL
      AND app.has_organisation_role(a.organisation_id, ARRAY['buyer'])))
$$;
CREATE POLICY buyer_read ON agents FOR SELECT TO dh_app USING (app.funds_agent(id));
CREATE POLICY buyer_read ON agent_rules FOR SELECT TO dh_app USING (app.funds_agent(agent_id));

REVOKE ALL ON FUNCTION app.spent_this_month(uuid, uuid), app.member_budget(uuid),
  app.check_buyer_budget(), app.funds_agent(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_budget(uuid), app.funds_agent(uuid) TO dh_app;
