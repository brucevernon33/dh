-- Row-level security, triggers and grants.
-- docs/architecture/step-1-database-security.md explains the contexts and the policies.
--
-- Each transaction of dh_app operates in one context:
--   (none)    sees no protected row
--   actor     app.begin_actor() sets it for one user
--   identity  Better Auth and the sign-in code, before an actor exists
--   system    the worker and the bootstrap command

CREATE SCHEMA app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO dh_app;

-- ---------------------------------------------------------------------------
-- Context functions
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.context() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN coalesce(current_setting('app.context', true), '');

CREATE FUNCTION app.user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN CASE WHEN app.context() = 'actor'
    THEN nullif(current_setting('app.user_id', true), '')::uuid END;

CREATE FUNCTION app.is_global_admin() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN app.context() = 'actor'
    AND coalesce(current_setting('app.global_admin', true), '') = 'on';

CREATE FUNCTION app.admin_countries() RETURNS text[]
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN CASE WHEN app.context() = 'actor'
    THEN string_to_array(coalesce(current_setting('app.admin_countries', true), ''), ',')
    ELSE '{}'::text[] END;

-- Starts the actor context for this transaction. The function reads the roles from
-- role_assignments. The caller gives only the user and the strength of the session.
-- A session without a strong factor gets no administrator scope.
-- country_developer gets no scope, because this role must not see personal data (rule 25.6).
CREATE FUNCTION app.begin_actor(p_user_id uuid, p_strong boolean) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER
AS $$
DECLARE
  v_status public.user_status;
  v_roles jsonb;
  v_global boolean;
  v_countries text;
BEGIN
  PERFORM set_config('app.context', 'actor', true),
          set_config('app.user_id', p_user_id::text, true),
          set_config('app.global_admin', 'off', true),
          set_config('app.admin_countries', '', true);

  -- The policies permit an actor to read their own user row and role rows.
  SELECT u.status INTO v_status FROM public.users u WHERE u.id = p_user_id;
  IF v_status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('active', false, 'roles', '[]'::jsonb);
  END IF;

  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'role', r.role, 'countryCode', r.country_code) ORDER BY r.id), '[]'::jsonb),
    coalesce(bool_or(r.country_code IS NULL
      AND r.role IN ('global_superadmin', 'admin', 'moderator')), false),
    coalesce(string_agg(DISTINCT r.country_code, ',') FILTER (
      WHERE r.role IN ('country_superadmin', 'admin', 'moderator')), '')
  INTO v_roles, v_global, v_countries
  FROM public.role_assignments r
  WHERE r.user_id = p_user_id AND r.revoked_at IS NULL;

  IF p_strong THEN
    PERFORM set_config('app.global_admin', CASE WHEN v_global THEN 'on' ELSE 'off' END, true),
            set_config('app.admin_countries', v_countries, true);
  END IF;
  RETURN jsonb_build_object('active', true, 'roles', v_roles);
END
$$;

