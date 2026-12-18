/** Map database error codes (raised as "FPI:<CODE>") to translation keys under `errors`. */
export interface ActionError { code: string; detail?: string }

export function parseDbError(e: unknown): ActionError {
  const err = e as { message?: string; details?: string; code?: string } | null;
  const msg = err?.message ?? "";
  const m = /FPI:([A-Z_]+)/.exec(msg);
  if (m) return { code: m[1], detail: err?.details || undefined };
  if (err?.code === "42501" || /permission denied/i.test(msg)) return { code: "NOT_AUTHORIZED" };
  // Unknown database errors are logged on the server (code and message only, no request data) so they can be diagnosed.
  if (typeof window === "undefined") console.error("Unexpected database error", err?.code, msg, err?.details ?? "");
  return { code: "UNEXPECTED", detail: err?.code };
}

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: ActionError };
