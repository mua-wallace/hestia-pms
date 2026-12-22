/** An error the person can act on, with the HTTP status the API answers. */
export class PmsError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** The database's refusals (SQLSTATE) as HTTP statuses: 42501 not allowed, P0002 not found, PT409 conflict. */
export function statusOf(code: string | undefined): number {
  if (code === "42501") return 403;
  if (code === "P0002") return 404;
  if (code?.startsWith("PT")) return Number(code.slice(2)) || 400;
  if (code === "P0001" || code === "22023" || code === "23505") return 400;
  return 500;
}

/** A Supabase error as a PmsError: the database's own message when it is meant for people. */
export function fromDb(error: { code?: string; message: string }): PmsError {
  const status = statusOf(error.code);
  return new PmsError(status === 500 ? "Something went wrong in the PMS." : error.message, status);
}
