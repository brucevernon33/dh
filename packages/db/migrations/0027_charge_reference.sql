ALTER TABLE "payments" ADD COLUMN "charge_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_charge_ref_idx" ON "payments" USING btree ("provider","charge_ref");--> statement-breakpoint
GRANT UPDATE (charge_ref) ON payments TO dh_app;