-- Starts the identity or system context for this transaction.
CREATE FUNCTION app.begin_context(p_context text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER
AS $$
BEGIN
  IF p_context NOT IN ('identity', 'system') THEN
    RAISE EXCEPTION 'unknown context';
  END IF;
  PERFORM set_config('app.context', p_context, true),
          set_config('app.user_id', '', true),
          set_config('app.global_admin', 'off', true),
          set_config('app.admin_countries', '', true);
END
$$;

-- ---------------------------------------------------------------------------
-- Functions that must see more than the actor. Each one returns one small fact.
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.is_member(p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_members m
    WHERE m.organisation_id = p_organisation_id
      AND m.user_id = app.user_id()
      AND m.removed_at IS NULL)
$$;

-- Removed members count too. Thus, nobody can claim an old organisation.
CREATE FUNCTION app.organisation_has_members(p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organisation_members m WHERE m.organisation_id = p_organisation_id)
$$;

-- A country administrator cannot read a global role row. Without this function, the
-- rank check would think that a global superadmin is an ordinary user.
CREATE FUNCTION app.user_rank(p_user_id uuid) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(max(CASE r.role
    WHEN 'global_superadmin' THEN 5
    WHEN 'country_superadmin' THEN 4
    WHEN 'admin' THEN 3
    WHEN 'moderator' THEN 2
    WHEN 'country_developer' THEN 1 END), 0)
  FROM public.role_assignments r
  WHERE r.user_id = p_user_id AND r.revoked_at IS NULL
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.refuse_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION app.refuse_change();
CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.refuse_change();

-- Only an active user can get a session. FOR SHARE waits for a simultaneous suspension.
CREATE FUNCTION app.check_session_user() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status public.user_status;
BEGIN
  SELECT u.status INTO v_status FROM public.users u WHERE u.id = NEW.user_id FOR SHARE;
  IF v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'the user is not active' USING ERRCODE = 'DH001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sessions_check_user
  BEFORE INSERT ON sessions
  FOR EACH ROW EXECUTE FUNCTION app.check_session_user();

-- The strength of a session never changes. A stronger sign-in makes a new session.
CREATE FUNCTION app.refuse_session_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'the owner and the strength of a session cannot change'
    USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER sessions_strength_is_fixed
  BEFORE UPDATE ON sessions
  FOR EACH ROW
  WHEN (OLD.auth_strength IS DISTINCT FROM NEW.auth_strength OR OLD.user_id <> NEW.user_id)
  EXECUTE FUNCTION app.refuse_session_change();

-- A user who is not active keeps no session.
CREATE FUNCTION app.end_sessions() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.sessions s WHERE s.user_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_end_sessions
  AFTER UPDATE OF status ON users
  FOR EACH ROW WHEN (NEW.status <> 'active')
  EXECUTE FUNCTION app.end_sessions();

-- Better Auth owns the sign-up and sign-in statements. A trigger saves the audit event in the
-- same transaction as the new row. No code path can forget it.
CREATE FUNCTION app.audit_sign_up() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.audit_events
    (actor_user_id, actor_type, action, target_type, target_id, country_code)
  VALUES (NEW.id, 'user', 'user.signed_up', 'user', NEW.id::text, NEW.country_code);
  RETURN NULL;
END
$$;
CREATE TRIGGER users_audit_sign_up
  AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION app.audit_sign_up();

CREATE FUNCTION app.audit_strong_sign_in() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.audit_events
    (actor_user_id, actor_type, action, target_type, target_id, country_code, metadata)
  SELECT NEW.user_id, 'user', 'user.signed_in_strong', 'session', NEW.id::text, u.country_code,
    jsonb_build_object('authStrength', NEW.auth_strength)
  FROM public.users u WHERE u.id = NEW.user_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER sessions_audit_strong_sign_in
  AFTER INSERT ON sessions
  FOR EACH ROW WHEN (NEW.auth_strength <> 'password' AND NEW.replaced_session_id IS NULL)
  EXECUTE FUNCTION app.audit_strong_sign_in();

-- ---------------------------------------------------------------------------
-- Row-level security. FORCE applies the policies to the owner too.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'countries', 'users', 'sessions', 'accounts', 'verifications', 'two_factors', 'passkeys',
    'rate_limits', 'role_assignments', 'organisations', 'organisation_members', 'audit_events',
    'outbox_events']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    -- Migrations, foreign keys and the functions above operate as dh_owner.
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
  END LOOP;

  -- Identity tables. Only the identity context can use them.
  FOREACH v_table IN ARRAY ARRAY[
    'users', 'sessions', 'accounts', 'verifications', 'two_factors', 'passkeys', 'rate_limits']
  LOOP
    EXECUTE format($policy$
      CREATE POLICY identity_all ON public.%I TO dh_app
        USING ((SELECT app.context()) = 'identity')
        WITH CHECK ((SELECT app.context()) = 'identity')$policy$, v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO dh_app', v_table);
  END LOOP;
END
$$;

-- countries: public data.
GRANT SELECT, UPDATE (status) ON countries TO dh_app;
CREATE POLICY read_all ON countries FOR SELECT TO dh_app USING (true);
CREATE POLICY admin_update ON countries FOR UPDATE TO dh_app
  USING ((SELECT app.is_global_admin()) OR code = ANY ((SELECT app.admin_countries())::text[]))
  WITH CHECK ((SELECT app.is_global_admin()) OR code = ANY ((SELECT app.admin_countries())::text[]));

-- users: the actor sees their own row and the rows in their administrator scope.
CREATE POLICY system_read ON users FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
CREATE POLICY actor_read ON users FOR SELECT TO dh_app
  USING (id = (SELECT app.user_id())
    OR (SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
-- Nobody can suspend or restore their own account.
CREATE POLICY admin_update ON users FOR UPDATE TO dh_app
  USING (id <> (SELECT app.user_id())
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])))
  WITH CHECK (id <> (SELECT app.user_id())
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])));

