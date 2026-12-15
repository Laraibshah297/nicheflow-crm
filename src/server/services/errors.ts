export class NotFoundError extends Error {
  readonly code = "NOT_FOUND";
  constructor(what = "Record") {
    super(`${what} not found.`);
  }
}

export class ValidationError extends Error {
  readonly code = "VALIDATION";
}
