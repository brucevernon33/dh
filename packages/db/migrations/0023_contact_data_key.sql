CREATE TABLE "contact_data_keys" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"wrapped" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_data_keys_one" CHECK ("contact_data_keys"."id" = 1),
	CONSTRAINT "contact_data_keys_wrapped" CHECK ("contact_data_keys"."wrapped" ~ '^k1[.]')
);
--> statement-breakpoint
-- Only the services read the wrapped key. Only the owner changes it.
ALTER TABLE contact_data_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contact_data_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY owner_all ON contact_data_keys TO dh_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT ON contact_data_keys TO dh_app;
--> statement-breakpoint
CREATE POLICY system_read ON contact_data_keys FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
