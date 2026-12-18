/** Map database error codes (raised as "FPI:<CODE>") to translation keys under `errors`. */
export interface ActionError { code: string; detail?: string }

export function parseDbError(e: unknown): ActionError {
  const err = e as { message?: string; details?: string; code?: string } | null;
  const msg = err?.message ?? "";
  const m = /FPI:([A-Z_]+)/.exec(msg);
  if (m) return { code: m[1], detail: err?.details || undefined };
  if (err?.code === "42501" || /permission denied/i.test(msg)) return { code: "NOT_AUTHORIZED" };
  return { code: "UNEXPECTED" };
}

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: ActionError };
