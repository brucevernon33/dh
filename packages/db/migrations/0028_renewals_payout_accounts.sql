CREATE TABLE "payout_accounts" (
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"account_ref" text NOT NULL,
	"is_ready" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_accounts_user_id_provider_pk" PRIMARY KEY("user_id","provider")
);
--> statement-breakpoint
CREATE TABLE "plan_renewals" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"charge_ref" text NOT NULL,
	"max_amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "plan_renewals_amount" CHECK ("plan_renewals"."max_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "renewal" text;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_renewals" ADD CONSTRAINT "plan_renewals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_accounts_ref_idx" ON "payout_accounts" USING btree ("provider","account_ref");--> statement-breakpoint
CREATE INDEX "plan_renewals_due_idx" ON "plan_renewals" USING btree ("next_attempt_at") WHERE "plan_renewals"."stopped_at" is null;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_renewal" CHECK ("payments"."renewal" is null or ("payments"."kind" = 'plan' and "payments"."renewal" in ('consent', 'charge')));--> statement-breakpoint
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['plan_renewals', 'payout_accounts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO dh_app', v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
    EXECUTE format($policy$CREATE POLICY actor_read ON public.%I FOR SELECT TO dh_app
      USING (user_id = (SELECT app.user_id()))$policy$, v_table);
  END LOOP;
END
$$;
GRANT UPDATE (provider, charge_ref, max_amount, currency, consented_at, next_attempt_at, stopped_at)
  ON plan_renewals TO dh_app;
GRANT UPDATE (is_ready) ON payout_accounts TO dh_app;

-- The erasure of a person changes the address to one that is not verified. A key change does not.
CREATE FUNCTION app.erase_provider_links() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.plan_renewals WHERE user_id = NEW.id;
  DELETE FROM public.payout_accounts WHERE user_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_erase_provider_links AFTER UPDATE OF email ON users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email AND OLD.email_verified
    AND NOT NEW.email_verified)
  EXECUTE FUNCTION app.erase_provider_links();
REVOKE ALL ON FUNCTION app.erase_provider_links() FROM PUBLIC;
