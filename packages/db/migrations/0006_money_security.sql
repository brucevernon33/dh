-- Row-level security, triggers and grants for prices, plans, payments and the ledger.
-- docs/architecture/step-3-money.md explains the rules.

-- ---------------------------------------------------------------------------
-- Functions that must see more than the actor. Each one returns one small fact.
-- ---------------------------------------------------------------------------

-- A plan operates for 3 more days after its end (rule 21.5.3).
CREATE FUNCTION app.has_plan(p_user_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.user_id = p_user_id AND s.stopped_at IS NULL
      AND s.starts_at <= now() AND s.ends_at + interval '3 days' > now())
$$;

-- A plan, or the free action for this need (rules 21.1.7 and 21.6).
CREATE FUNCTION app.can_publish(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.has_plan(app.user_id())
    OR EXISTS (SELECT 1 FROM public.free_actions f WHERE f.need_id = p_need_id)
$$;

CREATE FUNCTION app.can_use_free_action(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n JOIN public.countries c ON c.code = n.country_code
    WHERE n.id = p_need_id AND n.status = 'draft' AND c.free_action_enabled
      AND app.is_requester(n.id))
$$;

CREATE FUNCTION app.referral_is_paid(p_referral_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.referral_id = p_referral_id AND p.kind = 'reward' AND p.status = 'paid')
$$;

CREATE FUNCTION app.is_referral_requester(p_referral_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.id = p_referral_id AND app.is_requester(r.need_id))
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.check_referral_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  v_candidate boolean := coalesce(OLD.consent_key = app.consent_key(), false)
    OR coalesce(OLD.candidate_user_id = app.user_id(), false);
  v_requester boolean := app.context() = 'actor' AND NOT v_candidate
    AND app.is_requester(OLD.need_id);
  v_admin boolean := app.context() = 'actor' AND app.is_admin_of(OLD.country_code)
    AND NEW.closed_by IS NOT DISTINCT FROM 'administrator';
  v_active boolean := OLD.status IN ('consented', 'accepted', 'in_progress');
  v_permitted boolean;
BEGIN
  -- Only the candidate controls the consent (rule 10.12).
  IF (OLD.consented_at IS DISTINCT FROM NEW.consented_at
      OR OLD.consent_removed_at IS DISTINCT FROM NEW.consent_removed_at) AND NOT v_candidate THEN
    RAISE EXCEPTION 'only the candidate can change the consent'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;
  v_permitted := CASE NEW.status
    WHEN 'consented' THEN v_candidate AND OLD.status = 'sent'
    WHEN 'expired' THEN app.context() = 'system' AND OLD.status IN ('sent', 'consented')
    -- The payment comes first, then the platform releases the candidate data (rule 7.3).
    WHEN 'accepted' THEN app.context() = 'system' AND OLD.status = 'consented'
      AND OLD.consent_removed_at IS NULL AND app.referral_is_paid(OLD.id)
    WHEN 'in_progress' THEN v_requester AND OLD.status = 'accepted'
    WHEN 'successful' THEN (v_requester AND OLD.status IN ('accepted', 'in_progress'))
      OR (v_admin AND OLD.status IN ('accepted', 'in_progress', 'rejected'))
    WHEN 'rejected' THEN (v_requester AND v_active)
      OR (v_candidate AND (v_active OR OLD.status = 'sent'))
      OR (v_admin AND OLD.status IN ('accepted', 'in_progress', 'successful'))
    ELSE false END;
  IF NOT v_permitted THEN
    RAISE EXCEPTION 'a referral cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION app.check_need_plan() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT app.can_publish(NEW.id) THEN
    RAISE EXCEPTION 'a plan is necessary to publish a need' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER needs_check_plan
  BEFORE UPDATE ON needs
  FOR EACH ROW WHEN (OLD.status = 'draft' AND NEW.status IN ('pending_approval', 'published'))
  EXECUTE FUNCTION app.check_need_plan();

-- Only a global superadmin changes the limits (rule 22.6).
CREATE FUNCTION app.check_country_limits() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user = 'dh_app' AND NOT app.is_global_admin() THEN
    RAISE EXCEPTION 'only a global superadmin can change the price limits'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER countries_check_limits
  BEFORE UPDATE ON countries
  FOR EACH ROW WHEN (OLD.min_plan_price IS DISTINCT FROM NEW.min_plan_price
    OR OLD.max_plan_price IS DISTINCT FROM NEW.max_plan_price
    OR OLD.provider_minimum IS DISTINCT FROM NEW.provider_minimum)
  EXECUTE FUNCTION app.check_country_limits();

CREATE FUNCTION app.check_price() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status <> 'cancelled' AND NOT EXISTS (
    SELECT 1 FROM public.countries c
    WHERE c.code = NEW.country_code
      AND NEW.plan_price BETWEEN greatest(c.min_plan_price, c.provider_minimum) AND c.max_plan_price)
  THEN
    RAISE EXCEPTION 'the price is not between the limits' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER country_prices_check
  BEFORE INSERT OR UPDATE ON country_prices
  FOR EACH ROW EXECUTE FUNCTION app.check_price();

-- The trigger operates at the end of the transaction, when all entries are there.
CREATE FUNCTION app.check_ledger_balance() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ledger_entries e
    WHERE e.transaction_id = NEW.transaction_id
    GROUP BY e.currency HAVING sum(e.amount) <> 0)
  THEN
    RAISE EXCEPTION 'the ledger transaction does not add to zero' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER ledger_entries_balance
  AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.check_ledger_balance();
CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION app.refuse_change();
CREATE TRIGGER ledger_entries_no_truncate
  BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION app.refuse_change();

-- ---------------------------------------------------------------------------
-- Row-level security. Only the system context writes money.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['country_prices', 'payments', 'provider_events', 'subscriptions',
    'free_actions', 'payouts', 'rewards', 'refunds', 'ledger_entries']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO dh_app', v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
  END LOOP;
  -- A person reads their own rows. An administrator reads the rows of their countries.
  FOREACH v_table IN ARRAY ARRAY['payments', 'subscriptions', 'payouts', 'rewards', 'refunds'] LOOP
    EXECUTE format($policy$CREATE POLICY actor_read ON public.%I FOR SELECT TO dh_app
      USING ((SELECT app.user_id()) IS NOT NULL
        AND (user_id = (SELECT app.user_id()) OR (SELECT app.is_global_admin())
          OR country_code = ANY ((SELECT app.admin_countries())::text[])))$policy$, v_table);
  END LOOP;
END
$$;

GRANT UPDATE (status, approved_by) ON country_prices TO dh_app;
GRANT UPDATE (status, provider_ref, checkout_url, expires_at, paid_at) ON payments TO dh_app;
GRANT UPDATE (stopped_at, reminded_at) ON subscriptions TO dh_app;
GRANT UPDATE (status, on_hold, provider_ref, sent_at) ON payouts TO dh_app;
GRANT UPDATE (status, on_hold, payout_id, available_at) ON rewards TO dh_app;
GRANT UPDATE (status, provider_ref, sent_at) ON refunds TO dh_app;
GRANT UPDATE (min_plan_price, max_plan_price, provider_minimum, free_action_enabled)
  ON countries TO dh_app;

-- An approved price is public. The start page shows it without a sign-in (rule 21.1.4).
CREATE POLICY public_read ON country_prices FOR SELECT TO dh_app USING (status = 'approved');
CREATE POLICY admin_read ON country_prices FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
CREATE POLICY requester_read ON rewards FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL AND app.is_referral_requester(referral_id));
CREATE POLICY admin_read ON ledger_entries FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
CREATE POLICY actor_read ON free_actions FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id()));
CREATE POLICY actor_insert ON free_actions FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND app.can_use_free_action(need_id));

-- A plan is necessary to send a referral and to share a link (rules 21.1.7 and 21.2.1).
DROP POLICY referrer_insert ON referrals;
CREATE POLICY referrer_insert ON referrals FOR INSERT TO dh_app
  WITH CHECK (source = 'direct' AND status = 'sent' AND referrer_id = (SELECT app.user_id())
    AND candidate_user_id IS NULL AND consented_at IS NULL AND app.need_is_open(need_id)
    AND app.has_plan((SELECT app.user_id())));
DROP POLICY actor_insert ON referral_links;
CREATE POLICY actor_insert ON referral_links FOR INSERT TO dh_app
  WITH CHECK (referrer_id = (SELECT app.user_id()) AND app.need_is_open(need_id)
    AND app.has_plan((SELECT app.user_id())));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.has_plan(uuid), app.can_publish(uuid), app.can_use_free_action(uuid),
  app.referral_is_paid(uuid), app.is_referral_requester(uuid)
TO dh_app;
