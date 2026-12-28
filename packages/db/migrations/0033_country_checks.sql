CREATE TABLE "country_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"source" text NOT NULL,
	"found_country" text NOT NULL,
	"decision" text,
	"reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "country_checks_source" CHECK ("country_checks"."source" in ('phone', 'payment')),
	CONSTRAINT "country_checks_found" CHECK ("country_checks"."found_country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "country_checks_decision" CHECK (("country_checks"."decision" is null) = ("country_checks"."decided_at" is null)
        and ("country_checks"."decision" is null or "country_checks"."decision" in ('keep', 'move')))
);
--> statement-breakpoint
ALTER TABLE "countries" ADD COLUMN "calling_code" text;--> statement-breakpoint
ALTER TABLE "country_checks" ADD CONSTRAINT "country_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "country_checks" ADD CONSTRAINT "country_checks_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "country_checks" ADD CONSTRAINT "country_checks_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "country_checks_open_idx" ON "country_checks" USING btree ("user_id","source") WHERE "country_checks"."decided_at" is null;--> statement-breakpoint
CREATE INDEX "country_checks_country_idx" ON "country_checks" USING btree ("country_code","id");--> statement-breakpoint
UPDATE countries SET calling_code = CASE code WHEN 'IN' THEN '91' WHEN 'US' THEN '1' END
  WHERE code IN ('IN', 'US');
ALTER TABLE country_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE country_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON country_checks TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_all ON country_checks TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY actor_read ON country_checks FOR SELECT TO dh_app
  USING (user_id = (SELECT app.user_id()) OR (SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[]));
GRANT SELECT, UPDATE (decision, reason, decided_by, decided_at) ON country_checks TO dh_app;

-- Opens one check for each source. An equal country closes it. A decision to keep the country stays.
CREATE FUNCTION app.open_country_check(p_user_id uuid, p_source text, p_found text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_country text;
BEGIN
  IF app.context() NOT IN ('system', 'identity') THEN
    RAISE EXCEPTION 'only the platform opens a country check' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT country_code INTO v_country FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF v_country = p_found THEN
    UPDATE public.country_checks SET decision = 'keep', decided_at = now(),
      reason = 'The countries are the same now.'
    WHERE user_id = p_user_id AND source = p_source AND decided_at IS NULL;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.country_checks c
    WHERE c.user_id = p_user_id AND c.source = p_source AND c.found_country = p_found
      AND c.country_code = v_country AND c.decision = 'keep')
  THEN
    RETURN;
  END IF;
  INSERT INTO public.country_checks (id, user_id, country_code, source, found_country)
  VALUES (uuidv7(), p_user_id, v_country, p_source, p_found)
  ON CONFLICT (user_id, source) WHERE decided_at IS NULL
    DO UPDATE SET found_country = excluded.found_country;
END
$$;

-- Gets only the first digits of the number. Without a calling code of the country, there is no check.
CREATE FUNCTION app.check_phone_country(p_user_id uuid, p_digits text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_own record;
BEGIN
  SELECT c.code, c.calling_code INTO v_own
    FROM public.users u JOIN public.countries c ON c.code = u.country_code WHERE u.id = p_user_id;
  IF v_own.calling_code IS NULL THEN
    RETURN;
  END IF;
  PERFORM app.open_country_check(p_user_id, 'phone', CASE
    WHEN starts_with(p_digits, v_own.calling_code) THEN v_own.code
    ELSE coalesce((SELECT c.code FROM public.countries c
      WHERE starts_with(p_digits, c.calling_code)
      ORDER BY length(c.calling_code) DESC, c.status = 'active' DESC, c.code LIMIT 1), 'ZZ') END);
END
$$;

CREATE FUNCTION app.move_user(p_user_id uuid, p_country text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF app.context() <> 'system' THEN
    RAISE EXCEPTION 'only the platform moves a user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.users SET country_code = p_country, time_zone = NULL, updated_at = now()
  WHERE id = p_user_id
    AND EXISTS (SELECT 1 FROM public.countries c WHERE c.code = p_country AND c.status = 'active');
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION app.open_country_check(uuid, text, text),
  app.check_phone_country(uuid, text), app.move_user(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.open_country_check(uuid, text, text),
  app.check_phone_country(uuid, text), app.move_user(uuid, text) TO dh_app;