-- role_assignments: nobody can change their own roles.
GRANT SELECT, INSERT, UPDATE (revoked_at, revoked_by) ON role_assignments TO dh_app;
CREATE POLICY system_read ON role_assignments FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
CREATE POLICY system_insert ON role_assignments FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.context()) = 'system' AND granted_by IS NULL);
CREATE POLICY actor_read ON role_assignments FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id())
    OR (SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
CREATE POLICY admin_insert ON role_assignments FOR INSERT TO dh_app
  WITH CHECK (user_id <> (SELECT app.user_id())
    AND granted_by = (SELECT app.user_id())
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])));
CREATE POLICY admin_update ON role_assignments FOR UPDATE TO dh_app
  USING (user_id <> (SELECT app.user_id())
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])))
  WITH CHECK (user_id <> (SELECT app.user_id())
    AND ((SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])));

-- organisations: a member sees only their organisations (rule 15.7).
GRANT SELECT, INSERT ON organisations, organisation_members TO dh_app;
CREATE POLICY actor_read ON organisations FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[])
    OR ((SELECT app.user_id()) IS NOT NULL AND app.is_member(id)));
CREATE POLICY actor_insert ON organisations FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.user_id()) IS NOT NULL
    AND verification_status = 'unverified' AND status = 'active');
CREATE POLICY actor_read ON organisation_members FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id())
    OR EXISTS (SELECT 1 FROM organisations o WHERE o.id = organisation_id));
-- The only insert in step 1: the person who makes an organisation becomes its owner.
CREATE POLICY creator_insert ON organisation_members FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND role = 'owner' AND removed_at IS NULL
    AND NOT app.organisation_has_members(organisation_id));

-- audit_events: insert and select only.
GRANT SELECT, INSERT ON audit_events TO dh_app;
CREATE POLICY admin_read ON audit_events FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
CREATE POLICY actor_insert ON audit_events FOR INSERT TO dh_app
  WITH CHECK (actor_type = 'user' AND actor_user_id = (SELECT app.user_id()));
CREATE POLICY system_insert ON audit_events FOR INSERT TO dh_app
  WITH CHECK (actor_type = 'system' AND (SELECT app.context()) = 'system');

-- outbox_events: an actor can only add events. The worker reads and marks them.
GRANT SELECT, INSERT, UPDATE (published_at) ON outbox_events TO dh_app;
CREATE POLICY any_context_insert ON outbox_events FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.context()) IN ('actor', 'system') AND published_at IS NULL);
CREATE POLICY system_read ON outbox_events FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
CREATE POLICY system_update ON outbox_events FOR UPDATE TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');

-- ---------------------------------------------------------------------------
-- Function grants. PostgreSQL gives EXECUTE to PUBLIC by default.
-- ---------------------------------------------------------------------------

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.context(), app.user_id(), app.is_global_admin(), app.admin_countries(),
  app.begin_actor(uuid, boolean), app.begin_context(text),
  app.is_member(uuid), app.organisation_has_members(uuid), app.user_rank(uuid)
TO dh_app;
