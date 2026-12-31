export type ErrorCode = "invalid" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "rate_limited";

/** An error whose message is written for the person using the app. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError("not_found", `${what} was not found.`);
