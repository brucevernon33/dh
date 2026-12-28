ALTER TABLE "users" DROP CONSTRAINT "users_email_lower_case";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_email_encrypted" CHECK ("users"."email" ~ '^v1[.]');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_phone_number_encrypted" CHECK ("users"."phone_number" ~ '^v1[.]');--> statement-breakpoint
ALTER TABLE "verifications" ADD CONSTRAINT "verifications_encrypted" CHECK ("verifications"."identifier" ~ '^v1[.]' and "verifications"."value" ~ '^v1[.]');