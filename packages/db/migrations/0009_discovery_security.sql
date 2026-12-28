-- Row-level security and rules for places, saved searches, reviews, scores and AI settings.
-- docs/architecture/step-4-discovery.md explains the rules.

-- For the comparison of texts. The owner of the database can add this extension.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The subject of a review by the current person, or no row if the person cannot write it.
-- The referral must be paid and final, without an open dispute (rule 12.1).
CREATE FUNCTION app.review_subject(p_referral_id uuid)
  RETURNS TABLE (user_id uuid, organisation_id uuid, country_code text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    CASE WHEN r.referrer_id = app.user_id()
      THEN CASE WHEN n.organisation_id IS NULL THEN n.author_id END
      ELSE r.referrer_id END,
    CASE WHEN r.referrer_id = app.user_id() THEN n.organisation_id END,
    r.country_code
  FROM public.referrals r JOIN public.needs n ON n.id = r.need_id
  WHERE r.id = p_referral_id AND app.user_id() IS NOT NULL
    AND r.status IN ('successful', 'rejected') AND r.accepted_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.payments p
      WHERE p.referral_id = r.id AND p.kind = 'reward' AND p.status IN ('paid', 'refunded'))
    AND NOT EXISTS (SELECT 1 FROM public.disputes d
      WHERE d.referral_id = r.id AND d.status = 'open')
    AND (r.referrer_id = app.user_id() OR app.is_requester(r.need_id))
$$;

CREATE FUNCTION app.is_review_subject(p_user_id uuid, p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE
AS $$
  SELECT coalesce(p_user_id = app.user_id(), false)
    OR (p_organisation_id IS NOT NULL
      AND app.has_organisation_role(p_organisation_id, ARRAY['owner', 'admin']))
$$;

-- The party that wrote a review. A stranger can read the review, but not its referral.
CREATE FUNCTION app.review_writer(p_referral_id uuid, p_author_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN r.referrer_id = p_author_id THEN 'referrer' ELSE 'requester' END
  FROM public.referrals r WHERE r.id = p_referral_id
$$;

-- The name of a public profile. A person without a public need or a result has no profile.
CREATE FUNCTION app.profile_name(p_user_id uuid, p_organisation_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT u.name FROM public.users u
  WHERE u.id = p_user_id AND u.status = 'active' AND app.user_id() IS NOT NULL
    AND (EXISTS (SELECT 1 FROM public.scores s WHERE s.user_id = u.id)
      OR EXISTS (SELECT 1 FROM public.needs n WHERE n.author_id = u.id
        AND n.organisation_id IS NULL AND n.status IN ('published', 'closed')))
  UNION ALL
  SELECT o.name FROM public.organisations o
  WHERE o.id = p_organisation_id AND o.status = 'active' AND app.user_id() IS NOT NULL
    AND (EXISTS (SELECT 1 FROM public.scores s WHERE s.organisation_id = o.id)
      OR EXISTS (SELECT 1 FROM public.needs n WHERE n.organisation_id = o.id
        AND n.status IN ('published', 'closed')))
$$;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['places', 'saved_searches', 'search_alerts', 'reviews',
    'review_appeals', 'scores', 'ai_settings']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
  END LOOP;
END
$$;

-- Makes a query for the text search of PostgreSQL. Each word also finds a longer word.
-- p_any: one word is sufficient. The parser removes all operators from the words.
CREATE FUNCTION app.word_query(p_words text, p_any boolean) RETURNS tsquery
  LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE WHEN p_any THEN replace(q, ' & ', ' | ') ELSE q END::tsquery
  FROM regexp_replace(plainto_tsquery('simple', p_words)::text, '''( |$)', ''':*\1', 'g') q
$$;

GRANT UPDATE (place_id, locality) ON needs TO dh_app;

GRANT SELECT ON places TO dh_app;
CREATE POLICY public_read ON places FOR SELECT TO dh_app USING (true);

GRANT SELECT, INSERT, DELETE ON saved_searches TO dh_app;
GRANT UPDATE (name, filters, alerts) ON saved_searches TO dh_app;
CREATE POLICY actor_all ON saved_searches TO dh_app
  USING (user_id = (SELECT app.user_id())) WITH CHECK (user_id = (SELECT app.user_id()));
GRANT SELECT, INSERT ON search_alerts TO dh_app;
-- The worker sends no alert to the members of the organisation that has the need.
CREATE POLICY system_read ON organisation_members FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');

-- The grant permits only a reply. The system hides a review after an administrator decides.
GRANT SELECT, INSERT ON reviews TO dh_app;
GRANT UPDATE (reply, replied_at, hidden_at) ON reviews TO dh_app;
CREATE POLICY actor_read ON reviews FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (hidden_at IS NULL OR author_id = (SELECT app.user_id())
      OR app.is_review_subject(subject_user_id, subject_organisation_id)
      OR app.is_admin_of(country_code)));
CREATE POLICY party_insert ON reviews FOR INSERT TO dh_app
  WITH CHECK (author_id = (SELECT app.user_id()) AND reply IS NULL AND hidden_at IS NULL
    AND EXISTS (SELECT 1 FROM app.review_subject(referral_id) s
      WHERE s.user_id IS NOT DISTINCT FROM subject_user_id
        AND s.organisation_id IS NOT DISTINCT FROM subject_organisation_id
        AND s.country_code = reviews.country_code));
CREATE POLICY subject_reply ON reviews FOR UPDATE TO dh_app
  USING (app.is_review_subject(subject_user_id, subject_organisation_id))
  WITH CHECK (app.is_review_subject(subject_user_id, subject_organisation_id));

CREATE FUNCTION app.check_review_change() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at AND app.context() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'only the system can hide a review' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER reviews_check_change BEFORE UPDATE ON reviews
  FOR EACH ROW EXECUTE FUNCTION app.check_review_change();

GRANT SELECT, INSERT ON review_appeals TO dh_app;
GRANT UPDATE (status, is_accepted, decision, decided_by, decided_at) ON review_appeals TO dh_app;
CREATE POLICY actor_read ON review_appeals FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL
    AND (user_id = (SELECT app.user_id()) OR app.is_admin_of(country_code)));
CREATE POLICY subject_insert ON review_appeals FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND status = 'open' AND decided_by IS NULL
    AND EXISTS (SELECT 1 FROM reviews r WHERE r.id = review_id
      AND r.country_code = review_appeals.country_code
      AND app.is_review_subject(r.subject_user_id, r.subject_organisation_id)));

GRANT SELECT, INSERT, UPDATE ON scores TO dh_app;
CREATE POLICY actor_read ON scores FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL);

GRANT SELECT, INSERT ON ai_settings TO dh_app;
CREATE POLICY admin_read ON ai_settings FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin()));
CREATE POLICY admin_insert ON ai_settings FOR INSERT TO dh_app
  WITH CHECK ((SELECT app.is_global_admin()) AND updated_by = (SELECT app.user_id()));
