-- The permanent erasure of deleted items.
-- docs/architecture/step-5-admin-safety.md explains the rules.

-- Money that moves, or a dispute, needs the person. The erasure waits for the end of it.
CREATE FUNCTION app.has_open_business(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN p_type = 'user' THEN
    EXISTS (SELECT 1 FROM public.rewards w WHERE w.user_id = p_id AND w.status IN ('held', 'available'))
    OR EXISTS (SELECT 1 FROM public.payouts o WHERE o.user_id = p_id AND o.status = 'pending')
    OR EXISTS (SELECT 1 FROM public.refunds f JOIN public.payments p ON p.id = f.payment_id
      WHERE p.user_id = p_id AND f.status = 'pending') ELSE false END
  OR EXISTS (
    SELECT 1 FROM public.referrals r JOIN public.needs n ON n.id = r.need_id
    WHERE CASE p_type
        WHEN 'need' THEN n.id = p_id
        WHEN 'organisation' THEN n.organisation_id = p_id
        WHEN 'user' THEN r.referrer_id = p_id
          OR (n.author_id = p_id AND n.organisation_id IS NULL)
        ELSE false END
      AND (r.status IN ('accepted', 'in_progress') OR EXISTS (
        SELECT 1 FROM public.disputes d WHERE d.referral_id = r.id AND d.status = 'open')))
$$;

-- Replaces the personal data and the text. The rows stay for the money and the audit records
-- (rule 17.8). The caller gives the encrypted values, because the database has no key.
CREATE FUNCTION app.erase_item(p_removal_id uuid, p_email text, p_name text, p_candidate_email text)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v public.removals;
BEGIN
  IF app.context() <> 'system' THEN
    RAISE EXCEPTION 'only the system can erase an item' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v FROM public.removals r WHERE r.id = p_removal_id
    AND r.kind = 'deleted' AND r.ended_at IS NULL AND r.erased_at IS NULL
    AND r.erasure_approved_by IS NOT NULL
    AND (r.erasure_reason <> 'time' OR r.created_at <= now() - interval '30 days')
    FOR UPDATE;
  IF v.id IS NULL OR app.has_open_business(v.target_type, v.target_id) THEN
    RETURN false;
  END IF;

  UPDATE public.needs n SET title = 'Erased', description = 'Erased', category = 'Erased',
    success_conditions = 'Erased', city = NULL, place_id = NULL, locality = NULL,
    return_reason = NULL
  WHERE CASE v.target_type
    WHEN 'need' THEN n.id = v.target_id
    WHEN 'user' THEN n.author_id = v.target_id AND n.organisation_id IS NULL
    WHEN 'organisation' THEN n.organisation_id = v.target_id ELSE false END;

  UPDATE public.reviews r SET body = 'Erased', reply = NULL
  WHERE CASE v.target_type
    WHEN 'review' THEN r.id = v.target_id
    WHEN 'user' THEN r.author_id = v.target_id ELSE false END;

  IF v.target_type = 'organisation' THEN
    UPDATE public.organisations SET name = 'Deleted organisation', registration_number = NULL,
      tax_number = NULL WHERE id = v.target_id;
  ELSIF v.target_type = 'user' THEN
    UPDATE public.users SET name = 'Deleted person', email = p_email, email_verified = false,
      phone_number = NULL, phone_number_verified = false, image = NULL,
      two_factor_enabled = false, updated_at = now() WHERE id = v.target_id;
    DELETE FROM public.sessions WHERE user_id = v.target_id;
    DELETE FROM public.accounts WHERE user_id = v.target_id;
    DELETE FROM public.passkeys WHERE user_id = v.target_id;
    DELETE FROM public.two_factors WHERE user_id = v.target_id;
    DELETE FROM public.saved_searches WHERE user_id = v.target_id;
    DELETE FROM public.search_alerts WHERE user_id = v.target_id;
    UPDATE public.role_assignments SET revoked_at = now()
      WHERE user_id = v.target_id AND revoked_at IS NULL;
    UPDATE public.organisation_members SET removed_at = now()
      WHERE user_id = v.target_id AND removed_at IS NULL;
    UPDATE public.referral_candidates c SET name = p_name, email = p_candidate_email,
      phone_number = NULL
      FROM public.referrals r WHERE r.id = c.referral_id AND r.candidate_user_id = v.target_id;
    UPDATE public.referrals SET note = NULL WHERE referrer_id = v.target_id;
    UPDATE public.reports SET details = NULL WHERE reporter_id = v.target_id;
    UPDATE public.appeals SET reason = 'Erased' WHERE user_id = v.target_id;
    UPDATE public.review_appeals SET reason = 'Erased' WHERE user_id = v.target_id;
  END IF;
  UPDATE public.removals SET erased_at = now() WHERE id = v.id;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION app.erase_item(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.erase_item(uuid, text, text, text) TO dh_app;
