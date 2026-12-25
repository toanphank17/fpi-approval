import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PO_CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;
export const PO_CODE_RE = "[0-9]{6}_(THEP|THUNG|MAY|KHAC)_[0-9]{3}_DNMH";

/** Next free PO code per category for today: shown as an example in the form only, never filled in for the user. */
export async function poSuggestions(supabase: SupabaseClient): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(PO_CLASSES.map(async (c) => {
    const { data } = await supabase.rpc("suggest_po_code", { p_classification: c });
    if (typeof data === "string") out[c] = data;
  }));
  return out;
}
