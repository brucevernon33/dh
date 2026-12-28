-- Row-level security and rules for reports, removals and appeals.
-- docs/architecture/step-5-admin-safety.md explains the rules.

-- The country of an item, or no value if the item does not exist.
CREATE FUNCTION app.item_country(p_type moderation_target, p_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_type
    WHEN 'need' THEN (SELECT n.country_code FROM public.needs n WHERE n.id = p_id)
    WHEN 'review' THEN (SELECT r.country_code FROM public.reviews r WHERE r.id = p_id)
    WHEN 'user' THEN (SELECT u.country_code FROM public.users u WHERE u.id = p_id)
    WHEN 'organisation' THEN
      (SELECT o.country_code FROM public.organisations o WHERE o.id = p_id) END
$$;

-- The item belongs to the current person. This person can appeal, but cannot decide.
CREATE FUNCTION app.owns_item(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(CASE p_type
    WHEN 'need' THEN app.is_requester(p_id)
    WHEN 'review' THEN
      (SELECT r.author_id = app.user_id() FROM public.reviews r WHERE r.id = p_id)
    WHEN 'user' THEN p_id = app.user_id()
    WHEN 'organisation' THEN app.has_organisation_role(p_id, ARRAY['owner', 'admin']) END, false)
$$;

-- Other persons can see the item. Thus, a report does not tell if a hidden item exists.
CREATE FUNCTION app.is_public_item(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.user_id() IS NOT NULL AND CASE p_type
    WHEN 'need' THEN EXISTS (SELECT 1 FROM public.needs n
      WHERE n.id = p_id AND n.status IN ('published', 'closed') AND n.hidden_at IS NULL)
    WHEN 'review' THEN EXISTS (SELECT 1 FROM public.reviews r
      WHERE r.id = p_id AND r.hidden_at IS NULL)
    WHEN 'user' THEN EXISTS (SELECT 1 FROM app.profile_name(p_id, NULL))
    WHEN 'organisation' THEN EXISTS (SELECT 1 FROM app.profile_name(NULL, p_id)) END
$$;

-- ---------------------------------------------------------------------------
-- The trigger that applies a removal to its item
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.save_previous_status() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.previous_status := CASE NEW.target_type
    WHEN 'user' THEN (SELECT u.status::text FROM public.users u WHERE u.id = NEW.target_id FOR UPDATE)
    WHEN 'organisation' THEN
      (SELECT o.status::text FROM public.organisations o WHERE o.id = NEW.target_id FOR UPDATE)
    END;
  RETURN NEW;
END
$$;
CREATE TRIGGER removals_save_status BEFORE INSERT ON removals
  FOR EACH ROW EXECUTE FUNCTION app.save_previous_status();

CREATE FUNCTION app.apply_removal() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_removed boolean := NEW.ended_at IS NULL;
  v_time timestamptz := CASE WHEN v_removed THEN now() END;
BEGIN
  IF NEW.target_type = 'need' THEN
    -- The need stays hidden if its author or organisation is deleted.
    UPDATE public.needs n SET hidden_at = v_time WHERE n.id = NEW.target_id
      AND (v_removed OR NOT EXISTS (SELECT 1 FROM public.removals r WHERE r.ended_at IS NULL
        AND ((r.target_type = 'user' AND r.target_id = n.author_id AND n.organisation_id IS NULL)
          OR (r.target_type = 'organisation' AND r.target_id = n.organisation_id))));
  ELSIF NEW.target_type = 'review' THEN
    UPDATE public.reviews SET hidden_at = v_time WHERE id = NEW.target_id;
  ELSE
    IF NEW.target_type = 'user' THEN
      UPDATE public.users SET updated_at = now(), status = CASE WHEN v_removed THEN 'deleted'
        ELSE NEW.previous_status::public.user_status END WHERE id = NEW.target_id;
    ELSE
      UPDATE public.organisations SET status = CASE WHEN v_removed THEN 'deleted'
        ELSE NEW.previous_status::public.organisation_status END WHERE id = NEW.target_id;
    END IF;
    -- A need with its own removal does not change.
    UPDATE public.needs n SET hidden_at = v_time
    WHERE CASE WHEN NEW.target_type = 'user'
        THEN n.author_id = NEW.target_id AND n.organisation_id IS NULL
        ELSE n.organisation_id = NEW.target_id END
      AND NOT EXISTS (SELECT 1 FROM public.removals r
        WHERE r.target_type = 'need' AND r.target_id = n.id AND r.ended_at IS NULL);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_apply_new AFTER INSERT ON removals
  FOR EACH ROW EXECUTE FUNCTION app.apply_removal();
CREATE TRIGGER removals_apply_end AFTER UPDATE ON removals
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION app.apply_removal();

-- A removal goes only forward. Each name of a person is the name of the current person.
CREATE FUNCTION app.check_removal_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL OR OLD.erased_at IS NOT NULL
    OR (OLD.erasure_approved_by IS NOT NULL AND NEW.erasure_approved_by IS NOT NULL
      AND NEW.erasure_approved_by <> OLD.erasure_approved_by)
    OR (NEW.erased_at IS NOT NULL AND app.context() <> 'system')
    OR (NEW.ended_by IS DISTINCT FROM OLD.ended_by AND NEW.ended_by IS DISTINCT FROM app.user_id())
    OR (NEW.erasure_requested_by IS DISTINCT FROM OLD.erasure_requested_by
      AND NEW.erasure_requested_by IS DISTINCT FROM app.user_id())
    OR (NEW.erasure_approved_by IS DISTINCT FROM OLD.erasure_approved_by
      AND NEW.erasure_approved_by IS DISTINCT FROM app.user_id())
    -- An approval is for one request. A new request needs a new approval.
    OR (OLD.erasure_approved_by IS NOT NULL
      AND (NEW.erasure_reason, NEW.erasure_requested_by)
        IS DISTINCT FROM (OLD.erasure_reason, OLD.erasure_requested_by))
  THEN
    RAISE EXCEPTION 'this change of a removal is not permitted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER removals_check_change BEFORE UPDATE ON removals
  FOR EACH ROW EXECUTE FUNCTION app.check_removal_change();

-- `app.apply_removal` operates as the owner of the tables, in the context of an administrator.
CREATE OR REPLACE FUNCTION app.check_review_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at AND current_user <> 'dh_owner' THEN
    RAISE EXCEPTION 'only a removal can hide a review' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
REVOKE UPDATE (hidden_at) ON reviews FROM dh_app;

-- ---------------------------------------------------------------------------
-- A hidden need is not public
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.need_is_open(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.needs n
    WHERE n.id = p_need_id AND n.status = 'published' AND n.ends_at > now()
      AND n.hidden_at IS NULL)
$$;

ALTER POLICY actor_read ON needs
  USING ((SELECT app.user_id()) IS NOT NULL
    AND ((status = 'published' AND hidden_at IS NULL)
      OR (organisation_id IS NULL AND author_id = (SELECT app.user_id()))
      OR (organisation_id IS NOT NULL AND app.has_organisation_role(organisation_id,
        ARRAY['owner', 'admin', 'poster', 'approver']))
      OR (SELECT app.is_global_admin())
      OR country_code = ANY ((SELECT app.admin_countries())::text[])
      OR app.is_referral_party(id)));

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['reports', 'removals', 'appeals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO dh_app', v_table);
  END LOOP;
END
$$;

GRANT UPDATE (status, is_accepted, decision, decided_by, decided_at) ON reports, appeals TO dh_app;
GRANT UPDATE (ended_at, ended_by, erasure_reason, erasure_requested_by, erasure_approved_by,
  erased_at) ON removals TO dh_app;

CREATE POLICY actor_read ON reports FOR SELECT TO dh_app
  USING (reporter_id = (SELECT app.user_id()) OR app.is_admin_of(country_code));
CREATE POLICY actor_insert ON reports FOR INSERT TO dh_app
  WITH CHECK (reporter_id = (SELECT app.user_id()) AND status = 'open' AND decided_by IS NULL
    AND app.is_public_item(target_type, target_id)
    AND country_code = app.item_country(target_type, target_id));
CREATE POLICY admin_update ON reports FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND reporter_id <> (SELECT app.user_id())
    AND NOT app.owns_item(target_type, target_id))
  WITH CHECK (app.is_admin_of(country_code) AND decided_by = (SELECT app.user_id()));

-- The owner of the item sees the reason.
CREATE POLICY actor_read ON removals FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (app.is_admin_of(country_code) OR app.owns_item(target_type, target_id)));
CREATE POLICY admin_insert ON removals FOR INSERT TO dh_app
  WITH CHECK (app.is_admin_of(country_code) AND created_by = (SELECT app.user_id())
    AND country_code = app.item_country(target_type, target_id)
    AND NOT app.owns_item(target_type, target_id)
    AND ended_at IS NULL AND erasure_requested_by IS NULL AND erased_at IS NULL);
CREATE POLICY admin_update ON removals FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND NOT app.owns_item(target_type, target_id))
  WITH CHECK (app.is_admin_of(country_code));

