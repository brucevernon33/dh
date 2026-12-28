CREATE TABLE "country_shares" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"requester_country" text NOT NULL,
	"referrer_country" text NOT NULL,
	"share_bps" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "country_shares_value" CHECK ("country_shares"."share_bps" between 0 and 10000),
	CONSTRAINT "country_shares_pair" CHECK ("country_shares"."requester_country" <> "country_shares"."referrer_country")
);
--> statement-breakpoint
CREATE TABLE "partner_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"partner_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"month" text NOT NULL,
	"currency" text NOT NULL,
	"lines" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_reports_month" CHECK ("partner_reports"."month" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "country_shares" ADD CONSTRAINT "country_shares_requester_country_countries_code_fk" FOREIGN KEY ("requester_country") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "country_shares" ADD CONSTRAINT "country_shares_referrer_country_countries_code_fk" FOREIGN KEY ("referrer_country") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "country_shares" ADD CONSTRAINT "country_shares_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_reports" ADD CONSTRAINT "partner_reports_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_reports" ADD CONSTRAINT "partner_reports_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_reports" ADD CONSTRAINT "partner_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "country_shares_pair_idx" ON "country_shares" USING btree ("requester_country","referrer_country","created_at");--> statement-breakpoint
CREATE INDEX "partner_reports_month_idx" ON "partner_reports" USING btree ("partner_id","month","id");--> statement-breakpoint
ALTER TABLE partner_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_reports FORCE ROW LEVEL SECURITY;
ALTER TABLE country_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE country_shares FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON partner_reports TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON country_shares TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY system_all ON partner_reports TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY system_all ON country_shares TO dh_app
  USING ((SELECT app.context()) = 'system') WITH CHECK ((SELECT app.context()) = 'system');
CREATE POLICY actor_read ON partner_reports FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR country_code = ANY ((SELECT app.admin_countries())::text[])
    OR EXISTS (SELECT 1 FROM partners p
      WHERE p.id = partner_id AND p.owner_id = (SELECT app.user_id())));
CREATE POLICY owner_insert ON partner_reports FOR INSERT TO dh_app
  WITH CHECK (created_by = (SELECT app.user_id()) AND EXISTS (SELECT 1 FROM partners p
    WHERE p.id = partner_id AND p.owner_id = (SELECT app.user_id())
      AND p.country_code = partner_reports.country_code AND p.status = 'active'));
CREATE POLICY admin_read ON country_shares FOR SELECT TO dh_app
  USING ((SELECT app.is_global_admin())
    OR requester_country = ANY ((SELECT app.admin_countries())::text[])
    OR referrer_country = ANY ((SELECT app.admin_countries())::text[]));
GRANT SELECT, INSERT ON partner_reports, country_shares TO dh_app;
