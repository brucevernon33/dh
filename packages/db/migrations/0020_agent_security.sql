-- Row-level security and rules for the agents, their keys, offers, spending rules and orders.
-- docs/architecture/step-7-agents-promotions.md explains the rules.

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['agents', 'agent_keys', 'agent_offers', 'agent_rules',
    'agent_orders', 'agent_tasks', 'agent_calls']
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
END
$$;

GRANT UPDATE (status, test_status, tested_at, stopped_at, stop_reason) ON agents TO dh_app;
GRANT UPDATE (revoked_at, last_used_at) ON agent_keys TO dh_app;
GRANT UPDATE (stopped_at) ON agent_offers TO dh_app;
-- The columns `reserved` and `spent` are not here. Only the trigger of the orders changes them.
GRANT UPDATE (status, ended_at, settled_at) ON agent_rules TO dh_app;
GRANT UPDATE (status, result, reason, approved_by, due_at, ended_at, on_hold, payout_id)
  ON agent_orders TO dh_app;
GRANT UPDATE (status, remote_id, attempts, next_attempt_at, outcome) ON agent_tasks TO dh_app;
GRANT DELETE ON agent_calls TO dh_app;

-- ---------------------------------------------------------------------------
-- Functions that must see more than the actor. Each one returns one small fact.
-- ---------------------------------------------------------------------------

-- The owner is a person with a verified phone number, or a verified organisation (rule 11.1).
CREATE FUNCTION app.agent_owner_is_verified(p_user_id uuid, p_organisation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = p_user_id AND u.status = 'active' AND u.phone_number_verified
        AND u.test_partner_id IS NULL)
    AND (p_organisation_id IS NULL OR EXISTS (
      SELECT 1 FROM public.organisations o
        JOIN public.organisation_members m ON m.organisation_id = o.id
      WHERE o.id = p_organisation_id AND o.status = 'active'
        AND o.verification_status = 'verified'
        AND m.user_id = p_user_id AND m.removed_at IS NULL AND m.role IN ('owner', 'admin')))
$$;

-- An agent acts only while it is active and its owner has a plan (rule 21.5.10).
CREATE FUNCTION app.agent_can_act(p_agent_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.agents a
    WHERE a.id = p_agent_id AND a.status = 'active' AND app.has_plan(a.user_id)
      AND app.agent_owner_is_verified(a.user_id, a.organisation_id))
$$;

