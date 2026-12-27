-- Row-level security and rules for partners, their OAuth clients, webhooks and test data.
-- docs/architecture/step-6-partners.md explains the rules.

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['partners', 'partner_shares', 'partner_clients', 'webhooks',
    'webhook_deliveries', 'idempotency_keys', 'partner_calls', 'jwks', 'oauth_clients',
    'oauth_resources', 'oauth_client_resources', 'oauth_refresh_tokens', 'oauth_access_tokens',
    'oauth_consents', 'oauth_client_assertions']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
  END LOOP;
  -- The OAuth tables contain secrets. Only the identity context can use them.
  FOREACH v_table IN ARRAY ARRAY['jwks', 'oauth_clients', 'oauth_resources',
    'oauth_client_resources', 'oauth_refresh_tokens', 'oauth_access_tokens', 'oauth_consents',
    'oauth_client_assertions']
  LOOP
    EXECUTE format($policy$CREATE POLICY identity_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'identity')
      WITH CHECK ((SELECT app.context()) = 'identity')$policy$, v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO dh_app', v_table);
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['partners', 'partner_shares', 'webhooks'] LOOP
    EXECUTE format($policy$CREATE POLICY system_read ON public.%I FOR SELECT TO dh_app
      USING ((SELECT app.context()) = 'system')$policy$, v_table);
  END LOOP;
  -- Each request with a token examines the state of the partner and its client.
  FOREACH v_table IN ARRAY ARRAY['partners', 'partner_clients'] LOOP
    EXECUTE format($policy$CREATE POLICY identity_read ON public.%I FOR SELECT TO dh_app
      USING ((SELECT app.context()) = 'identity')$policy$, v_table);
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['webhook_deliveries', 'idempotency_keys', 'partner_calls'] LOOP
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.%I TO dh_app', v_table);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- The partner that acts for the person in this transaction. No value means: the person directly.
CREATE FUNCTION app.partner_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN CASE WHEN app.context() = 'actor'
    THEN nullif(current_setting('app.partner_id', true), '')::uuid END;

-- The partner of a test user. A live person has no value.
CREATE FUNCTION app.test_partner_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT u.test_partner_id FROM public.users u WHERE u.id = app.user_id() $$;

CREATE FUNCTION app.is_test_need(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id AND n.test_partner_id IS NOT NULL)
$$;

CREATE FUNCTION app.owns_partner(p_partner_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.partners p
    WHERE p.id = p_partner_id AND p.owner_id = app.user_id())
$$;

CREATE FUNCTION app.is_partner_admin(p_partner_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.partners p
    WHERE p.id = p_partner_id AND app.is_admin_of(p.country_code))
$$;

-- A test partner acts only for its test users. A live partner acts only for live persons.
CREATE FUNCTION app.partner_can_act(p_partner_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.partners p
    WHERE p.id = p_partner_id AND p.status = 'active'
      AND CASE p.mode WHEN 'test' THEN app.test_partner_id() IS NOT DISTINCT FROM p.id
        ELSE app.test_partner_id() IS NULL END)
$$;

-- Adds a client that waits for an approval. The caller gives a hash of the secret.
CREATE FUNCTION app.add_partner_client(p_id uuid, p_partner_id uuid, p_client_id text,
    p_secret_hash text, p_name text, p_redirect_uris text[], p_scopes text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.partners p WHERE p.id = p_partner_id
    AND p.owner_id = app.user_id() AND p.status = 'active')
  THEN
    RAISE EXCEPTION 'only the owner of an active partner can add a client'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.oauth_clients (client_id, client_secret, name, redirect_uris, scopes,
      client_credentials_scopes, token_endpoint_auth_method, application_type, grant_types,
      response_types, require_pkce, disabled)
    VALUES (p_client_id, p_secret_hash, p_name, p_redirect_uris, p_scopes, '{}',
      CASE WHEN p_secret_hash IS NULL THEN 'none' ELSE 'client_secret_basic' END,
      CASE WHEN p_secret_hash IS NULL THEN 'native' ELSE 'web' END,
      ARRAY['authorization_code', 'refresh_token'], ARRAY['code'], true, true);
  INSERT INTO public.partner_clients (id, partner_id, client_id, name, redirect_uris, scopes,
      has_secret)
    VALUES (p_id, p_partner_id, p_client_id, p_name, p_redirect_uris, p_scopes,
      p_secret_hash IS NOT NULL);
