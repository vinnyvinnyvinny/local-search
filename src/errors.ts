/** A problem reported to the caller as it is. */
export class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
