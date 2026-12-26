-- Row-level security and rules for privacy requests and sign-up checks.
-- docs/architecture/step-5-admin-safety.md explains the rules.

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['privacy_requests', 'sign_ups', 'network_exceptions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
  END LOOP;
END
$$;

CREATE FUNCTION app.user_country(p_user_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT u.country_code FROM public.users u WHERE u.id = p_user_id $$;

GRANT SELECT, INSERT ON privacy_requests TO dh_app;
GRANT UPDATE (status, is_accepted, decision, decided_by, decided_at) ON privacy_requests TO dh_app;
CREATE POLICY actor_read ON privacy_requests FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id()) OR app.is_admin_of(country_code));
CREATE POLICY actor_insert ON privacy_requests FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND status = 'open' AND decided_by IS NULL
    AND country_code = app.user_country(user_id));
CREATE POLICY admin_update ON privacy_requests FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND user_id <> (SELECT app.user_id()))
  WITH CHECK (app.is_admin_of(country_code) AND decided_by = (SELECT app.user_id()));

-- ---------------------------------------------------------------------------
-- Sign-up
-- ---------------------------------------------------------------------------

-- Counts the accounts of one address and makes a reservation. The lock puts simultaneous sign-ups
-- in sequence. Returns false above the maximum (rules 21.4.2, 21.4.4 and 21.5.6).
CREATE FUNCTION app.reserve_sign_up(p_email text, p_ip_key text, p_network network_result,
    p_waiting boolean, p_max integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_max integer;
  v_count integer;
BEGIN
  IF app.context() <> 'identity' THEN
    RAISE EXCEPTION 'only the sign-up can make a reservation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.sign_ups s WHERE s.user_id IS NULL
    AND (s.created_at < now() - interval '10 minutes' OR s.email = p_email);
  IF p_ip_key IS NOT NULL AND p_max IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('dh.sign-up:' || p_ip_key, 0));
    SELECT greatest(p_max, coalesce(max(e.max_accounts), 0)) INTO v_max
      FROM public.network_exceptions e WHERE e.ip_key = p_ip_key;
    SELECT count(*) INTO v_count FROM public.sign_ups s
      WHERE s.ip_key = p_ip_key AND NOT EXISTS (
        SELECT 1 FROM public.removals r WHERE r.target_type = 'user' AND r.target_id = s.user_id
          AND r.ended_at IS NULL AND r.created_at < now() - interval '30 days');
    IF v_count >= v_max THEN
      RETURN false;
    END IF;
  END IF;
  INSERT INTO public.sign_ups (email, ip_key, network, status)
    VALUES (p_email, p_ip_key, p_network,
      CASE WHEN p_waiting THEN 'waiting' ELSE 'approved' END::public.sign_up_status);
  RETURN true;
END
$$;

-- Connects the reservation to the new person in the same transaction. No code path can forget it.
CREATE FUNCTION app.link_sign_up() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.sign_ups SET user_id = NEW.id, email = NULL
    WHERE user_id IS NULL AND email = NEW.email;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_link_sign_up AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION app.link_sign_up();

-- A person who waits for the check, or who is refused, gets no session.
CREATE FUNCTION app.check_session_sign_up() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sign_ups s
    WHERE s.user_id = NEW.user_id AND s.status <> 'approved')
  THEN
    RAISE EXCEPTION 'the sign-up has no approval' USING ERRCODE = 'DH001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sessions_check_sign_up BEFORE INSERT ON sessions
  FOR EACH ROW EXECUTE FUNCTION app.check_session_sign_up();

GRANT SELECT, UPDATE (status, decision, decided_by, decided_at) ON sign_ups TO dh_app;
CREATE POLICY identity_read ON sign_ups FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'identity');
CREATE POLICY admin_read ON sign_ups FOR SELECT TO dh_app
  USING (user_id IS NOT NULL AND app.is_admin_of(app.user_country(user_id)));
CREATE POLICY admin_update ON sign_ups FOR UPDATE TO dh_app
  USING (user_id <> (SELECT app.user_id()) AND app.is_admin_of(app.user_country(user_id)))
  WITH CHECK (app.is_admin_of(app.user_country(user_id)) AND decided_by = (SELECT app.user_id()));

-- The number of accounts from the same address. An administrator of one country gets only a number.
CREATE FUNCTION app.accounts_of_network(p_user_id uuid) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT count(*)::integer FROM public.sign_ups s JOIN public.sign_ups o ON o.ip_key = s.ip_key
  WHERE s.user_id = p_user_id AND o.user_id IS NOT NULL
    AND app.is_admin_of(app.user_country(p_user_id))
$$;

GRANT SELECT, INSERT, DELETE ON network_exceptions TO dh_app;
GRANT UPDATE (country_code, max_accounts, reason, created_by) ON network_exceptions TO dh_app;
CREATE POLICY admin_all ON network_exceptions TO dh_app
  USING (app.is_admin_of(country_code))
  WITH CHECK (app.is_admin_of(country_code) AND created_by = (SELECT app.user_id()));

-- A person must examine a reward between two accounts of one address (rules 16.2, 16.4 and 16.5).
-- An address with an exception has many true users.
CREATE FUNCTION app.hold_linked_reward() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payments p
    JOIN public.sign_ups payer ON payer.user_id = p.user_id
    JOIN public.sign_ups earner ON earner.user_id = NEW.user_id AND earner.ip_key = payer.ip_key
    WHERE p.id = NEW.payment_id
      AND NOT EXISTS (SELECT 1 FROM public.network_exceptions e WHERE e.ip_key = payer.ip_key))
  THEN
    NEW.on_hold := true;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rewards_hold_linked BEFORE INSERT ON rewards
  FOR EACH ROW EXECUTE FUNCTION app.hold_linked_reward();

-- An erased person has no privacy request text and no address key.
CREATE FUNCTION app.erase_safety_data() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.privacy_requests SET details = NULL WHERE user_id = NEW.target_id;
  -- The account stays in the count for 30 days after its deletion (rule 21.5.6).
  UPDATE public.sign_ups SET ip_key = NULL
    WHERE user_id = NEW.target_id AND NEW.created_at < now() - interval '30 days';
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_erase_safety AFTER UPDATE ON removals
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL AND NEW.target_type = 'user')
  EXECUTE FUNCTION app.erase_safety_data();
