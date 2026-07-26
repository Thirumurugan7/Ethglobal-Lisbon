/** Base for every error this package raises. `code` is stable and machine-readable. */
export class ZgError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ConfigError extends ZgError {
  constructor(message: string) {
    super(message, "CONFIG");
  }
}

/** Router returned 429. `resetAt` comes from the X-Ratelimit-Reset-Day header. */
export class RateLimitError extends ZgError {
  constructor(message: string, readonly resetAt: string) {
    super(message, "RATE_LIMIT");
  }
}

/** Model output failed schema validation after the repair retry. `raw` is preserved for the audit record. */
export class SchemaValidationError extends ZgError {
  constructor(message: string, readonly raw: string) {
    super(message, "SCHEMA_VALIDATION");
  }
}

export class InsufficientFundsError extends ZgError {
  constructor(message: string, readonly balance: bigint, readonly required: bigint) {
    super(message, "INSUFFICIENT_FUNDS");
  }
}

/** Replay mode was asked for a request that has no recorded cassette. */
export class CassetteMissError extends ZgError {
  constructor(readonly key: string) {
    super(
      `No cassette for key "${key}". Re-record with ZG_LIVE=1, or check that the request is deterministic.`,
      "CASSETTE_MISS",
    );
  }
}

export class ChainReadError extends ZgError {
  constructor(message: string) {
    super(message, "CHAIN_READ");
  }
}

export class StorageError extends ZgError {
  constructor(message: string) {
    super(message, "STORAGE");
  }
}

/** Model output violated a bound the SolvencyGuard contract itself enforces. */
export class InvariantViolationError extends ZgError {
  constructor(message: string, readonly invariant: string) {
    super(message, "INVARIANT_VIOLATION");
  }
}