END
$$;

-- The totals of the partner share. The result shows no person.
CREATE FUNCTION app.partner_earnings(p_partner_id uuid)
  RETURNS TABLE (currency text, pending bigint, earned bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT w.currency,
    coalesce(sum(w.partner_share) FILTER (WHERE w.status = 'held'), 0)::bigint,
    coalesce(sum(w.partner_share) FILTER (WHERE w.status IN ('available', 'paid')), 0)::bigint
  FROM public.rewards w JOIN public.payments p ON p.id = w.payment_id
  WHERE w.partner_id = p_partner_id AND p.status <> 'reversed'
    AND (app.owns_partner(p_partner_id) OR app.is_partner_admin(p_partner_id))
  GROUP BY w.currency
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.check_partner_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'waiting' OR (TG_TABLE_NAME = 'partner_clients' AND OLD.status = 'stopped') THEN
    RAISE EXCEPTION 'a partner state cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER partners_check_change BEFORE UPDATE ON partners
  FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION app.check_partner_change();
CREATE TRIGGER partner_clients_check_change BEFORE UPDATE ON partner_clients
  FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION app.check_partner_change();

-- The OAuth server refuses a client that is off. The refresh tokens of a stopped client go away.
CREATE FUNCTION app.sync_oauth_clients() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_partner uuid := CASE TG_TABLE_NAME WHEN 'partners' THEN NEW.id
    ELSE (to_jsonb(NEW) ->> 'partner_id')::uuid END;
BEGIN
  UPDATE public.oauth_clients o
    SET disabled = NOT (c.status = 'active' AND p.status = 'active'), updated_at = now()
    FROM public.partner_clients c JOIN public.partners p ON p.id = c.partner_id
    WHERE c.client_id = o.client_id AND p.id = v_partner;
  DELETE FROM public.oauth_refresh_tokens t USING public.partner_clients c, public.oauth_clients o
    WHERE c.partner_id = v_partner AND o.client_id = c.client_id AND t.client_id = c.client_id
      AND o.disabled;
  RETURN NULL;
END
$$;
CREATE TRIGGER partners_sync AFTER UPDATE OF status ON partners
  FOR EACH ROW EXECUTE FUNCTION app.sync_oauth_clients();
CREATE TRIGGER partner_clients_sync AFTER UPDATE OF status ON partner_clients
  FOR EACH ROW EXECUTE FUNCTION app.sync_oauth_clients();

-- A test user never becomes a live person, and a live person never becomes a test user.
CREATE FUNCTION app.refuse_test_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'the test partner of a row cannot change' USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER users_test_is_fixed BEFORE UPDATE ON users
  FOR EACH ROW WHEN (OLD.test_partner_id IS DISTINCT FROM NEW.test_partner_id)
  EXECUTE FUNCTION app.refuse_test_change();
CREATE TRIGGER needs_test_is_fixed BEFORE UPDATE ON needs
  FOR EACH ROW WHEN (OLD.test_partner_id IS DISTINCT FROM NEW.test_partner_id)
  EXECUTE FUNCTION app.refuse_test_change();

CREATE FUNCTION app.check_test_user() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.partners p
    WHERE p.id = NEW.test_partner_id AND p.mode = 'test' AND p.status = 'active')
  THEN
    RAISE EXCEPTION 'a test user needs an active test partner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER users_check_test BEFORE INSERT ON users
  FOR EACH ROW WHEN (NEW.test_partner_id IS NOT NULL) EXECUTE FUNCTION app.check_test_user();

CREATE FUNCTION app.set_need_test() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.test_partner_id := (SELECT u.test_partner_id FROM public.users u WHERE u.id = NEW.author_id);
  RETURN NEW;
END
$$;
CREATE TRIGGER needs_set_test BEFORE INSERT ON needs
  FOR EACH ROW EXECUTE FUNCTION app.set_need_test();

-- A test user cannot get a role of the platform.
CREATE FUNCTION app.check_role_user() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users u
    WHERE u.id = NEW.user_id AND u.test_partner_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a test user cannot have a role' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER role_assignments_check_user BEFORE INSERT ON role_assignments
  FOR EACH ROW EXECUTE FUNCTION app.check_role_user();