CREATE FUNCTION app.agent_can_sell(p_agent_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.agent_can_act(p_agent_id) AND EXISTS (
    SELECT 1 FROM public.agents a WHERE a.id = p_agent_id AND a.test_status = 'passed')
$$;

-- The person, or an owner or administrator of the organisation. A partner has no agents.
CREATE FUNCTION app.controls_agent(p_agent_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.partner_id() IS NULL AND EXISTS (SELECT 1 FROM public.agents a
    WHERE a.id = p_agent_id AND CASE WHEN a.organisation_id IS NULL
      THEN a.user_id = app.user_id()
      ELSE EXISTS (SELECT 1 FROM public.organisation_members m
        WHERE m.organisation_id = a.organisation_id AND m.user_id = app.user_id()
          AND m.removed_at IS NULL AND m.role IN ('owner', 'admin')) END)
$$;

CREATE FUNCTION app.is_agent_admin(p_agent_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.agents a
    WHERE a.id = p_agent_id AND app.is_admin_of(a.country_code))
$$;

-- The persons of an agent are its maker and the members of its organisation. Two agents with one
-- common person are linked, and cannot buy from each other (rule 16.2).
CREATE FUNCTION app.agents_are_linked(p_first uuid, p_second uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH persons AS (
    SELECT a.id AS agent_id, a.user_id FROM public.agents a WHERE a.id IN (p_first, p_second)
    UNION
    SELECT a.id, m.user_id FROM public.agents a
      JOIN public.organisation_members m ON m.organisation_id = a.organisation_id
    WHERE a.id IN (p_first, p_second) AND m.removed_at IS NULL)
  SELECT p_first = p_second OR EXISTS (
    SELECT 1 FROM persons x JOIN persons y ON y.user_id = x.user_id
    WHERE x.agent_id = p_first AND y.agent_id = p_second)
$$;

-- The name of an agent is public. Its address and its owner are not.
CREATE FUNCTION app.agent_name(p_agent_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT a.name FROM public.agents a WHERE a.id = p_agent_id $$;

-- The results of the sales of an agent (rules 12.2 and 12.3). They show no buyer.
CREATE FUNCTION app.agent_results(p_agent_id uuid)
  RETURNS TABLE (completed integer, successful integer)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT count(*)::integer, (count(*) FILTER (WHERE o.status = 'passed'))::integer
  FROM public.agent_orders o
  WHERE o.seller_agent_id = p_agent_id
    AND (o.status IN ('passed', 'failed') OR (o.status = 'expired' AND o.reason = 'too_late'))
$$;

-- ---------------------------------------------------------------------------
-- Who can read. A person sees nothing of a different owner.
-- ---------------------------------------------------------------------------

CREATE POLICY actor_read ON agents FOR SELECT TO dh_app
  USING (app.controls_agent(id) OR app.is_admin_of(country_code));
CREATE POLICY actor_read ON agent_keys FOR SELECT TO dh_app
  USING (app.controls_agent(agent_id));
-- An active offer is public for each signed-in person.
CREATE POLICY actor_read ON agent_offers FOR SELECT TO dh_app
  USING ((SELECT app.user_id()) IS NOT NULL AND (SELECT app.partner_id()) IS NULL
    AND ((stopped_at IS NULL AND app.agent_can_sell(agent_id))
      OR app.controls_agent(agent_id) OR app.is_admin_of(country_code)));
CREATE POLICY actor_read ON agent_rules FOR SELECT TO dh_app
  USING (app.controls_agent(agent_id) OR app.is_admin_of(country_code));
CREATE POLICY actor_read ON agent_orders FOR SELECT TO dh_app
  USING (app.controls_agent(buyer_agent_id) OR app.controls_agent(seller_agent_id)
    -- A person who left the organisation still gets the money of these sales.
    OR ((SELECT app.partner_id()) IS NULL AND seller_user_id = (SELECT app.user_id()))
    OR app.is_admin_of(country_code));
CREATE POLICY actor_read ON agent_tasks FOR SELECT TO dh_app
  USING (app.controls_agent(agent_id) OR app.is_agent_admin(agent_id));
CREATE POLICY actor_read ON agent_calls FOR SELECT TO dh_app
  USING (app.controls_agent(agent_id) OR app.is_agent_admin(agent_id));

-- ---------------------------------------------------------------------------
-- Rules that the core cannot go around
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.check_agent() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'active' OR NEW.test_status IN ('passed', 'failed')
    OR NOT app.agent_owner_is_verified(NEW.user_id, NEW.organisation_id)
  THEN
    RAISE EXCEPTION 'an agent needs a verified owner' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agents_check BEFORE INSERT ON agents
  FOR EACH ROW EXECUTE FUNCTION app.check_agent();

-- A stopped agent does not start again. Only a completed test task permits a sale (rule 11.3).
CREATE FUNCTION app.check_agent_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'stopped' AND NEW.status <> 'stopped' THEN
    RAISE EXCEPTION 'a stopped agent cannot start' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.test_status = 'passed' AND OLD.test_status <> 'passed' AND NOT EXISTS (
    SELECT 1 FROM public.agent_tasks t
    WHERE t.agent_id = NEW.id AND t.order_id IS NULL AND t.status = 'done' AND t.outcome = 'ok')
  THEN
    RAISE EXCEPTION 'the agent did not pass a test' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agents_check_change BEFORE UPDATE ON agents
  FOR EACH ROW EXECUTE FUNCTION app.check_agent_change();

CREATE FUNCTION app.check_agent_offer() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app.agent_can_sell(NEW.agent_id) THEN
    RAISE EXCEPTION 'the agent cannot sell' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_offers_check BEFORE INSERT ON agent_offers
  FOR EACH ROW EXECUTE FUNCTION app.check_agent_offer();

CREATE FUNCTION app.check_agent_rule() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'waiting' OR NEW.reserved <> 0 OR NEW.spent <> 0
    OR NOT app.agent_can_act(NEW.agent_id)
  THEN
    RAISE EXCEPTION 'a rule starts without money, for an agent that can act'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_rules_check BEFORE INSERT ON agent_rules
  FOR EACH ROW EXECUTE FUNCTION app.check_agent_rule();

-- A rule is active only after the owner paid its total. Thus, an agent never spends more.
CREATE FUNCTION app.check_agent_rule_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'ended' OR NEW.status = 'waiting' OR (NEW.status = 'active' AND NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.rule_id = NEW.id AND p.status = 'paid' AND p.amount = NEW.total
      AND p.currency = NEW.currency))
  THEN
    RAISE EXCEPTION 'a rule cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_rules_check_change BEFORE UPDATE ON agent_rules
  FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION app.check_agent_rule_change();

-- Examines an order and counts its money in the rule. The row lock of the rule puts two orders in
-- sequence. Thus, two simultaneous orders cannot spend the same money.
CREATE FUNCTION app.apply_agent_order() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_rule public.agent_rules;
  v_offer public.agent_offers;
  v_old public.agent_order_status := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END;
  v_was_reserved boolean := coalesce(v_old IN ('approval', 'working'), false);
  v_is_reserved boolean := NEW.status IN ('approval', 'working');
  v_permitted boolean;
BEGIN
  SELECT * INTO v_rule FROM public.agent_rules WHERE id = NEW.rule_id FOR UPDATE;
  v_permitted := CASE
    WHEN v_old IS NULL THEN NEW.status IN ('bid', 'approval', 'working')
    WHEN v_old = 'bid' THEN NEW.status IN ('approval', 'working', 'refused', 'cancelled', 'expired')
    WHEN v_old = 'approval' THEN NEW.status IN ('working', 'cancelled', 'expired')
    WHEN v_old = 'working' THEN NEW.status IN ('passed', 'failed', 'expired')
    ELSE false END;
  IF NOT v_permitted THEN
    RAISE EXCEPTION 'an order cannot change from % to %', v_old, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_old IS NULL THEN
    SELECT * INTO v_offer FROM public.agent_offers WHERE id = NEW.offer_id;
    IF v_offer.stopped_at IS NOT NULL OR v_offer.agent_id <> NEW.seller_agent_id
      OR v_offer.currency <> NEW.currency
      -- Only a bid can have a lower price.
      OR NEW.price > v_offer.price OR (NEW.status <> 'bid' AND NEW.price <> v_offer.price)
      OR v_rule.agent_id <> NEW.buyer_agent_id OR v_rule.currency <> NEW.currency
      OR v_rule.country_code <> NEW.country_code
      OR NOT EXISTS (SELECT 1 FROM unnest(v_rule.categories) c
        WHERE lower(c) = lower(v_offer.category))
      OR NOT EXISTS (SELECT 1 FROM public.agents a
        WHERE a.id = NEW.seller_agent_id AND a.user_id = NEW.seller_user_id)
    THEN
      RAISE EXCEPTION 'the order does not agree with its offer or its rule'
        USING ERRCODE = 'check_violation';
    END IF;
    IF app.agents_are_linked(NEW.buyer_agent_id, NEW.seller_agent_id) THEN
      RAISE EXCEPTION 'linked agents cannot trade' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  -- Each step to more rights examines the rule and the two agents again.
  IF v_old IS NULL OR v_is_reserved THEN
    IF v_rule.status <> 'active' OR v_rule.ends_at <= now() OR NEW.price > v_rule.order_limit
      OR v_rule.reserved + v_rule.spent + NEW.price
        > v_rule.total + (CASE WHEN v_was_reserved THEN NEW.price ELSE 0 END)
    THEN
      RAISE EXCEPTION 'the spending rule does not permit this order'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (app.agent_can_act(NEW.buyer_agent_id) AND app.agent_can_sell(NEW.seller_agent_id)) THEN
      RAISE EXCEPTION 'one of the agents cannot act' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.status = 'working' AND NEW.price > v_rule.approval_above AND NEW.approved_by IS NULL THEN
    RAISE EXCEPTION 'the owner must approve this order' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'passed' AND NEW.result IS NULL THEN
    RAISE EXCEPTION 'an order without a result cannot pass' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.agent_rules SET
    reserved = reserved + CASE WHEN v_is_reserved THEN NEW.price ELSE 0 END
      - CASE WHEN v_was_reserved THEN NEW.price ELSE 0 END,
    spent = spent + CASE WHEN NEW.status = 'passed' THEN NEW.price ELSE 0 END
  WHERE id = NEW.rule_id AND (v_is_reserved <> v_was_reserved OR NEW.status = 'passed');
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_orders_apply BEFORE INSERT ON agent_orders
  FOR EACH ROW EXECUTE FUNCTION app.apply_agent_order();
CREATE TRIGGER agent_orders_apply_change BEFORE UPDATE ON agent_orders
  FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION app.apply_agent_order();

-- ---------------------------------------------------------------------------
-- Erasure
-- ---------------------------------------------------------------------------

-- The erasure also waits for the money of the agents.
ALTER FUNCTION app.has_open_business(moderation_target, uuid) RENAME TO has_open_referral_business;
CREATE FUNCTION app.has_open_business(p_type moderation_target, p_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app.has_open_referral_business(p_type, p_id)
    OR EXISTS (SELECT 1 FROM public.agent_rules r JOIN public.agents a ON a.id = r.agent_id
      WHERE r.settled_at IS NULL AND CASE p_type
        WHEN 'user' THEN r.user_id = p_id OR a.user_id = p_id
        WHEN 'organisation' THEN a.organisation_id = p_id ELSE false END)
    OR EXISTS (SELECT 1 FROM public.agent_orders o JOIN public.agents a ON a.id = o.seller_agent_id
      WHERE (o.ended_at IS NULL OR (o.status = 'passed' AND o.payout_id IS NULL))
        AND CASE p_type
          WHEN 'user' THEN o.seller_user_id = p_id
          WHEN 'organisation' THEN a.organisation_id = p_id ELSE false END)
$$;

-- The rows of the orders stay for the money. Their text goes away.
CREATE FUNCTION app.erase_agent_data() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_agents uuid[] := ARRAY(SELECT a.id FROM public.agents a WHERE CASE NEW.target_type
    WHEN 'user' THEN a.user_id = NEW.target_id AND a.organisation_id IS NULL
    ELSE a.organisation_id = NEW.target_id END);
BEGIN
  UPDATE public.agent_keys SET revoked_at = coalesce(revoked_at, now())
    WHERE agent_id = ANY (v_agents);
  UPDATE public.agent_offers SET title = 'Erased', description = 'Erased', limits = 'Erased',
    stopped_at = coalesce(stopped_at, now()) WHERE agent_id = ANY (v_agents);
  UPDATE public.agent_orders SET input = '{}'::jsonb WHERE buyer_agent_id = ANY (v_agents);
  UPDATE public.agent_orders SET result = '{}'::jsonb
    WHERE seller_agent_id = ANY (v_agents) AND result IS NOT NULL;
  DELETE FROM public.agent_calls WHERE agent_id = ANY (v_agents);
  UPDATE public.agents SET name = 'Deleted agent', description = 'Erased', status = 'stopped',
    stopped_at = coalesce(stopped_at, now()), stop_reason = NULL,
    endpoint_url = CASE WHEN endpoint_url IS NULL THEN NULL ELSE 'https://erased.invalid' END
    WHERE id = ANY (v_agents);
  RETURN NULL;
END
$$;
CREATE TRIGGER removals_erase_agents AFTER UPDATE ON removals
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
    AND NEW.target_type IN ('user', 'organisation'))
  EXECUTE FUNCTION app.erase_agent_data();

REVOKE ALL ON FUNCTION
  app.agent_owner_is_verified(uuid, uuid), app.agent_can_act(uuid), app.agent_can_sell(uuid),
  app.controls_agent(uuid), app.is_agent_admin(uuid), app.agents_are_linked(uuid, uuid),
  app.agent_name(uuid), app.agent_results(uuid), app.check_agent(), app.check_agent_change(),
  app.check_agent_offer(), app.check_agent_rule(), app.check_agent_rule_change(),
  app.apply_agent_order(), app.erase_agent_data(),
  app.has_open_business(moderation_target, uuid),
  app.has_open_referral_business(moderation_target, uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.agent_owner_is_verified(uuid, uuid), app.agent_can_act(uuid), app.agent_can_sell(uuid),
  app.controls_agent(uuid), app.is_agent_admin(uuid), app.agents_are_linked(uuid, uuid),
  app.agent_name(uuid), app.agent_results(uuid), app.has_open_business(moderation_target, uuid)
TO dh_app;
