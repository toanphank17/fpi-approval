type Prof = { full_name: string } | { full_name: string }[] | null | undefined;
/** The requester name printed on the form: the name typed on the form, else the account's name. */
export function requesterName(r: { requester_name?: string | null; requester?: Prof }): string {
  const typed = (r.requester_name ?? "").trim();
  if (typed) return typed;
  const p = Array.isArray(r.requester) ? r.requester[0] : r.requester;
  return p?.full_name ?? "";
}
/** The account that created the request, when its name differs from the name on the form. */
export function creatorIfDifferent(r: { requester_name?: string | null; requester?: Prof }): string | null {
  const p = Array.isArray(r.requester) ? r.requester[0] : r.requester;
  const typed = (r.requester_name ?? "").trim();
  return typed && p?.full_name && typed !== p.full_name ? p.full_name : null;
}
