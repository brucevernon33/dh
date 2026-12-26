-- The settlement of the rewards must see the disputes. Without this policy, an open dispute
-- would look like no dispute, and the worker would release the money.
CREATE POLICY system_read ON disputes FOR SELECT TO dh_app
  USING ((SELECT app.context()) = 'system');
