CREATE TYPE "public"."agent_order_status" AS ENUM('bid', 'approval', 'working', 'passed', 'failed', 'refused', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."agent_rule_status" AS ENUM('waiting', 'active', 'ended');--> statement-breakpoint
CREATE TYPE "public"."agent_status" AS ENUM('active', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."agent_task_status" AS ENUM('pending', 'sent', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."agent_test_status" AS ENUM('none', 'waiting', 'passed', 'failed');--> statement-breakpoint
ALTER TYPE "public"."ledger_account" ADD VALUE 'agent_budgets';--> statement-breakpoint
ALTER TYPE "public"."payment_kind" ADD VALUE 'agent_budget';--> statement-breakpoint
CREATE TABLE "agent_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"agent_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"result" text NOT NULL,
	"milliseconds" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"agent_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"hint" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "agent_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"agent_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"limits" text NOT NULL,
	"price" bigint NOT NULL,
	"currency" text NOT NULL,
	"time_limit_minutes" integer NOT NULL,
	"checks" jsonb NOT NULL,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_offers_price" CHECK ("agent_offers"."price" > 0),
	CONSTRAINT "agent_offers_time" CHECK ("agent_offers"."time_limit_minutes" between 5 and 10080),
	CONSTRAINT "agent_offers_checks" CHECK (jsonb_typeof("agent_offers"."checks") = 'array' and jsonb_array_length("agent_offers"."checks") between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE "agent_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"offer_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"buyer_agent_id" uuid NOT NULL,
	"seller_agent_id" uuid NOT NULL,
	"seller_user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"price" bigint NOT NULL,
	"commission" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" "agent_order_status" NOT NULL,
	"request_key" text NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb,
	"reason" text,
	"approved_by" uuid,
	"due_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"on_hold" boolean DEFAULT false NOT NULL,
	"payout_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_orders_amount" CHECK ("agent_orders"."price" > 0 and "agent_orders"."commission" >= 0 and "agent_orders"."commission" < "agent_orders"."price"),
	CONSTRAINT "agent_orders_payout" CHECK ("agent_orders"."payout_id" is null or "agent_orders"."status" = 'passed'),
	CONSTRAINT "agent_orders_ended" CHECK (("agent_orders"."status" in ('bid', 'approval', 'working')) = ("agent_orders"."ended_at" is null))
);
--> statement-breakpoint
CREATE TABLE "agent_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"agent_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"price_id" uuid NOT NULL,
	"categories" text[] NOT NULL,
	"order_limit" bigint NOT NULL,
	"total" bigint NOT NULL,
	"approval_above" bigint NOT NULL,
	"currency" text NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL,
	"spent" bigint DEFAULT 0 NOT NULL,
	"status" "agent_rule_status" DEFAULT 'waiting' NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_rules_limits" CHECK ("agent_rules"."order_limit" > 0 and "agent_rules"."total" >= "agent_rules"."order_limit" and "agent_rules"."approval_above" >= 0
        and cardinality("agent_rules"."categories") between 1 and 20),
	CONSTRAINT "agent_rules_money" CHECK ("agent_rules"."reserved" >= 0 and "agent_rules"."spent" >= 0 and "agent_rules"."reserved" + "agent_rules"."spent" <= "agent_rules"."total"),
	CONSTRAINT "agent_rules_period" CHECK ("agent_rules"."ends_at" <= "agent_rules"."created_at" + interval '61 days'),
	CONSTRAINT "agent_rules_ended" CHECK (("agent_rules"."status" = 'ended') = ("agent_rules"."ended_at" is not null)),
	CONSTRAINT "agent_rules_settled" CHECK ("agent_rules"."settled_at" is null or ("agent_rules"."status" = 'ended' and "agent_rules"."reserved" = 0))
);
--> statement-breakpoint
CREATE TABLE "agent_tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"agent_id" uuid NOT NULL,
	"order_id" uuid,
	"status" "agent_task_status" DEFAULT 'pending' NOT NULL,
	"remote_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"outcome" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_tasks_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid,
	"country_code" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"status" "agent_status" DEFAULT 'active' NOT NULL,
	"endpoint_url" text,
	"secret" text,
	"test_status" "agent_test_status" DEFAULT 'none' NOT NULL,
	"tested_at" timestamp with time zone,
	"stopped_at" timestamp with time zone,
	"stop_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_seller" CHECK (("agents"."endpoint_url" is null) = ("agents"."secret" is null)),
	CONSTRAINT "agents_test" CHECK (("agents"."endpoint_url" is null) = ("agents"."test_status" = 'none')),
	CONSTRAINT "agents_encrypted" CHECK ("agents"."secret" ~ '^v1[.]'),
	CONSTRAINT "agents_stopped" CHECK (("agents"."status" = 'stopped') = ("agents"."stopped_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "rule_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_calls" ADD CONSTRAINT "agent_calls_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_keys" ADD CONSTRAINT "agent_keys_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_offers" ADD CONSTRAINT "agent_offers_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_offers" ADD CONSTRAINT "agent_offers_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_offer_id_agent_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."agent_offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_rule_id_agent_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."agent_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_buyer_agent_id_agents_id_fk" FOREIGN KEY ("buyer_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_seller_agent_id_agents_id_fk" FOREIGN KEY ("seller_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_seller_user_id_users_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_orders" ADD CONSTRAINT "agent_orders_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_rules" ADD CONSTRAINT "agent_rules_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_rules" ADD CONSTRAINT "agent_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_rules" ADD CONSTRAINT "agent_rules_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_rules" ADD CONSTRAINT "agent_rules_price_id_country_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."country_prices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_order_id_agent_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."agent_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_calls_agent_idx" ON "agent_calls" USING btree ("agent_id","id");--> statement-breakpoint
CREATE INDEX "agent_calls_created_idx" ON "agent_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "agent_keys_agent_idx" ON "agent_keys" USING btree ("agent_id","id");--> statement-breakpoint
CREATE INDEX "agent_offers_agent_idx" ON "agent_offers" USING btree ("agent_id","id");--> statement-breakpoint
CREATE INDEX "agent_offers_search_idx" ON "agent_offers" USING btree ("currency","category","price") WHERE "agent_offers"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_orders_request_idx" ON "agent_orders" USING btree ("buyer_agent_id","request_key");--> statement-breakpoint
CREATE INDEX "agent_orders_seller_idx" ON "agent_orders" USING btree ("seller_agent_id","id");--> statement-breakpoint
CREATE INDEX "agent_orders_rule_idx" ON "agent_orders" USING btree ("rule_id","status");--> statement-breakpoint
CREATE INDEX "agent_orders_seller_user_idx" ON "agent_orders" USING btree ("seller_user_id","status");--> statement-breakpoint
CREATE INDEX "agent_orders_payout_idx" ON "agent_orders" USING btree ("payout_id");--> statement-breakpoint
CREATE INDEX "agent_orders_due_idx" ON "agent_orders" USING btree ("due_at") WHERE "agent_orders"."status" in ('bid', 'approval', 'working');--> statement-breakpoint
CREATE UNIQUE INDEX "agent_rules_agent_idx" ON "agent_rules" USING btree ("agent_id") WHERE "agent_rules"."status" <> 'ended';--> statement-breakpoint
CREATE INDEX "agent_rules_user_idx" ON "agent_rules" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "agent_rules_open_idx" ON "agent_rules" USING btree ("ends_at") WHERE "agent_rules"."settled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_tasks_test_idx" ON "agent_tasks" USING btree ("agent_id") WHERE "agent_tasks"."order_id" is null and "agent_tasks"."status" in ('pending', 'sent');--> statement-breakpoint
CREATE INDEX "agent_tasks_agent_idx" ON "agent_tasks" USING btree ("agent_id","id");--> statement-breakpoint
CREATE INDEX "agent_tasks_next_idx" ON "agent_tasks" USING btree ("next_attempt_at") WHERE "agent_tasks"."status" in ('pending', 'sent');--> statement-breakpoint
CREATE INDEX "agents_user_idx" ON "agents" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "agents_organisation_idx" ON "agents" USING btree ("organisation_id");--> statement-breakpoint
CREATE INDEX "agents_country_idx" ON "agents" USING btree ("country_code","id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_rule_id_agent_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."agent_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_rule_idx" ON "payments" USING btree ("rule_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_rule" CHECK (("payments"."kind"::text = 'agent_budget') = ("payments"."rule_id" is not null));