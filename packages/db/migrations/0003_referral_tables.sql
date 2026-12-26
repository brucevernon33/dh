CREATE TYPE "public"."dispute_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."need_status" AS ENUM('draft', 'pending_approval', 'published', 'closed');--> statement-breakpoint
CREATE TYPE "public"."need_type" AS ENUM('service', 'lead', 'job', 'referral', 'other');--> statement-breakpoint
CREATE TYPE "public"."referral_party" AS ENUM('requester', 'referrer', 'candidate', 'administrator', 'system');--> statement-breakpoint
CREATE TYPE "public"."referral_source" AS ENUM('direct', 'link');--> statement-breakpoint
CREATE TYPE "public"."referral_status" AS ENUM('sent', 'consented', 'accepted', 'in_progress', 'successful', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "public"."reward_type" AS ENUM('accepted', 'success', 'both');--> statement-breakpoint
ALTER TYPE "public"."audit_actor_type" ADD VALUE 'candidate';--> statement-breakpoint
CREATE TABLE "consent_codes" (
	"referral_id" uuid PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_count" integer DEFAULT 1 NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disputes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"referral_id" uuid NOT NULL,
	"opened_by" uuid NOT NULL,
	"opened_as" "referral_party" NOT NULL,
	"country_code" text NOT NULL,
	"reason" text NOT NULL,
	"status" "dispute_status" DEFAULT 'open' NOT NULL,
	"decided_for" "referral_party",
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "disputes_referral_id_unique" UNIQUE("referral_id"),
	CONSTRAINT "disputes_opened_as" CHECK ("disputes"."opened_as" in ('requester', 'referrer')),
	CONSTRAINT "disputes_decided_for" CHECK ("disputes"."decided_for" is null or "disputes"."decided_for" in ('requester', 'referrer'))
);
--> statement-breakpoint
CREATE TABLE "event_deliveries" (
	"event_id" uuid NOT NULL,
	"consumer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_deliveries_event_id_consumer_pk" PRIMARY KEY("event_id","consumer")
);
--> statement-breakpoint
CREATE TABLE "needs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"author_id" uuid NOT NULL,
	"organisation_id" uuid,
	"type" "need_type" NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"country_code" text NOT NULL,
	"city" text,
	"remote" boolean DEFAULT false NOT NULL,
	"reward_type" "reward_type" NOT NULL,
	"accepted_fee" bigint,
	"success_fee" bigint,
	"currency" text NOT NULL,
	"success_conditions" text NOT NULL,
	"protection_days" integer DEFAULT 180 NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" "need_status" DEFAULT 'draft' NOT NULL,
	"return_reason" text,
	"payment_confirmed_at" timestamp with time zone,
	"approved_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "needs_reward" CHECK (("needs"."accepted_fee" is not null) = ("needs"."reward_type" in ('accepted', 'both'))
        and ("needs"."success_fee" is not null) = ("needs"."reward_type" in ('success', 'both'))
        and coalesce("needs"."accepted_fee", 1) > 0 and coalesce("needs"."success_fee", 1) > 0),
	CONSTRAINT "needs_protection_days" CHECK ("needs"."protection_days" between 1 and 730),
	CONSTRAINT "needs_published" CHECK ("needs"."status" <> 'published' or "needs"."payment_confirmed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "referral_candidates" (
	"referral_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone_number" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_candidates_encrypted" CHECK ("referral_candidates"."name" ~ '^v1[.]' and "referral_candidates"."email" ~ '^v1[.]'
        and coalesce("referral_candidates"."phone_number", 'v1.') ~ '^v1[.]')
);
--> statement-breakpoint
CREATE TABLE "referral_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"need_id" uuid NOT NULL,
	"referrer_id" uuid NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_links_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "referrals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"need_id" uuid NOT NULL,
	"referrer_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"status" "referral_status" NOT NULL,
	"source" "referral_source" NOT NULL,
	"link_id" uuid,
	"candidate_user_id" uuid,
	"candidate_key" text NOT NULL,
	"consent_key" text,
	"note" text,
	"reason" text,
	"closed_by" "referral_party",
	"expires_at" timestamp with time zone NOT NULL,
	"protected_until" timestamp with time zone NOT NULL,
	"consented_at" timestamp with time zone,
	"consent_removed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_consent_key_unique" UNIQUE("consent_key")
);
--> statement-breakpoint
ALTER TABLE "consent_codes" ADD CONSTRAINT "consent_codes_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "needs" ADD CONSTRAINT "needs_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "needs" ADD CONSTRAINT "needs_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "needs" ADD CONSTRAINT "needs_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "needs" ADD CONSTRAINT "needs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_candidates" ADD CONSTRAINT "referral_candidates_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_links" ADD CONSTRAINT "referral_links_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_links" ADD CONSTRAINT "referral_links_referrer_id_users_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_id_users_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_link_id_referral_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."referral_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_candidate_user_id_users_id_fk" FOREIGN KEY ("candidate_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "disputes_country_status_idx" ON "disputes" USING btree ("country_code","status","id");--> statement-breakpoint
CREATE INDEX "needs_status_id_idx" ON "needs" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "needs_country_status_id_idx" ON "needs" USING btree ("country_code","status","id");--> statement-breakpoint
CREATE INDEX "needs_author_idx" ON "needs" USING btree ("author_id","id");--> statement-breakpoint
CREATE INDEX "needs_organisation_idx" ON "needs" USING btree ("organisation_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_links_need_referrer_idx" ON "referral_links" USING btree ("need_id","referrer_id");--> statement-breakpoint
CREATE INDEX "referral_links_referrer_idx" ON "referral_links" USING btree ("referrer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_candidate_idx" ON "referrals" USING btree ("need_id","candidate_key") WHERE "referrals"."status" <> 'expired';--> statement-breakpoint
CREATE INDEX "referrals_need_idx" ON "referrals" USING btree ("need_id","id");--> statement-breakpoint
CREATE INDEX "referrals_referrer_idx" ON "referrals" USING btree ("referrer_id","id");--> statement-breakpoint
CREATE INDEX "referrals_candidate_user_idx" ON "referrals" USING btree ("candidate_user_id","id");--> statement-breakpoint
CREATE INDEX "referrals_candidate_key_idx" ON "referrals" USING btree ("candidate_key");--> statement-breakpoint
CREATE INDEX "referrals_country_idx" ON "referrals" USING btree ("country_code","id");--> statement-breakpoint
CREATE INDEX "referrals_expiry_idx" ON "referrals" USING btree ("expires_at") WHERE "referrals"."status" in ('sent', 'consented');