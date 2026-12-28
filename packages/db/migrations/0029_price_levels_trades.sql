CREATE TABLE "price_levels" (
	"country_code" text NOT NULL,
	"min_paid_users" integer NOT NULL,
	"plan_price" bigint NOT NULL,
	"proposed_at" timestamp with time zone,
	CONSTRAINT "price_levels_country_code_min_paid_users_pk" PRIMARY KEY("country_code","min_paid_users"),
	CONSTRAINT "price_levels_values" CHECK ("price_levels"."min_paid_users" > 0 and "price_levels"."plan_price" > 0)
);
--> statement-breakpoint
ALTER TABLE "countries" ADD COLUMN "refund_rules" text;--> statement-breakpoint
ALTER TABLE "price_levels" ADD CONSTRAINT "price_levels_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "countries" ADD CONSTRAINT "countries_refund_rules" CHECK (length("countries"."refund_rules") between 20 and 4000);--> statement-breakpoint
ALTER TABLE price_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_levels FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON price_levels TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_all ON price_levels TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY admin_read ON price_levels FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
GRANT SELECT, INSERT, DELETE, UPDATE (proposed_at) ON price_levels TO dh_app;
GRANT UPDATE (refund_rules) ON countries TO dh_app;

-- The exact amount stays private (rule 21.1.9). The steps are 1, 2, 5 and 10.
CREATE FUNCTION app.price_range(p_amount bigint, OUT lowest bigint, OUT highest bigint)
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN p_amount < 2 * base THEN base WHEN p_amount < 5 * base THEN 2 * base
      ELSE 5 * base END,
    CASE WHEN p_amount < 2 * base THEN 2 * base WHEN p_amount < 5 * base THEN 5 * base
      ELSE 10 * base END
  FROM (SELECT (10::numeric ^ (length(p_amount::text) - 1))::bigint AS base) steps
$$;

-- A signed-in person sees completed trades without the parties, the title or the text (rule 21.1.6).
CREATE FUNCTION app.completed_trades(p_country text, p_before uuid, p_limit integer)
  RETURNS TABLE (id uuid, kind text, category text, country_code text, currency text,
    lowest bigint, highest bigint, completed_on date)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT t.id, t.kind, t.category, t.country_code, t.currency, r.lowest, r.highest,
    (t.ended_at AT TIME ZONE 'UTC')::date
  FROM (
    (SELECT f.id, 'referral' AS kind, n.category, f.country_code, n.currency,
        coalesce(n.accepted_fee, 0) + coalesce(n.success_fee, 0) AS amount,
        f.status_changed_at AS ended_at
      FROM public.referrals f JOIN public.needs n ON n.id = f.need_id
      WHERE f.status = 'successful' AND n.test_partner_id IS NULL AND n.hidden_at IS NULL
        AND app.referral_is_paid(f.id)
        AND (p_country IS NULL OR f.country_code = p_country)
        AND (p_before IS NULL OR f.id < p_before)
      ORDER BY f.id DESC LIMIT p_limit)
    UNION ALL
    (SELECT o.id, 'agent_sale', a.category, o.country_code, o.currency, o.price, o.ended_at
      FROM public.agent_orders o JOIN public.agent_offers a ON a.id = o.offer_id
      WHERE o.status = 'passed' AND NOT o.on_hold
        AND (p_country IS NULL OR o.country_code = p_country)
        AND (p_before IS NULL OR o.id < p_before)
      ORDER BY o.id DESC LIMIT p_limit)
  ) t CROSS JOIN LATERAL app.price_range(t.amount) r
  WHERE app.user_id() IS NOT NULL
  ORDER BY t.id DESC LIMIT least(p_limit, 101)
$$;
REVOKE ALL ON FUNCTION app.price_range(bigint), app.completed_trades(text, uuid, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.completed_trades(text, uuid, integer) TO dh_app;
