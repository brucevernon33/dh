-- Row-level security, triggers and grants for needs, referrals and disputes.
-- docs/architecture/step-2-referral-core.md explains the rules.
--
-- One more context:
--   consent   a referred person without an account. app.begin_consent() sets the key of one referral.

CREATE FUNCTION app.begin_consent(p_key text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER
AS $$
BEGIN
  PERFORM set_config('app.context', 'consent', true),
          set_config('app.consent_key', p_key, true),
          set_config('app.user_id', '', true),
          set_config('app.global_admin', 'off', true),
          set_config('app.admin_countries', '', true);
END
$$;

CREATE FUNCTION app.consent_key() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN CASE WHEN app.context() = 'consent'
    THEN nullif(current_setting('app.consent_key', true), '') END;

CREATE FUNCTION app.is_admin_of(p_country_code text) RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN app.is_global_admin() OR p_country_code = ANY (app.admin_countries());

-- ---------------------------------------------------------------------------
-- Functions that must see more than the actor. They also prevent endless recursion between
-- the policies of needs and referrals.
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.has_organisation_role(p_organisation_id uuid, p_roles text[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_members m
    WHERE m.organisation_id = p_organisation_id
      AND m.user_id = app.user_id()
      AND m.role::text = ANY (p_roles)
      AND m.removed_at IS NULL)
$$;

-- The author of an individual need, or a person who operates the needs of the organisation.
-- The need stays with the organisation when its author goes (rule 4.8).
CREATE FUNCTION app.is_requester(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id
      AND CASE WHEN n.organisation_id IS NULL THEN n.author_id = app.user_id()
        ELSE app.has_organisation_role(n.organisation_id,
          ARRAY['owner', 'admin', 'poster', 'approver']) END)
$$;

CREATE FUNCTION app.is_referral_party(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.need_id = p_need_id
      AND (r.referrer_id = app.user_id() OR r.candidate_user_id = app.user_id()
        OR r.consent_key = app.consent_key()))
$$;

CREATE FUNCTION app.need_is_open(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id AND n.status = 'published' AND n.ends_at > now())
$$;

-- The code is a secret of 128 bits. A person who has it can find its need and referrer.
CREATE FUNCTION app.find_link(p_code text)
  RETURNS TABLE (id uuid, need_id uuid, referrer_id uuid, referrer_name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT l.id, l.need_id, l.referrer_id, u.name
  FROM public.referral_links l
  JOIN public.users u ON u.id = l.referrer_id AND u.status = 'active'
  WHERE l.code = p_code AND app.user_id() IS NOT NULL
$$;

CREATE FUNCTION app.link_matches(p_link_id uuid, p_need_id uuid, p_referrer_id uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referral_links l
    WHERE l.id = p_link_id AND l.need_id = p_need_id AND l.referrer_id = p_referrer_id)
$$;

-- The public name of the requester: the organisation or the author.
CREATE FUNCTION app.requester_name(p_need_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(o.name, u.name)
  FROM public.needs n
  JOIN public.users u ON u.id = n.author_id
  LEFT JOIN public.organisations o ON o.id = n.organisation_id
  WHERE n.id = p_need_id
$$;

-- The name of the referrer, for the other parties and the administrators only.
CREATE FUNCTION app.referrer_name(p_referral_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT u.name
  FROM public.referrals r JOIN public.users u ON u.id = r.referrer_id
  WHERE r.id = p_referral_id
    AND (r.referrer_id = app.user_id() OR r.candidate_user_id = app.user_id()
      OR r.consent_key = app.consent_key() OR app.context() = 'system'
      OR app.is_requester(r.need_id) OR app.is_admin_of(r.country_code))
$$;

-- Tells if a different referrer already referred this person to the same requester (rule 2.16).
-- A person who refused has no referrer. Thus, nobody can block a person without permission.
CREATE FUNCTION app.candidate_is_protected(p_need_id uuid, p_key text, p_referrer_id uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.referrals r
    JOIN public.needs old ON old.id = r.need_id
    JOIN public.needs new ON new.id = p_need_id
    WHERE r.candidate_key = p_key
      AND r.referrer_id <> p_referrer_id
      AND r.status <> 'expired'
      AND NOT (r.status = 'rejected' AND r.consented_at IS NULL)
      AND r.protected_until > now()
      AND CASE WHEN new.organisation_id IS NULL
        THEN old.organisation_id IS NULL AND old.author_id = new.author_id
        ELSE old.organisation_id = new.organisation_id END)
$$;

-- The caller gives the encrypted address. The function tells only if it is equal.
CREATE FUNCTION app.author_has_email(p_need_id uuid, p_email text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n JOIN public.users u ON u.id = n.author_id
    WHERE n.id = p_need_id AND u.email = p_email)
$$;

-- Rules 2.5 and 7.4. The referrer reads only the data that the referrer supplied.
CREATE FUNCTION app.can_read_candidate(p_referral_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.id = p_referral_id
      AND ((r.referrer_id = app.user_id() AND r.source = 'direct')
        OR r.candidate_user_id = app.user_id()
        OR r.consent_key = app.consent_key()
        OR (r.status IN ('accepted', 'in_progress', 'successful')
          AND r.consent_removed_at IS NULL
          AND app.is_requester(r.need_id))))
$$;

CREATE FUNCTION app.can_add_candidate(p_referral_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.id = p_referral_id
      AND CASE r.source WHEN 'direct' THEN r.referrer_id ELSE r.candidate_user_id END
        = app.user_id())
$$;

CREATE FUNCTION app.is_consent_referral(p_referral_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.id = p_referral_id AND r.consent_key = app.consent_key())
$$;

CREATE FUNCTION app.is_dispute_party(p_referral_id uuid, p_party text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.id = p_referral_id
      AND CASE p_party WHEN 'referrer' THEN r.referrer_id = app.user_id()
        WHEN 'requester' THEN app.is_requester(r.need_id) ELSE false END)
$$;

-- ---------------------------------------------------------------------------
-- Triggers. They control each change of a state.
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.check_need_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  -- The parentheses are necessary: PL/pgSQL would stop at the first THEN of the CASE.
  IF NOT (CASE NEW.status
    WHEN 'pending_approval' THEN OLD.status = 'draft' AND NEW.organisation_id IS NOT NULL
    WHEN 'draft' THEN OLD.status = 'pending_approval'
    WHEN 'closed' THEN true
    -- An approver must approve each post of an organisation (rule 4.6).
    WHEN 'published' THEN CASE WHEN NEW.organisation_id IS NULL THEN OLD.status = 'draft'
      ELSE OLD.status = 'pending_approval' AND NEW.approved_by IS NOT DISTINCT FROM app.user_id()
        AND app.has_organisation_role(NEW.organisation_id, ARRAY['owner', 'admin', 'approver'])
      END
    END)
  THEN
    RAISE EXCEPTION 'a need cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER needs_check_change
  BEFORE UPDATE ON needs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION app.check_need_change();

CREATE FUNCTION app.check_referral_change() RETURNS trigger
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
    WHEN 'accepted' THEN v_requester AND OLD.status = 'consented'
      AND OLD.consent_removed_at IS NULL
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
CREATE TRIGGER referrals_check_change
  BEFORE UPDATE ON referrals
  FOR EACH ROW EXECUTE FUNCTION app.check_referral_change();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['needs', 'referral_links', 'referrals', 'referral_candidates',
    'consent_codes', 'disputes', 'event_deliveries']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['needs', 'referrals', 'referral_candidates'] LOOP
    EXECUTE format($policy$CREATE POLICY system_read ON public.%I FOR SELECT TO dh_app
      USING ((SELECT app.context()) = 'system')$policy$, v_table);
  END LOOP;
END
$$;

-- needs: each signed-in user sees a published need (rule 21.1.1).
GRANT SELECT, INSERT ON needs TO dh_app;
GRANT UPDATE (type, title, description, category, country_code, city, remote, reward_type,
  accepted_fee, success_fee, currency, success_conditions, protection_days, ends_at, status,
  return_reason, payment_confirmed_at, approved_by, published_at, updated_at) ON needs TO dh_app;
CREATE POLICY actor_read ON needs FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (status = 'published'
      OR (organisation_id IS NULL AND author_id = (SELECT app.user_id()))
      OR (organisation_id IS NOT NULL AND app.has_organisation_role(organisation_id,
        ARRAY['owner', 'admin', 'poster', 'approver']))
      OR (SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_referral_party(id)));
CREATE POLICY consent_read ON needs FOR SELECT TO dh_app
  USING ((SELECT app.consent_key()) IS NOT NULL AND app.is_referral_party(id));
CREATE POLICY actor_insert ON needs FOR INSERT TO dh_app
  WITH CHECK (author_id = (SELECT app.user_id()) AND status = 'draft'
    AND (organisation_id IS NULL
      OR app.has_organisation_role(organisation_id, ARRAY['owner', 'admin', 'poster'])));
CREATE POLICY requester_update ON needs FOR UPDATE TO dh_app
  USING (app.is_requester(id)) WITH CHECK (app.is_requester(id));

-- referral_links: a referrer sees only their own links.
GRANT SELECT, INSERT ON referral_links TO dh_app;
CREATE POLICY actor_read ON referral_links FOR SELECT TO dh_app
  USING (referrer_id = (SELECT app.user_id()));
CREATE POLICY actor_insert ON referral_links FOR INSERT TO dh_app
  WITH CHECK (referrer_id = (SELECT app.user_id()) AND app.need_is_open(need_id));

-- referrals
GRANT SELECT, INSERT ON referrals TO dh_app;
GRANT UPDATE (status, reason, closed_by, expires_at, consented_at, consent_removed_at, accepted_at,
  status_changed_at) ON referrals TO dh_app;
CREATE POLICY actor_read ON referrals FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (referrer_id = (SELECT app.user_id())
      OR candidate_user_id = (SELECT app.user_id())
      OR (SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_requester(need_id)));
CREATE POLICY consent_read ON referrals FOR SELECT TO dh_app
  USING (consent_key = (SELECT app.consent_key()));
-- A referrer can send a referral, but cannot say that the candidate gave consent.
CREATE POLICY referrer_insert ON referrals FOR INSERT TO dh_app
  WITH CHECK (source = 'direct' AND status = 'sent' AND referrer_id = (SELECT app.user_id())
    AND candidate_user_id IS NULL AND consented_at IS NULL AND app.need_is_open(need_id));
-- The candidate answers a referral link. This answer is the consent.
CREATE POLICY candidate_insert ON referrals FOR INSERT TO dh_app
  WITH CHECK (source = 'link' AND status = 'consented'
    AND candidate_user_id = (SELECT app.user_id()) AND referrer_id <> (SELECT app.user_id())
    AND app.need_is_open(need_id) AND app.link_matches(link_id, need_id, referrer_id));
CREATE POLICY party_update ON referrals FOR UPDATE TO dh_app
  USING (candidate_user_id = (SELECT app.user_id())
    OR consent_key = (SELECT app.consent_key())
    OR (SELECT app.context()) = 'system'
    OR (SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[])
    OR ((SELECT app.user_id()) IS NOT NULL AND app.is_requester(need_id)));

-- referral_candidates
GRANT SELECT, INSERT ON referral_candidates TO dh_app;
CREATE POLICY party_read ON referral_candidates FOR SELECT TO dh_app
  USING ((SELECT app.context()) IN ('actor', 'consent') AND app.can_read_candidate(referral_id));
CREATE POLICY party_insert ON referral_candidates FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.context()) = 'actor' AND app.can_add_candidate(referral_id));

-- consent_codes: only the consent context of this referral.
GRANT SELECT, INSERT, UPDATE ON consent_codes TO dh_app;
CREATE POLICY consent_all ON consent_codes TO dh_app
  USING ((SELECT app.consent_key()) IS NOT NULL AND app.is_consent_referral(referral_id))
  WITH CHECK ((SELECT app.consent_key()) IS NOT NULL AND app.is_consent_referral(referral_id));

-- disputes
GRANT SELECT, INSERT ON disputes TO dh_app;
GRANT UPDATE (status, decided_for, decision, decided_by, decided_at) ON disputes TO dh_app;
CREATE POLICY party_read ON disputes FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_dispute_party(referral_id, 'referrer')
      OR app.is_dispute_party(referral_id, 'requester')));
CREATE POLICY party_insert ON disputes FOR INSERT TO dh_app
  WITH CHECK (opened_by = (SELECT app.user_id()) AND status = 'open'
    AND app.is_dispute_party(referral_id, opened_as::text));
-- An administrator cannot decide a dispute in which they are a party.
CREATE POLICY admin_update ON disputes FOR UPDATE TO dh_app
  USING (((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[]))
    AND NOT app.is_dispute_party(referral_id, 'referrer')
    AND NOT app.is_dispute_party(referral_id, 'requester'));

-- event_deliveries: only the worker.
GRANT SELECT, INSERT ON event_deliveries TO dh_app;
CREATE POLICY system_all ON event_deliveries TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');

-- The candidate also writes audit and outbox rows.
CREATE POLICY consent_insert ON audit_events FOR INSERT TO dh_app
  WITH CHECK (actor_type::text = 'candidate' AND (SELECT app.consent_key()) IS NOT NULL);
CREATE POLICY consent_insert ON outbox_events FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.consent_key()) IS NOT NULL AND published_at IS NULL);

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.begin_consent(text), app.consent_key(), app.is_admin_of(text),
  app.has_organisation_role(uuid, text[]), app.is_requester(uuid), app.is_referral_party(uuid),
  app.need_is_open(uuid), app.find_link(text), app.link_matches(uuid, uuid, uuid),
  app.requester_name(uuid), app.referrer_name(uuid),
  app.candidate_is_protected(uuid, text, uuid), app.author_has_email(uuid, text),
  app.can_read_candidate(uuid), app.can_add_candidate(uuid), app.is_consent_referral(uuid),
  app.is_dispute_party(uuid, text)
TO dh_app;
