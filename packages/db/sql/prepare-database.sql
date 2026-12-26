-- Prepares an empty database. A superuser runs this file one time for each database.
-- The migrations then run as dh_owner, which is not a superuser.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;

ALTER SCHEMA public OWNER TO dh_owner;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dh_app;

DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO dh_app', current_database());
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO dh_owner', current_database());
END
$$;
