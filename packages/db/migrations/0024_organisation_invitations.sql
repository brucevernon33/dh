CREATE TYPE "public"."invitation_status" AS ENUM('pending', 'accepted', 'declined', 'cancelled');--> statement-breakpoint
CREATE TABLE "organisation_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"email" text,
	"role" "organisation_role" NOT NULL,
	"status" "invitation_status" DEFAULT 'pending' NOT NULL,
	"invited_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_invitations_email" CHECK (("organisation_invitations"."status" = 'pending') = ("organisation_invitations"."email" is not null)),
	CONSTRAINT "organisation_invitations_encrypted" CHECK ("organisation_invitations"."email" ~ '^v1[.]')
);
--> statement-breakpoint
ALTER TABLE "organisation_invitations" ADD CONSTRAINT "organisation_invitations_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_invitations" ADD CONSTRAINT "organisation_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_invitations_pending_idx" ON "organisation_invitations" USING btree ("organisation_id","email");--> statement-breakpoint
CREATE INDEX "organisation_invitations_email_idx" ON "organisation_invitations" USING btree ("email");--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Invitations and members (rules 4.5 and 4.8)
-- ---------------------------------------------------------------------------
ALTER TABLE organisation_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisation_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON organisation_invitations TO dh_owner USING (true) WITH CHECK (true);

-- Only a verified address proves that the invitation is for this person.
CREATE FUNCTION app.my_email() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT u.email FROM public.users u WHERE u.id = app.user_id() AND u.email_verified
    AND u.status = 'active' AND u.test_partner_id IS NULL
$$;

