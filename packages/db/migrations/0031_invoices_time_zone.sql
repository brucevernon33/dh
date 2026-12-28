CREATE TABLE "invoices" (
	"payment_id" uuid PRIMARY KEY NOT NULL,
	"country_code" text NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"seller" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "countries" ADD COLUMN "invoice_seller" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_idx" ON "invoices" USING btree ("country_code","year","number");--> statement-breakpoint
ALTER TABLE "countries" ADD CONSTRAINT "countries_invoice_seller" CHECK (length("countries"."invoice_seller") between 10 and 1000);--> statement-breakpoint
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON invoices TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_all ON invoices TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
-- The policy of the payments selects the rows.
CREATE POLICY actor_read ON invoices FOR SELECT TO dh_app
  USING (EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_id));
GRANT SELECT ON invoices TO dh_app;
GRANT UPDATE (invoice_seller) ON countries TO dh_app;

-- The lock gives one number at a time in each country. Thus, the numbers have no gap.
CREATE FUNCTION app.add_invoice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_year integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice:' || NEW.country_code, 0));
  SELECT extract(year FROM NEW.paid_at AT TIME ZONE c.time_zone)::integer INTO v_year
    FROM public.countries c WHERE c.code = NEW.country_code;
  INSERT INTO public.invoices (payment_id, country_code, year, number, seller)
  SELECT NEW.id, NEW.country_code, v_year,
    coalesce((SELECT max(i.number) FROM public.invoices i
      WHERE i.country_code = NEW.country_code AND i.year = v_year), 0) + 1, c.invoice_seller
  FROM public.countries c WHERE c.code = NEW.country_code
  ON CONFLICT (payment_id) DO NOTHING;
  RETURN NULL;
END
$$;
CREATE TRIGGER payments_invoice AFTER INSERT OR UPDATE OF paid_at ON payments
  FOR EACH ROW WHEN (NEW.paid_at IS NOT NULL) EXECUTE FUNCTION app.add_invoice();
INSERT INTO invoices (payment_id, country_code, year, number)
SELECT p.id, p.country_code, y.year,
  row_number() OVER (PARTITION BY p.country_code, y.year ORDER BY p.paid_at, p.id)
FROM payments p JOIN countries c ON c.code = p.country_code
  CROSS JOIN LATERAL (SELECT extract(year FROM p.paid_at AT TIME ZONE c.time_zone)::integer) y(year)
WHERE p.paid_at IS NOT NULL;

CREATE FUNCTION app.set_time_zone(p_time_zone text) RETURNS void
  LANGUAGE sql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.users SET time_zone = p_time_zone
  WHERE id = app.user_id() AND app.partner_id() IS NULL
    AND (p_time_zone IS NULL OR length(p_time_zone) <= 60)
$$;
REVOKE ALL ON FUNCTION app.add_invoice(), app.set_time_zone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_time_zone(text) TO dh_app;
