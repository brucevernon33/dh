-- Finds public needs by words.
--
-- With row-level security, PostgreSQL uses an index only for an operator that is "leakproof".
-- The text search operator is not. Thus, a search as `dh_app` read each need, and it was too slow.
-- This function operates as the owner, so it can use `needs_words_idx`. It gives only the ids of
-- needs that each signed-in person can see. The caller reads the needs with its own rights.
CREATE FUNCTION app.find_needs(p_words text, p_any boolean) RETURNS TABLE (need_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  SELECT n.id FROM public.needs n
  WHERE app.user_id() IS NOT NULL
    AND to_tsvector('simple', n.title || ' ' || n.category || ' ' || n.description)
      @@ app.word_query(p_words, p_any)
    AND n.status = 'published' AND n.hidden_at IS NULL AND n.ends_at > now()
    AND n.test_partner_id IS NOT DISTINCT FROM (SELECT app.test_partner_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.find_needs(text, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.find_needs(text, boolean) TO dh_app;