CREATE FUNCTION app.member_name(p_member_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT u.name FROM public.organisation_members m JOIN public.users u ON u.id = m.user_id
  WHERE m.id = p_member_id AND app.is_member(m.organisation_id)
$$;

CREATE FUNCTION app.inviting_organisation(p_invitation_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT o.name FROM public.organisation_invitations i
    JOIN public.organisations o ON o.id = i.organisation_id
  WHERE i.id = p_invitation_id AND i.email = app.my_email()
$$;

CREATE FUNCTION app.has_member_email(p_organisation_id uuid, p_email text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.has_organisation_role(p_organisation_id, ARRAY['owner']) AND EXISTS (
    SELECT 1 FROM public.organisation_members m JOIN public.users u ON u.id = m.user_id
    WHERE m.organisation_id = p_organisation_id AND m.removed_at IS NULL AND u.email = p_email)
$$;

-- Removes the addresses of all old invitations, and counts the invitations of the last day.
CREATE FUNCTION app.prepare_invitation(p_organisation_id uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app.has_organisation_role(p_organisation_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'only an owner can invite' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.organisations o WHERE o.id = p_organisation_id FOR UPDATE;
  UPDATE public.organisation_invitations SET status = 'cancelled', email = NULL
    WHERE status = 'pending' AND expires_at <= now();
  RETURN (SELECT count(*) FROM public.organisation_invitations i
    WHERE i.organisation_id = p_organisation_id AND i.created_at > now() - interval '1 day');
END
$$;

-- Ends an open invitation for the actor. An accepted one makes the actor a member.
CREATE FUNCTION app.answer_invitation(p_invitation_id uuid, p_accept boolean)
  RETURNS TABLE (id uuid, country text, role public.organisation_role)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v public.organisation_invitations;
BEGIN
  UPDATE public.organisation_invitations i SET email = NULL,
      status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END::public.invitation_status
    WHERE i.id = p_invitation_id AND i.status = 'pending' AND i.expires_at > now()
      AND i.email = app.my_email() AND EXISTS (SELECT 1 FROM public.organisations o
        WHERE o.id = i.organisation_id AND o.status = 'active')
    RETURNING i.* INTO v;
  IF v.id IS NULL THEN
    RETURN;
  END IF;
  IF p_accept THEN
    INSERT INTO public.organisation_members (organisation_id, user_id, role)
      VALUES (v.organisation_id, app.user_id(), v.role) ON CONFLICT DO NOTHING;
  END IF;
  RETURN QUERY SELECT o.id, o.country_code, v.role FROM public.organisations o
    WHERE o.id = v.organisation_id;
END
$$;

CREATE FUNCTION app.lock_members(p_organisation_id uuid) RETURNS void
  LANGUAGE sql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT 1 FROM public.organisations o
  WHERE o.id = p_organisation_id AND app.is_member(o.id) FOR UPDATE
$$;

GRANT SELECT, INSERT ON organisation_invitations TO dh_app;
GRANT UPDATE (status, email) ON organisation_invitations TO dh_app;
CREATE POLICY owner_read ON organisation_invitations FOR SELECT TO dh_app
  USING (app.has_organisation_role(organisation_id, ARRAY['owner']));
CREATE POLICY invited_read ON organisation_invitations FOR SELECT TO dh_app
  USING (email = (SELECT app.my_email()));
CREATE POLICY system_read ON organisation_invitations FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
CREATE POLICY owner_insert ON organisation_invitations FOR INSERT TO dh_app
  WITH CHECK (invited_by = (SELECT app.user_id()) AND status = 'pending'
    AND app.has_organisation_role(organisation_id, ARRAY['owner']));
CREATE POLICY owner_cancel ON organisation_invitations FOR UPDATE TO dh_app
  USING (status = 'pending' AND app.has_organisation_role(organisation_id, ARRAY['owner']))
  WITH CHECK (status = 'cancelled');

-- An owner changes each member. A member can only go.
GRANT UPDATE (role, removed_at) ON organisation_members TO dh_app;
CREATE POLICY owner_update ON organisation_members FOR UPDATE TO dh_app
  USING (removed_at IS NULL AND app.has_organisation_role(organisation_id, ARRAY['owner']))
  WITH CHECK (app.has_organisation_role(organisation_id, ARRAY['owner']));
CREATE POLICY member_goes ON organisation_members FOR UPDATE TO dh_app
  USING (removed_at IS NULL AND user_id = (SELECT app.user_id()))
  WITH CHECK (user_id = (SELECT app.user_id()) AND removed_at IS NOT NULL);

CREATE FUNCTION app.check_last_owner() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public.organisations o WHERE o.id = OLD.organisation_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.organisation_members m
    WHERE m.organisation_id = OLD.organisation_id AND m.id <> OLD.id
      AND m.role = 'owner' AND m.removed_at IS NULL)
  THEN
    RAISE EXCEPTION 'an organisation needs an owner' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
-- The erasure of a person operates as dh_owner, and does not wait for a new owner.
CREATE TRIGGER members_keep_owner BEFORE UPDATE ON organisation_members
  FOR EACH ROW WHEN (current_user = 'dh_app' AND OLD.role = 'owner' AND OLD.removed_at IS NULL
    AND (NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL))
  EXECUTE FUNCTION app.check_last_owner();

-- The erasure of a person changes the address to one that is not verified. A key change does not.
CREATE FUNCTION app.erase_invitations() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.organisation_invitations SET status = 'cancelled', email = NULL
    WHERE email = OLD.email;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_erase_invitations AFTER UPDATE OF email ON users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email AND OLD.email_verified
    AND NOT NEW.email_verified)
  EXECUTE FUNCTION app.erase_invitations();

REVOKE ALL ON FUNCTION
  app.my_email(), app.member_name(uuid), app.inviting_organisation(uuid),
  app.has_member_email(uuid, text), app.prepare_invitation(uuid),
  app.answer_invitation(uuid, boolean), app.lock_members(uuid), app.check_last_owner(),
  app.erase_invitations()
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.my_email(), app.member_name(uuid), app.inviting_organisation(uuid),
  app.has_member_email(uuid, text), app.prepare_invitation(uuid),
  app.answer_invitation(uuid, boolean), app.lock_members(uuid)
TO dh_app;
