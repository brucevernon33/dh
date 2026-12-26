/** These ports are different from the development ports, so both can operate together. */
export const WEB_PORT = 3100;
export const API_PORT = 4200;
export const APP_URL = `http://localhost:${WEB_PORT}`;
export const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';
export const DATABASE_SUFFIX = 'e2e';
export const DATABASE_URL = `postgres://dh_app:${process.env.DB_APP_PASSWORD ?? 'dh_app_local'}@localhost:${process.env.POSTGRES_PORT ?? 5432}/dh_test_${DATABASE_SUFFIX}`;
