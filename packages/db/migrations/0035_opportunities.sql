CREATE TYPE "public"."opportunity_request_status" AS ENUM('waiting', 'accepted', 'refused');--> statement-breakpoint
CREATE TYPE "public"."opportunity_status" AS ENUM('waiting', 'public', 'stopped');--> statement-breakpoint
ALTER TYPE "public"."moderation_target" ADD VALUE 'opportunity';--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"author_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"city" text,
	"names_person" boolean NOT NULL,
	"status" "opportunity_status" NOT NULL,
	"consent_key" text,
	"consented_at" timestamp with time zone,
	"ends_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"stopped_by" text,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunities_consent_key_unique" UNIQUE("consent_key"),
	CONSTRAINT "opportunities_consent" CHECK (not "opportunities"."names_person" or "opportunities"."status" <> 'public' or "opportunities"."consented_at" is not null),
	CONSTRAINT "opportunities_stopped" CHECK (("opportunities"."status" = 'stopped') = ("opportunities"."stopped_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "opportunity_candidates" (
	"opportunity_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" integer DEFAULT 0 NOT NULL,
	"codes_sent" integer DEFAULT 0 NOT NULL,
	"codes_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_candidates_encrypted" CHECK ("opportunity_candidates"."name" ~ '^v1[.]' and "opportunity_candidates"."email" ~ '^v1[.]')
);
--> statement-breakpoint
CREATE TABLE "opportunity_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"need_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"status" "opportunity_request_status" DEFAULT 'waiting' NOT NULL,
	"referral_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "removals" DROP CONSTRAINT "removals_kind";--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_candidates" ADD CONSTRAINT "opportunity_candidates_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_requests" ADD CONSTRAINT "opportunity_requests_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_requests" ADD CONSTRAINT "opportunity_requests_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_requests" ADD CONSTRAINT "opportunity_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_requests" ADD CONSTRAINT "opportunity_requests_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opportunities_status_idx" ON "opportunities" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "opportunities_author_idx" ON "opportunities" USING btree ("author_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_requests_need_idx" ON "opportunity_requests" USING btree ("opportunity_id","need_id");--> statement-breakpoint
CREATE INDEX "opportunity_requests_person_idx" ON "opportunity_requests" USING btree ("created_by","created_at");--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_kind" CHECK ("removals"."kind" = 'deleted' or "removals"."target_type"::text in ('need', 'review', 'opportunity'));--> statement-breakpoint
ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;
ALTER TABLE opportunity_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunity_candidates FORCE ROW LEVEL SECURITY;
ALTER TABLE opportunity_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunity_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON opportunities TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON opportunity_candidates TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON opportunity_requests TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_all ON opportunities TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY system_all ON opportunity_candidates TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY system_all ON opportunity_requests TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');

-- The consent page finds only the row of its link.
CREATE POLICY consent_read ON opportunities FOR SELECT TO dh_app
  USING (consent_key = (SELECT app.consent_key()));
CREATE POLICY actor_read ON opportunities FOR SELECT TO dh_app
  USING (author_id = (SELECT app.user_id())
    OR (SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[])
    OR (status = 'public' AND hidden_at IS NULL AND ends_at > now()
      AND (SELECT app.user_id()) IS NOT NULL AND (SELECT app.test_partner_id()) IS NULL));
-- Only the author sees the person, and no administrator.
CREATE POLICY author_read ON opportunity_candidates FOR SELECT TO dh_app
  USING (EXISTS (SELECT 1 FROM opportunities o
    WHERE o.id = opportunity_id AND o.author_id = (SELECT app.user_id())));
CREATE POLICY actor_read ON opportunity_requests FOR SELECT TO dh_app
  USING (created_by = (SELECT app.user_id())
    OR EXISTS (SELECT 1 FROM opportunities o
      WHERE o.id = opportunity_id AND o.author_id = (SELECT app.user_id())));
-- A requester with a request continues to see the opportunity after its end.
CREATE FUNCTION app.asked_for_opportunity(p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.opportunity_requests r
    WHERE r.opportunity_id = p_id AND r.created_by = app.user_id())
$$;
CREATE POLICY requester_read ON opportunities FOR SELECT TO dh_app
  USING (hidden_at IS NULL AND app.asked_for_opportunity(id));

GRANT SELECT, INSERT, UPDATE ON opportunities, opportunity_requests TO dh_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON opportunity_candidates TO dh_app;

-- The name of the author, if the current person can see the opportunity.
CREATE FUNCTION app.opportunity_author(p_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT u.name FROM public.opportunities o JOIN public.users u ON u.id = o.author_id
  WHERE o.id = p_id AND (o.author_id = app.user_id() OR app.context() = 'system'
    OR app.is_admin_of(o.country_code) OR app.asked_for_opportunity(o.id)
    OR (o.status = 'public' AND o.hidden_at IS NULL AND app.user_id() IS NOT NULL))
$$;

-- The author locks the row before a referral. Thus, a removal of the consent waits or comes first.
CREATE FUNCTION app.lock_opportunity(p_id uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce((SELECT o.status = 'public' AND o.hidden_at IS NULL FROM public.opportunities o
    WHERE o.id = p_id AND o.author_id = app.user_id() FOR UPDATE), false)
$$;

-- The new value of the type is a text here, because this transaction cannot use it.
CREATE OR REPLACE FUNCTION app.item_country(p_type moderation_target, p_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_type::text
    WHEN 'need' THEN (SELECT n.country_code FROM public.needs n WHERE n.id = p_id)
    WHEN 'review' THEN (SELECT r.country_code FROM public.reviews r WHERE r.id = p_id)
    WHEN 'user' THEN (SELECT u.country_code FROM public.users u WHERE u.id = p_id)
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
    WHEN 'opportunity' THEN EXISTS (SELECT 1 FROM public.opportunities o
      WHERE o.id = p_id AND o.status = 'public' AND o.hidden_at IS NULL)
    WHEN 'user' THEN EXISTS (SELECT 1 FROM app.profile_name(p_id, NULL))
    WHEN 'organisation' THEN EXISTS (SELECT 1 FROM app.profile_name(NULL, p_id)) END
$$;

CREATE FUNCTION app.apply_opportunity_removal() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_removed boolean := NEW.ended_at IS NULL;
BEGIN
  -- An opportunity stays hidden while it or its author has a different active removal.
  UPDATE public.opportunities o SET hidden_at = CASE WHEN v_removed THEN now() END
  WHERE CASE NEW.target_type::text WHEN 'user' THEN o.author_id = NEW.target_id
      WHEN 'opportunity' THEN o.id = NEW.target_id ELSE false END
    AND NOT EXISTS (SELECT 1 FROM public.removals r WHERE r.ended_at IS NULL AND r.id <> NEW.id
      AND ((r.target_type::text = 'opportunity' AND r.target_id = o.id)
        OR (r.target_type::text = 'user' AND r.target_id = o.author_id)));
  IF NEW.erased_at IS NOT NULL THEN
    DELETE FROM public.opportunity_candidates c USING public.opportunities o
      WHERE o.id = c.opportunity_id AND CASE NEW.target_type::text
        WHEN 'user' THEN o.author_id = NEW.target_id ELSE o.id = NEW.target_id END;
    UPDATE public.opportunities o SET title = 'Erased', description = 'Erased',
      category = 'Erased', city = NULL, status = 'stopped',
      stopped_at = coalesce(o.stopped_at, now()), stopped_by = coalesce(o.stopped_by, 'system')
    WHERE CASE NEW.target_type::text WHEN 'user' THEN o.author_id = NEW.target_id
      ELSE o.id = NEW.target_id END;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_apply_opportunity AFTER INSERT OR UPDATE ON removals
  FOR EACH ROW WHEN (NEW.target_type::text IN ('user', 'opportunity'))
  EXECUTE FUNCTION app.apply_opportunity_removal();

REVOKE ALL ON FUNCTION app.asked_for_opportunity(uuid), app.opportunity_author(uuid),
  app.lock_opportunity(uuid), app.apply_opportunity_removal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.asked_for_opportunity(uuid), app.opportunity_author(uuid),
  app.lock_opportunity(uuid) TO dh_app;
