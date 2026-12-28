CREATE TABLE "images" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid,
	"organisation_id" uuid,
	"content" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "images_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "images_organisation_id_unique" UNIQUE("organisation_id"),
	CONSTRAINT "images_owner" CHECK (num_nonnulls("images"."user_id", "images"."organisation_id") = 1),
	CONSTRAINT "images_size" CHECK (length("images"."content") between 1 and 200000)
);
--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- An image shows only while its person or organisation is active.
CREATE FUNCTION app.image_is_visible(p_user_id uuid, p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.user_id() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.status = 'active')
    OR EXISTS (SELECT 1 FROM public.organisations o
      WHERE o.id = p_organisation_id AND o.status = 'active'))
$$;
CREATE FUNCTION app.controls_image(p_user_id uuid, p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.partner_id() IS NULL AND app.user_id() IS NOT NULL
    AND CASE WHEN p_organisation_id IS NULL THEN p_user_id = app.user_id()
      ELSE app.has_organisation_role(p_organisation_id, ARRAY['owner', 'admin']) END
$$;
ALTER TABLE images ENABLE ROW LEVEL SECURITY;
ALTER TABLE images FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON images TO dh_owner USING (true) WITH CHECK (true);
CREATE POLICY actor_read ON images FOR SELECT TO dh_app
  USING (app.image_is_visible(user_id, organisation_id));
CREATE POLICY actor_insert ON images FOR INSERT TO dh_app
  WITH CHECK (app.controls_image(user_id, organisation_id));
CREATE POLICY actor_delete ON images FOR DELETE TO dh_app
  USING (app.controls_image(user_id, organisation_id));
GRANT SELECT, INSERT, DELETE ON images TO dh_app;

-- The erasure of a person or an organisation removes the image too (rule 17.6).
CREATE FUNCTION app.erase_image() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.images WHERE user_id = NEW.target_id OR organisation_id = NEW.target_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_erase_image AFTER UPDATE OF erased_at ON removals
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL)
  EXECUTE FUNCTION app.erase_image();
REVOKE ALL ON FUNCTION app.image_is_visible(uuid, uuid), app.controls_image(uuid, uuid),
  app.erase_image() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.image_is_visible(uuid, uuid), app.controls_image(uuid, uuid)
  TO dh_app;
