ALTER TYPE "public"."moderation_target" ADD VALUE 'agent';--> statement-breakpoint
CREATE TABLE "contact_views" (
	"referral_id" uuid NOT NULL,
	"viewer_id" uuid NOT NULL,
	"views" integer DEFAULT 1 NOT NULL,
	"first_viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_views_referral_id_viewer_id_pk" PRIMARY KEY("referral_id","viewer_id")
);
--> statement-breakpoint
ALTER TABLE "contact_views" ADD CONSTRAINT "contact_views_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_views" ADD CONSTRAINT "contact_views_viewer_id_users_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE contact_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_views FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON contact_views TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_read ON contact_views FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
GRANT SELECT ON contact_views TO dh_app;

-- Saves that the current person saw the contact data. It ignores a referral that they cannot see.
CREATE FUNCTION app.save_contact_views(p_ids uuid[]) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  INSERT INTO public.contact_views (referral_id, viewer_id)
  SELECT r.id, app.user_id() FROM public.referrals r
  WHERE r.id = ANY (p_ids) AND app.user_id() IS NOT NULL AND app.can_read_candidate(r.id)
  ORDER BY r.id
  ON CONFLICT (referral_id, viewer_id) DO UPDATE
    SET views = contact_views.views + 1, last_viewed_at = now()
$$;

-- The referrer and the referred person learn when the requester first saw the data.
CREATE FUNCTION app.contact_seen_at(p_id uuid) RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT min(v.first_viewed_at) FROM public.contact_views v
  JOIN public.referrals r ON r.id = v.referral_id
  WHERE r.id = p_id AND app.user_id() IN (r.referrer_id, r.candidate_user_id)
$$;

CREATE OR REPLACE FUNCTION app.item_country(p_type moderation_target, p_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_type::text
    WHEN 'need' THEN (SELECT n.country_code FROM public.needs n WHERE n.id = p_id)
    WHEN 'review' THEN (SELECT r.country_code FROM public.reviews r WHERE r.id = p_id)
    WHEN 'user' THEN (SELECT u.country_code FROM public.users u WHERE u.id = p_id)
    WHEN 'agent' THEN (SELECT a.country_code FROM public.agents a WHERE a.id = p_id)
    WHEN 'opportunity' THEN
      (SELECT o.country_code FROM public.opportunities o WHERE o.id = p_id)
    WHEN 'organisation' THEN
      (SELECT o.country_code FROM public.organisations o WHERE o.id = p_id) END
$$;
CREATE OR REPLACE FUNCTION app.owns_item(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(CASE p_type::text
    WHEN 'need' THEN app.is_requester(p_id)
    WHEN 'review' THEN
      (SELECT r.author_id = app.user_id() FROM public.reviews r WHERE r.id = p_id)
    WHEN 'user' THEN p_id = app.user_id()
    WHEN 'agent' THEN app.controls_agent(p_id)
    WHEN 'opportunity' THEN
      (SELECT o.author_id = app.user_id() FROM public.opportunities o WHERE o.id = p_id)
    WHEN 'organisation' THEN app.has_organisation_role(p_id, ARRAY['owner', 'admin']) END, false)
$$;
CREATE OR REPLACE FUNCTION app.is_public_item(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.user_id() IS NOT NULL AND CASE p_type::text
    WHEN 'need' THEN EXISTS (SELECT 1 FROM public.needs n
      WHERE n.id = p_id AND n.status IN ('published', 'closed') AND n.hidden_at IS NULL)
    WHEN 'review' THEN EXISTS (SELECT 1 FROM public.reviews r
      WHERE r.id = p_id AND r.hidden_at IS NULL)
    WHEN 'agent' THEN EXISTS (SELECT 1 FROM public.agent_offers f
      JOIN public.agents a ON a.id = f.agent_id
      WHERE a.id = p_id AND a.status = 'active' AND f.stopped_at IS NULL)
    WHEN 'opportunity' THEN EXISTS (SELECT 1 FROM public.opportunities o
      WHERE o.id = p_id AND o.status = 'public' AND o.hidden_at IS NULL)
    WHEN 'user' THEN EXISTS (SELECT 1 FROM app.profile_name(p_id, NULL))
    WHEN 'organisation' THEN EXISTS (SELECT 1 FROM app.profile_name(NULL, p_id)) END
$$;

REVOKE ALL ON FUNCTION app.save_contact_views(uuid[]), app.contact_seen_at(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.save_contact_views(uuid[]), app.contact_seen_at(uuid) TO dh_app;
