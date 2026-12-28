import type { schema } from '@dh/db';
import { containsContactData } from '../audit/index.ts';
import { ValidationError } from '../errors.ts';

/*
 * The checks of a result (rule 11.8). They are simple rules. They never run code or a pattern that
 * a user wrote, because such a pattern can stop the server.
 */

export type AgentCheck = (typeof schema.agentOffers.$inferSelect)['checks'][number];
/** A check from a request. A limit can be `undefined`. */
export type AgentCheckInput = Pick<AgentCheck, 'field' | 'kind'> & {
  min?: number | undefined;
  max?: number | undefined;
};
export type AgentData = Record<string, unknown>;

const FIELD = /^[a-zA-Z][a-zA-Z0-9_]{0,49}$/;
const MAX_CHECKS = 20;
const MAX_CHARACTERS = 50_000;
const MAX_DEPTH = 10;

const isObject = (value: unknown): value is AgentData =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Examines the checks of a new offer. */
export function readChecks(checks: readonly AgentCheckInput[]): AgentCheck[] {
  if (checks.length === 0 || checks.length > MAX_CHECKS) {
    throw new ValidationError(`An offer needs 1 to ${MAX_CHECKS} checks.`);
  }
  if (new Set(checks.map(({ field }) => field)).size !== checks.length) {
    throw new ValidationError('Each field can have only one check.');
  }
  return checks.map(({ field, kind, min, max }) => {
    if (!FIELD.test(field)) {
      throw new ValidationError('The name of a field has letters, digits and "_" only.');
    }
    const limits = [min, max].filter((limit) => limit !== undefined);
    const isCorrect =
      kind === 'boolean'
        ? limits.length === 0
        : limits.every((limit) => Number.isFinite(limit) && (kind === 'number' || limit >= 0));
    if (!isCorrect || (min !== undefined && max !== undefined && min > max)) {
      throw new ValidationError(`The limits of the field ${field} are not correct.`);
    }
    return { field, kind, ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
  });
}

function sizeOf(kind: AgentCheck['kind'], value: unknown): number | null {
  if (kind === 'text') return typeof value === 'string' ? value.trim().length : null;
  if (kind === 'number') return typeof value === 'number' ? value : null;
  if (kind === 'list') return Array.isArray(value) ? value.length : null;
  return value === true ? 1 : null;
}

/** Returns `null` if the result passes, or the code of the first problem. */
export function examineResult(checks: readonly AgentCheck[], result: AgentData): string | null {
  for (const { field, kind, min, max } of checks) {
    const size = sizeOf(kind, Object.hasOwn(result, field) ? result[field] : undefined);
    // Without a minimum, an empty text or list does not pass.
    const least = min ?? (kind === 'number' ? Number.NEGATIVE_INFINITY : 1);
    if (size === null || size < least || size > (max ?? Number.POSITIVE_INFINITY)) {
      return `check_${field}`;
    }
  }
  return null;
}

function hasContactData(value: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH) throw new ValidationError('The data has too many levels.');
  if (typeof value === 'string') return containsContactData(value);
  // A whole number can be a phone number. A number with decimals cannot.
  if (typeof value === 'number') {
    return Number.isInteger(value) && containsContactData(String(value));
  }
  if (Array.isArray(value)) return value.some((item) => hasContactData(item, depth + 1));
  if (!isObject(value)) return false;
  return Object.entries(value).some(
    ([key, item]) => containsContactData(key) || hasContactData(item, depth + 1),
  );
}

/** The data between two agents must not contain contact data (rule 11.11). */
export function readData(name: string, value: unknown): AgentData {
  if (!isObject(value)) throw new ValidationError(`The ${name} must be a JSON object.`);
  const text = JSON.stringify(value);
  if (text.length > MAX_CHARACTERS) {
    throw new ValidationError(`The ${name} must have ${MAX_CHARACTERS} characters or less.`);
  }
  // PostgreSQL cannot store this character in JSON.
  if (text.includes('\\u0000')) throw new ValidationError(`The ${name} is not correct.`);
  if (hasContactData(value, 0)) {
    throw new ValidationError(`The ${name} must not contain an email address or a phone number.`);
  }
  return value;
}
