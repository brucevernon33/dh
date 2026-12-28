# PostgreSQL 18 with PostGIS and pgvector.
FROM postgis/postgis:18-3.6

RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-18-pgvector \
  && rm -rf /var/lib/apt/lists/*

COPY docker/postgres/init/ /docker-entrypoint-initdb.d/
COPY packages/db/sql/prepare-database.sql /opt/dh/prepare-database.sql