-- A user who is not active keeps no token.
CREATE FUNCTION app.end_oauth() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.oauth_access_tokens WHERE user_id = NEW.id;
  DELETE FROM public.oauth_refresh_tokens WHERE user_id = NEW.id;
  DELETE FROM public.oauth_consents WHERE user_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_end_oauth AFTER UPDATE OF status ON users
  FOR EACH ROW WHEN (NEW.status <> 'active') EXECUTE FUNCTION app.end_oauth();

-- An erased person has no call records, and their partner stops.
CREATE FUNCTION app.erase_partner_data() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.idempotency_keys WHERE user_id = NEW.target_id;
  DELETE FROM public.partner_calls WHERE user_id = NEW.target_id;
  UPDATE public.partners SET status = 'stopped'
    WHERE owner_id = NEW.target_id AND status <> 'stopped';
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_erase_partner AFTER UPDATE ON removals
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL AND NEW.target_type = 'user')
  EXECUTE FUNCTION app.erase_partner_data();

-- ---------------------------------------------------------------------------
-- Test data is separate from live data (rule 10.17)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.need_is_open(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id AND n.status = 'published' AND n.ends_at > now()
      AND n.hidden_at IS NULL AND n.test_partner_id IS NOT DISTINCT FROM app.test_partner_id())
$$;

ALTER POLICY actor_read ON needs
  USING ((SELECT app.user_id()) IS NOT NULL
    AND ((status = 'published' AND hidden_at IS NULL
        AND test_partner_id IS NOT DISTINCT FROM (SELECT app.test_partner_id()))
      OR (organisation_id IS NULL AND author_id = (SELECT app.user_id()))
      OR (organisation_id IS NOT NULL AND app.has_organisation_role(organisation_id,
        ARRAY['owner', 'admin', 'poster', 'approver']))
      OR (SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_referral_party(id)));

-- A test user needs no plan, because no money moves.
CREATE OR REPLACE FUNCTION app.has_plan(p_user_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.user_id = p_user_id AND s.stopped_at IS NULL
      AND s.starts_at <= now() AND s.ends_at + interval '3 days' > now())
    OR EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.test_partner_id IS NOT NULL)
$$;

CREATE FUNCTION app.refuse_test_money() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = NEW.user_id AND u.test_partner_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.referrals r
      WHERE r.id = NEW.referral_id AND app.is_test_need(r.need_id))
  THEN
    RAISE EXCEPTION 'test data cannot move money' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payments_refuse_test BEFORE INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION app.refuse_test_money();

-- The only difference from 0006_money_security.sql: a test need needs no payment.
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
      AND OLD.consent_removed_at IS NULL
      AND (app.referral_is_paid(OLD.id) OR app.is_test_need(OLD.need_id))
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

-- ---------------------------------------------------------------------------
-- A partner sees only the referrals that it sent, and those that its user must answer (rule 10.8)
-- ---------------------------------------------------------------------------

CREATE POLICY partner_scope ON referrals AS RESTRICTIVE FOR SELECT TO dh_app
  USING ((SELECT app.partner_id()) IS NULL OR partner_id = (SELECT app.partner_id())
    OR app.is_requester(need_id));
CREATE POLICY partner_insert ON referrals AS RESTRICTIVE FOR INSERT TO dh_app
  WITH CHECK (partner_id IS NOT DISTINCT FROM (SELECT app.partner_id())
    AND (partner_id IS NULL OR app.partner_can_act(partner_id)));
CREATE POLICY partner_scope ON rewards AS RESTRICTIVE FOR SELECT TO dh_app
  USING ((SELECT app.partner_id()) IS NULL OR partner_id = (SELECT app.partner_id()));
CREATE POLICY partner_scope ON payouts AS RESTRICTIVE FOR SELECT TO dh_app
  USING ((SELECT app.partner_id()) IS NULL
    OR EXISTS (SELECT 1 FROM rewards w WHERE w.payout_id = payouts.id));

-- ---------------------------------------------------------------------------
-- Partner tables
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE (status, decision, decided_by, decided_at) ON partners TO dh_app;
CREATE POLICY actor_read ON partners FOR SELECT TO dh_app
  USING (owner_id = (SELECT app.user_id()) OR app.is_admin_of(country_code));
CREATE POLICY owner_insert ON partners FOR INSERT TO dh_app
  WITH CHECK (owner_id = (SELECT app.user_id()) AND status = 'waiting' AND decided_by IS NULL
    AND (SELECT app.partner_id()) IS NULL AND (SELECT app.test_partner_id()) IS NULL
    AND country_code = app.user_country(owner_id));
