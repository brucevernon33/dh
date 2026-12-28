/** The errors that a caller can show. Each other error is internal. */
export type DomainErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'STRONG_FACTOR_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LAST_SUPERADMIN'
  | 'PLAN_REQUIRED'
  | 'TOO_MANY_REQUESTS';

export abstract class DomainError extends Error {
  abstract readonly code: DomainErrorCode;
}

export class ValidationError extends DomainError {
  override readonly name = 'ValidationError';
  readonly code = 'VALIDATION_FAILED';
}

export class UnauthenticatedError extends DomainError {
  override readonly name = 'UnauthenticatedError';
  readonly code = 'UNAUTHENTICATED';
  constructor(message = 'Sign in to continue.') {
    super(message);
  }
}

export class ForbiddenError extends DomainError {
  override readonly name = 'ForbiddenError';
  readonly code = 'FORBIDDEN';
  constructor(message = 'Your role does not permit this action.') {
    super(message);
  }
}

export class StrongFactorRequiredError extends DomainError {
  override readonly name = 'StrongFactorRequiredError';
  readonly code = 'STRONG_FACTOR_REQUIRED';
  constructor() {
    super('Sign in with a passkey or with two-factor authentication.');
  }
}

export class NotFoundError extends DomainError {
  override readonly name = 'NotFoundError';
  readonly code = 'NOT_FOUND';
  constructor(message = 'The record does not exist.') {
    super(message);
  }
}

export class ConflictError extends DomainError {
  override readonly name = 'ConflictError';
  readonly code = 'CONFLICT';
}

export class LastSuperadminError extends DomainError {
  override readonly name = 'LastSuperadminError';
  readonly code = 'LAST_SUPERADMIN';
  constructor() {
    super('The last global superadmin cannot be removed.');
  }
}

/** The person has no plan and no free action (rule 21.1.7). */
export class PlanRequiredError extends DomainError {
  override readonly name = 'PlanRequiredError';
  readonly code = 'PLAN_REQUIRED';
  constructor() {
    super('A yearly plan is necessary for this action.');
  }
}

export class TooManyRequestsError extends DomainError {
  override readonly name = 'TooManyRequestsError';
  readonly code = 'TOO_MANY_REQUESTS';
  constructor(seconds: number) {
    super(`Too many requests. Try again in ${seconds} seconds.`);
  }
}
