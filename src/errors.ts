/** A problem reported to the caller as it is. */
export class RequestError extends Error {
  /** @param code a fixed name for the problem, for an app to act on */
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
