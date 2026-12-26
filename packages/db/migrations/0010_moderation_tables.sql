CREATE TYPE "public"."erasure_reason" AS ENUM('time', 'privacy', 'illegal');--> statement-breakpoint
CREATE TYPE "public"."moderation_target" AS ENUM('need', 'review', 'user', 'organisation');--> statement-breakpoint
CREATE TYPE "public"."removal_kind" AS ENUM('hidden', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."report_reason" AS ENUM('spam', 'false_information', 'illegal', 'hateful', 'no_consent', 'fraud', 'other');--> statement-breakpoint
CREATE TABLE "appeals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"removal_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"reason" text NOT NULL,
	"status" "dispute_status" DEFAULT 'open' NOT NULL,
	"is_accepted" boolean,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appeals_removal_id_unique" UNIQUE("removal_id")
);
--> statement-breakpoint
CREATE TABLE "removals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"target_type" "moderation_target" NOT NULL,
	"target_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"kind" "removal_kind" NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"previous_status" text,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"erasure_reason" "erasure_reason",
	"erasure_requested_by" uuid,
	"erasure_approved_by" uuid,
	"erased_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "removals_kind" CHECK ("removals"."kind" = 'deleted' or "removals"."target_type" in ('need', 'review')),
	CONSTRAINT "removals_erasure" CHECK (("removals"."erasure_reason" is null) = ("removals"."erasure_requested_by" is null)
        and ("removals"."erasure_requested_by" is null or "removals"."kind" = 'deleted')
        and ("removals"."erasure_approved_by" is null or "removals"."erasure_requested_by" is not null)
        and ("removals"."erased_at" is null or ("removals"."erasure_approved_by" is not null and "removals"."ended_at" is null))),
	CONSTRAINT "removals_second_person" CHECK ("removals"."erasure_approved_by" <> "removals"."erasure_requested_by")
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"reporter_id" uuid NOT NULL,
	"target_type" "moderation_target" NOT NULL,
	"target_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"reason" "report_reason" NOT NULL,
	"details" text,
	"status" "dispute_status" DEFAULT 'open' NOT NULL,
	"is_accepted" boolean,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "needs" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_removal_id_removals_id_fk" FOREIGN KEY ("removal_id") REFERENCES "public"."removals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_erasure_requested_by_users_id_fk" FOREIGN KEY ("erasure_requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removals" ADD CONSTRAINT "removals_erasure_approved_by_users_id_fk" FOREIGN KEY ("erasure_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appeals_status_idx" ON "appeals" USING btree ("status","id");--> statement-breakpoint
CREATE UNIQUE INDEX "removals_active_idx" ON "removals" USING btree ("target_type","target_id") WHERE "removals"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "removals_country_idx" ON "removals" USING btree ("country_code","id");--> statement-breakpoint
CREATE INDEX "removals_erasure_idx" ON "removals" USING btree ("created_at") WHERE "removals"."erasure_approved_by" is not null and "removals"."erased_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_open_idx" ON "reports" USING btree ("reporter_id","target_type","target_id") WHERE "reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "reports_target_idx" ON "reports" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "reports_country_status_idx" ON "reports" USING btree ("country_code","status","id");