CREATE POLICY actor_read ON appeals FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (user_id = (SELECT app.user_id()) OR app.is_admin_of(country_code)));
CREATE POLICY owner_insert ON appeals FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND status = 'open' AND decided_by IS NULL
    AND EXISTS (SELECT 1 FROM removals r WHERE r.id = removal_id AND r.ended_at IS NULL
      AND r.erased_at IS NULL AND r.country_code = appeals.country_code
      AND app.owns_item(r.target_type, r.target_id)));
-- A different administrator decides, not the person who removed the item.
CREATE POLICY admin_update ON appeals FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND EXISTS (SELECT 1 FROM removals r
    WHERE r.id = removal_id AND r.created_by <> (SELECT app.user_id())
      AND NOT app.owns_item(r.target_type, r.target_id)))
  WITH CHECK (app.is_admin_of(country_code) AND decided_by = (SELECT app.user_id()));

-- The decision on an appeal against a review. Step 4 made the table.
CREATE POLICY admin_update ON review_appeals FOR UPDATE TO dh_app
  USING (app.is_admin_of(country_code) AND EXISTS (SELECT 1 FROM reviews r WHERE r.id = review_id
    AND r.author_id <> (SELECT app.user_id())
    AND NOT app.is_review_subject(r.subject_user_id, r.subject_organisation_id)))
  WITH CHECK (app.is_admin_of(country_code) AND decided_by = (SELECT app.user_id()));

CREATE POLICY system_read ON organisations FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
