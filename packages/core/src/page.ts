import { ValidationError } from './errors.ts';
import { isUuid } from './uuid.ts';

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;

export type PageInput = { cursor?: string | undefined; limit?: number | undefined };
export type Page<T> = { items: T[]; nextCursor?: string };

/** The cursor is the last id of the page. All ids are UUIDv7, so they sort by time. */
export function encodeCursor(id: string): string {
  return Buffer.from(id, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!isUuid(id)) throw new ValidationError('The cursor is not correct.');
  return id;
}

export function pageLimit(limit: number | undefined): number {
  return Math.min(Math.max(Math.trunc(limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
}

/** `rows` must contain a maximum of `limit + 1` rows. The extra row shows that a page follows. */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  if (rows.length <= limit) return { items: rows };
  const items = rows.slice(0, limit);
  return { items, nextCursor: encodeCursor((items.at(-1) as T).id) };
}
