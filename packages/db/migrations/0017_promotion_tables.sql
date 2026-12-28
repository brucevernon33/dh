CREATE TYPE "public"."bid_status" AS ENUM('active', 'won', 'lost', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."position_status" AS ENUM('waiting', 'paid', 'ended');--> statement-breakpoint
ALTER TYPE "public"."ledger_account" ADD VALUE 'promotion_income';--> statement-breakpoint
ALTER TYPE "public"."payment_kind" ADD VALUE 'promotion';--> statement-breakpoint
CREATE TABLE "promotion_bids" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"period_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"user_id" uuid NOT NULL,
	"need_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"status" "bid_status" DEFAULT 'active' NOT NULL,
	"bid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_bids_amount" CHECK ("promotion_bids"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "promotion_cities" (
	"place_id" uuid PRIMARY KEY NOT NULL,
	"country_code" text NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"changed_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "promotion_periods" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"country_code" text NOT NULL,
	"place_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"price_id" uuid NOT NULL,
	"minimum_price" bigint NOT NULL,
	"price_step" bigint NOT NULL,
	"currency" text NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_periods_market_idx" UNIQUE NULLS NOT DISTINCT("country_code","place_id","starts_at"),
	CONSTRAINT "promotion_periods_price" CHECK ("promotion_periods"."minimum_price" > 0 and "promotion_periods"."price_step" > 0)
);
--> statement-breakpoint
CREATE TABLE "promotion_positions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"period_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"number" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"need_id" uuid NOT NULL,
	"bid_id" uuid,
	"price" bigint NOT NULL,
	"status" "position_status" DEFAULT 'waiting' NOT NULL,
	"pay_before" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_positions_bid_id_unique" UNIQUE("bid_id"),
	CONSTRAINT "promotion_positions_number" CHECK ("promotion_positions"."number" between 1 and 5),
	CONSTRAINT "promotion_positions_price" CHECK ("promotion_positions"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "country_prices" DROP CONSTRAINT "country_prices_values";--> statement-breakpoint
ALTER TABLE "country_prices" ADD COLUMN "promotion_price" bigint DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "position_id" uuid;--> statement-breakpoint
ALTER TABLE "promotion_bids" ADD CONSTRAINT "promotion_bids_period_id_promotion_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."promotion_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_bids" ADD CONSTRAINT "promotion_bids_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_bids" ADD CONSTRAINT "promotion_bids_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_cities" ADD CONSTRAINT "promotion_cities_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_cities" ADD CONSTRAINT "promotion_cities_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_cities" ADD CONSTRAINT "promotion_cities_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_periods" ADD CONSTRAINT "promotion_periods_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_periods" ADD CONSTRAINT "promotion_periods_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_periods" ADD CONSTRAINT "promotion_periods_price_id_country_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."country_prices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_positions" ADD CONSTRAINT "promotion_positions_period_id_promotion_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."promotion_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_positions" ADD CONSTRAINT "promotion_positions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_positions" ADD CONSTRAINT "promotion_positions_need_id_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."needs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_positions" ADD CONSTRAINT "promotion_positions_bid_id_promotion_bids_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."promotion_bids"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "promotion_bids_person_idx" ON "promotion_bids" USING btree ("user_id","starts_at") WHERE "promotion_bids"."status" = 'active';--> statement-breakpoint
CREATE INDEX "promotion_bids_period_idx" ON "promotion_bids" USING btree ("period_id","status");--> statement-breakpoint
CREATE INDEX "promotion_bids_user_idx" ON "promotion_bids" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "promotion_cities_country_idx" ON "promotion_cities" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "promotion_periods_open_idx" ON "promotion_periods" USING btree ("starts_at") WHERE "promotion_periods"."closed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "promotion_positions_number_idx" ON "promotion_positions" USING btree ("period_id","number") WHERE "promotion_positions"."status" <> 'ended';--> statement-breakpoint
CREATE UNIQUE INDEX "promotion_positions_person_idx" ON "promotion_positions" USING btree ("user_id","starts_at") WHERE "promotion_positions"."status" <> 'ended';--> statement-breakpoint
CREATE INDEX "promotion_positions_user_idx" ON "promotion_positions" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "promotion_positions_waiting_idx" ON "promotion_positions" USING btree ("pay_before") WHERE "promotion_positions"."status" = 'waiting';--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_position_id_promotion_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."promotion_positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_position_idx" ON "payments" USING btree ("position_id");--> statement-breakpoint
ALTER TABLE "country_prices" ADD CONSTRAINT "country_prices_values" CHECK ("country_prices"."plan_price" > 0 and "country_prices"."promotion_price" > 0 and "country_prices"."commission_bps" between 0 and 5000 and "country_prices"."tax_bps" between 0 and 5000);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_position" CHECK (("payments"."kind"::text = 'promotion') = ("payments"."position_id" is not null));