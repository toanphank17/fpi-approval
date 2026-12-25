import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PO_CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;

/** Next free ĐNMH number per category for today (DNMH_YYMMDD_CAT_NNN): an example in the form, never filled in. */
export async function requestNoSuggestions(supabase: SupabaseClient): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(PO_CLASSES.map(async (c) => {
    const { data } = await supabase.rpc("suggest_request_no", { p_classification: c });
    if (typeof data === "string") out[c] = data;
  }));
  return out;
}
