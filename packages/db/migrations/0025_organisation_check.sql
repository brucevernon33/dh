ALTER TABLE "organisations" ADD COLUMN "verification_reason" text;--> statement-breakpoint
-- The owner asks for a check, and an administrator who is not a member decides (rule 4.3).
GRANT UPDATE (registration_number, tax_number, verification_status, verification_reason)
  ON organisations TO dh_app;
CREATE POLICY owner_asks ON organisations FOR UPDATE TO dh_app
  USING (status = 'active' AND verification_status IN ('unverified', 'rejected')
    AND app.has_organisation_role(id, ARRAY['owner']))
  WITH CHECK (verification_status = 'pending' AND app.has_organisation_role(id, ARRAY['owner']));
CREATE POLICY admin_decides ON organisations FOR UPDATE TO dh_app
  USING (verification_status = 'pending' AND app.is_admin_of(country_code) AND NOT app.is_member(id))
  WITH CHECK (verification_status IN ('verified', 'rejected') AND app.is_admin_of(country_code)
    AND NOT app.is_member(id));
