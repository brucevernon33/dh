CREATE TYPE "public"."network_result" AS ENUM('clear', 'blocked', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."privacy_kind" AS ENUM('correct', 'delete');--> statement-breakpoint
CREATE TYPE "public"."sign_up_status" AS ENUM('approved', 'waiting', 'refused');--> statement-breakpoint
CREATE TABLE "network_exceptions" (
	"ip_key" text PRIMARY KEY NOT NULL,
	"country_code" text NOT NULL,
	"max_accounts" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "network_exceptions_max" CHECK ("network_exceptions"."max_accounts" between 6 and 10000)
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"kind" "privacy_kind" NOT NULL,
	"details" text,
	"status" "dispute_status" DEFAULT 'open' NOT NULL,
	"is_accepted" boolean,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sign_ups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid,
	"email" text,
	"ip_key" text,
	"network" "network_result" NOT NULL,
	"status" "sign_up_status" NOT NULL,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sign_ups_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "network_exceptions" ADD CONSTRAINT "network_exceptions_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_exceptions" ADD CONSTRAINT "network_exceptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_ups" ADD CONSTRAINT "sign_ups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_ups" ADD CONSTRAINT "sign_ups_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_requests_open_idx" ON "privacy_requests" USING btree ("user_id","kind") WHERE "privacy_requests"."status" = 'open';--> statement-breakpoint
CREATE INDEX "privacy_requests_country_status_idx" ON "privacy_requests" USING btree ("country_code","status","id");--> statement-breakpoint
CREATE INDEX "sign_ups_ip_idx" ON "sign_ups" USING btree ("ip_key");--> statement-breakpoint
CREATE INDEX "sign_ups_email_idx" ON "sign_ups" USING btree ("email") WHERE "sign_ups"."user_id" is null;--> statement-breakpoint
CREATE INDEX "sign_ups_waiting_idx" ON "sign_ups" USING btree ("id") WHERE "sign_ups"."status" = 'waiting';