CREATE POLICY admin_update ON partners FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND owner_id <> (SELECT app.user_id()))
  WITH CHECK (app.is_admin_of(country_code) AND decided_by = (SELECT app.user_id()));

GRANT SELECT, INSERT, UPDATE (status, approved_by, approved_at) ON partner_shares TO dh_app;
CREATE POLICY actor_read ON partner_shares FOR SELECT TO dh_app
  USING (app.is_partner_admin(partner_id)
    OR (status = 'approved' AND app.owns_partner(partner_id)));
CREATE POLICY admin_insert ON partner_shares FOR INSERT TO dh_app
  WITH CHECK (app.is_partner_admin(partner_id) AND NOT app.owns_partner(partner_id)
    AND status = 'proposed' AND approved_by IS NULL AND proposed_by = (SELECT app.user_id()));
-- Only a proposal can change. The constraint of the table needs a second person.
CREATE POLICY admin_update ON partner_shares FOR UPDATE TO dh_app
  USING (app.is_partner_admin(partner_id) AND NOT app.owns_partner(partner_id)
    AND status = 'proposed')
  WITH CHECK (status <> 'approved' OR approved_by = (SELECT app.user_id()));

GRANT SELECT, UPDATE (status, decided_by, decided_at) ON partner_clients TO dh_app;
CREATE POLICY actor_read ON partner_clients FOR SELECT TO dh_app
  USING (app.owns_partner(partner_id) OR app.is_partner_admin(partner_id));
-- PostgreSQL joins the checks of two policies with OR. Thus, the check excludes the owner again.
CREATE POLICY admin_update ON partner_clients FOR UPDATE TO dh_app
  USING (app.is_partner_admin(partner_id) AND NOT app.owns_partner(partner_id))
  WITH CHECK (app.is_partner_admin(partner_id) AND NOT app.owns_partner(partner_id)
    AND decided_by = (SELECT app.user_id()));
CREATE POLICY owner_stop ON partner_clients FOR UPDATE TO dh_app
  USING (app.owns_partner(partner_id)) WITH CHECK (status = 'stopped');

GRANT SELECT, INSERT, UPDATE (status) ON webhooks TO dh_app;
CREATE POLICY actor_read ON webhooks FOR SELECT TO dh_app
  USING (app.owns_partner(partner_id) OR app.is_partner_admin(partner_id));
CREATE POLICY owner_insert ON webhooks FOR INSERT TO dh_app
  WITH CHECK (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id
    AND p.owner_id = (SELECT app.user_id()) AND p.status = 'active'));
CREATE POLICY owner_stop ON webhooks FOR UPDATE TO dh_app
  USING (app.owns_partner(partner_id)) WITH CHECK (status = 'stopped');

GRANT UPDATE (status, attempts, next_attempt_at, result) ON webhook_deliveries TO dh_app;
CREATE POLICY actor_read ON webhook_deliveries FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM webhooks w WHERE w.id = webhook_id));

CREATE POLICY actor_read ON partner_calls FOR SELECT TO dh_app
  USING (app.owns_partner(partner_id) OR app.is_partner_admin(partner_id)
    OR user_id = (SELECT app.user_id()));

CREATE POLICY actor_read ON idempotency_keys FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id()) AND partner_id = (SELECT app.partner_id()));
CREATE POLICY actor_insert ON idempotency_keys FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND partner_id = (SELECT app.partner_id()));
CREATE POLICY actor_delete ON idempotency_keys FOR DELETE TO dh_app
  USING (user_id = (SELECT app.user_id()) AND partner_id = (SELECT app.partner_id()));

-- Only the new functions. Some functions of 0014 get their right from PUBLIC.
REVOKE ALL ON FUNCTION
  app.partner_id(), app.test_partner_id(), app.is_test_need(uuid), app.owns_partner(uuid),
  app.is_partner_admin(uuid), app.partner_can_act(uuid), app.partner_earnings(uuid),
  app.add_partner_client(uuid, uuid, text, text, text, text[], text[])
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.partner_id(), app.test_partner_id(), app.is_test_need(uuid), app.owns_partner(uuid),
  app.is_partner_admin(uuid), app.partner_can_act(uuid), app.partner_earnings(uuid),
  app.add_partner_client(uuid, uuid, text, text, text, text[], text[])
TO dh_app;
