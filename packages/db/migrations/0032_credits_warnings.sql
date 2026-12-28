CREATE TABLE "credit_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"change" integer NOT NULL,
	"created_by" uuid,
	"reason" text,
	"need_id" uuid,
	"bid_need_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_entries_need_id_unique" UNIQUE("need_id"),
	CONSTRAINT "credit_entries_source" CHECK (("credit_entries"."change" = -1 and "credit_entries"."created_by" is null
          and num_nonnulls("credit_entries"."need_id", "credit_entries"."bid_need_id") = 1)
        or ("credit_entries"."change" between -1000 and 1000 and "credit_entries"."change" <> 0
          and "credit_entries"."created_by" is not null and "credit_entries"."reason" is not null
          and num_nonnulls("credit_entries"."need_id", "credit_entries"."bid_need_id") = 0))
);
--> statement-breakpoint
CREATE TABLE "warnings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"reason" text NOT NULL,
	"is_serious" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "free_actions" ALTER COLUMN "need_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "free_actions" ADD COLUMN "bid_need_id" uuid;--> statement-breakpoint
ALTER TABLE "free_actions" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_bid_need_id_needs_id_fk" FOREIGN KEY ("bid_need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warnings" ADD CONSTRAINT "warnings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warnings" ADD CONSTRAINT "warnings_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warnings" ADD CONSTRAINT "warnings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_entries_user_idx" ON "credit_entries" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "credit_entries_bid_need_idx" ON "credit_entries" USING btree ("bid_need_id");--> statement-breakpoint
CREATE INDEX "warnings_user_idx" ON "warnings" USING btree ("user_id","id");--> statement-breakpoint
ALTER TABLE "free_actions" ADD CONSTRAINT "free_actions_bid_need_id_needs_id_fk" FOREIGN KEY ("bid_need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "free_actions_bid_need_idx" ON "free_actions" USING btree ("bid_need_id");--> statement-breakpoint
ALTER TABLE "free_actions" ADD CONSTRAINT "free_actions_use" CHECK (num_nonnulls("free_actions"."need_id", "free_actions"."bid_need_id") = 1
        or ("free_actions"."revoked_at" is not null and num_nonnulls("free_actions"."need_id", "free_actions"."bid_need_id") = 0));--> statement-breakpoint
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['credit_entries', 'warnings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON %I TO dh_owner USING (true) WITH CHECK (true)', v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON %I TO dh_app
      USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system')$policy$,
      v_table);
    EXECUTE format($policy$CREATE POLICY actor_read ON %I FOR SELECT TO dh_app
      USING (user_id = (SELECT app.user_id()) OR (SELECT app.is_global_admin())
        OR country_code = ANY ((SELECT app.admin_countries())::text[]))$policy$, v_table);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO dh_app', v_table);
  END LOOP;
END
$$;
GRANT UPDATE (revoked_at) ON free_actions TO dh_app;

-- The administrator changes one user at a time. A moderator cannot update the row.
CREATE FUNCTION app.lock_user(p_user_id uuid) RETURNS void
  LANGUAGE sql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT 1 FROM public.users WHERE id = p_user_id FOR UPDATE
$$;

CREATE OR REPLACE FUNCTION app.can_publish(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.has_plan(app.user_id())
    OR EXISTS (SELECT 1 FROM public.free_actions f WHERE f.need_id = p_need_id)
    OR EXISTS (SELECT 1 FROM public.credit_entries e WHERE e.need_id = p_need_id)
$$;

CREATE FUNCTION app.can_use_free_bid(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.need_is_open(p_need_id) AND EXISTS (
    SELECT 1 FROM public.needs n JOIN public.countries c ON c.code = n.country_code
    WHERE n.id = p_need_id AND c.free_action_enabled)
$$;

-- A plan, or a free action or a credit that is newer than the last referral for this need.
CREATE FUNCTION app.can_refer(p_need_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.has_plan(app.user_id()) OR EXISTS (
    SELECT 1 FROM (
      SELECT f.created_at FROM public.free_actions f
        WHERE f.user_id = app.user_id() AND f.bid_need_id = p_need_id AND f.revoked_at IS NULL
      UNION ALL
      SELECT e.created_at FROM public.credit_entries e
        WHERE e.user_id = app.user_id() AND e.bid_need_id = p_need_id
    ) used
    WHERE used.created_at > coalesce((
      SELECT max(r.created_at) FROM public.referrals r
      WHERE r.need_id = p_need_id AND r.referrer_id = app.user_id() AND r.source = 'direct'),
      '-infinity'))
$$;

-- One credit of the actor for one need or one referral. The lock stops two uses of one credit.
CREATE FUNCTION app.spend_credit(p_need_id uuid, p_is_bid boolean) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := app.user_id();
BEGIN
  IF v_user IS NULL OR (p_is_bid AND NOT app.need_is_open(p_need_id))
    OR (NOT p_is_bid AND NOT EXISTS (SELECT 1 FROM public.needs n
      WHERE n.id = p_need_id AND n.status = 'draft' AND app.is_requester(n.id)))
  THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.users WHERE id = v_user FOR UPDATE;
  IF coalesce((SELECT sum(e.change) FROM public.credit_entries e WHERE e.user_id = v_user), 0) < 1
  THEN
    RETURN false;
  END IF;
  INSERT INTO public.credit_entries (id, user_id, country_code, change, need_id, bid_need_id)
  SELECT uuidv7(), u.id, u.country_code, -1,
    CASE WHEN NOT p_is_bid THEN p_need_id END, CASE WHEN p_is_bid THEN p_need_id END
  FROM public.users u WHERE u.id = v_user;
  RETURN true;
END
$$;

DROP POLICY actor_insert ON free_actions;
CREATE POLICY actor_insert ON free_actions FOR INSERT TO dh_app
  WITH CHECK (user_id = (SELECT app.user_id()) AND revoked_at IS NULL
    AND CASE WHEN need_id IS NOT NULL THEN app.can_use_free_action(need_id)
      ELSE app.can_use_free_bid(bid_need_id) END);
DROP POLICY referrer_insert ON referrals;
CREATE POLICY referrer_insert ON referrals FOR INSERT TO dh_app
  WITH CHECK (source = 'direct' AND status = 'sent' AND referrer_id = (SELECT app.user_id())
    AND candidate_user_id IS NULL AND consented_at IS NULL AND app.need_is_open(need_id)
    AND app.can_refer(need_id));

-- The requester cancels the need, and the free referral had no result (rule 21.6.6).
CREATE FUNCTION app.return_free_bids() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.free_actions f
  WHERE f.bid_need_id = NEW.id AND f.revoked_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.need_id = NEW.id AND r.referrer_id = f.user_id
      AND r.status NOT IN ('sent', 'consented', 'expired'));
  RETURN NULL;
END
$$;
CREATE TRIGGER needs_return_free_bids AFTER UPDATE OF status ON needs
  FOR EACH ROW WHEN (OLD.status = 'published' AND NEW.status = 'closed')
  EXECUTE FUNCTION app.return_free_bids();

REVOKE ALL ON FUNCTION app.lock_user(uuid), app.can_use_free_bid(uuid), app.can_refer(uuid),
  app.spend_credit(uuid, boolean), app.return_free_bids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_user(uuid), app.can_use_free_bid(uuid), app.can_refer(uuid),
  app.spend_credit(uuid, boolean) TO dh_app;
