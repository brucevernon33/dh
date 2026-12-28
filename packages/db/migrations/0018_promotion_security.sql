-- Row-level security and rules for the sponsored positions.
-- docs/architecture/step-7-agents-promotions.md explains the rules.

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['promotion_cities', 'promotion_periods', 'promotion_bids',
    'promotion_positions']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY owner_all ON public.%I TO dh_owner USING (true) WITH CHECK (true)',
      v_table);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO dh_app', v_table);
    EXECUTE format($policy$CREATE POLICY system_all ON public.%I TO dh_app
      USING ((SELECT app.context()) = 'system')
      WITH CHECK ((SELECT app.context()) = 'system')$policy$, v_table);
  END LOOP;
  -- A signed-in person sees the markets and the prices (rule 21.1.1). A partner does not.
  FOREACH v_table IN ARRAY ARRAY['promotion_cities', 'promotion_periods'] LOOP
    EXECUTE format($policy$CREATE POLICY actor_read ON public.%I FOR SELECT TO dh_app
      USING ((SELECT app.user_id()) IS NOT NULL AND (SELECT app.partner_id()) IS NULL)$policy$,
      v_table);
  END LOOP;
END
$$;

GRANT UPDATE (is_open, changed_by, updated_at) ON promotion_cities TO dh_app;
GRANT UPDATE (closed_at) ON promotion_periods TO dh_app;
GRANT UPDATE (need_id, amount, status, bid_at) ON promotion_bids TO dh_app;
GRANT UPDATE (status, removed_at) ON promotion_positions TO dh_app;

-- The bids are secret. An administrator sees them after the close, for a fraud examination.
CREATE POLICY actor_read ON promotion_bids FOR SELECT TO dh_app
  USING ((SELECT app.partner_id()) IS NULL AND (user_id = (SELECT app.user_id())
    OR EXISTS (SELECT 1 FROM promotion_periods p WHERE p.id = period_id
      AND p.closed_at IS NOT NULL AND app.is_admin_of(p.country_code))));
-- Each signed-in person sees a paid position. The columns that the core reads show no buyer.
CREATE POLICY actor_read ON promotion_positions FOR SELECT TO dh_app
  USING ((SELECT app.partner_id()) IS NULL AND (SELECT app.user_id()) IS NOT NULL
    AND (user_id = (SELECT app.user_id()) OR status = 'paid'
      OR EXISTS (SELECT 1 FROM promotion_periods p WHERE p.id = period_id
        AND app.is_admin_of(p.country_code))));

-- ---------------------------------------------------------------------------
-- Rules that the core cannot go around
-- ---------------------------------------------------------------------------

-- A bid has the start of its period, and is not less than the minimum (rule 13.8).
CREATE FUNCTION app.check_promotion_bid() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_period public.promotion_periods;
BEGIN
  SELECT * INTO v_period FROM public.promotion_periods WHERE id = NEW.period_id;
  IF v_period.closed_at IS NOT NULL OR v_period.starts_at <> NEW.starts_at
    OR NEW.amount < v_period.minimum_price
  THEN
    RAISE EXCEPTION 'the bid does not agree with its period' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_bids_check
  BEFORE INSERT OR UPDATE OF amount ON promotion_bids
  FOR EACH ROW EXECUTE FUNCTION app.check_promotion_bid();

-- A winner pays the minimum or more, and not more than the bid (rules 13.7 and 13.8).
CREATE FUNCTION app.check_promotion_position() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_period public.promotion_periods;
BEGIN
  SELECT * INTO v_period FROM public.promotion_periods WHERE id = NEW.period_id;
  IF NEW.status <> 'waiting' OR v_period.closed_at IS NULL OR v_period.starts_at <> NEW.starts_at
    OR NEW.price < v_period.minimum_price
    OR (NEW.bid_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.promotion_bids b
      WHERE b.id = NEW.bid_id AND b.period_id = NEW.period_id AND b.user_id = NEW.user_id
        AND NEW.price <= b.amount))
  THEN
    RAISE EXCEPTION 'the position does not agree with its period or its bid'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_positions_check
  BEFORE INSERT ON promotion_positions
  FOR EACH ROW EXECUTE FUNCTION app.check_promotion_position();

-- A position shows only after its payment. A position that ended never comes back.
CREATE FUNCTION app.check_promotion_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'ended' OR NEW.status = 'waiting' OR (NEW.status = 'paid' AND NOT EXISTS (
    SELECT 1 FROM public.payments p WHERE p.position_id = NEW.id AND p.status = 'paid'))
  THEN
    RAISE EXCEPTION 'a position cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER promotion_positions_check_change
  BEFORE UPDATE ON promotion_positions
  FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION app.check_promotion_change();

REVOKE ALL ON FUNCTION app.check_promotion_bid(), app.check_promotion_position(),
  app.check_promotion_change() FROM PUBLIC;
