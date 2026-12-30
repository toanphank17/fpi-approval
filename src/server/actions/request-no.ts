"use server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const NO = /^DNMH_(\d{6})_(THEP|THUNG|MAY|KHAC)_(\d{3})$/;

/**
 * Is this ĐNMH number already used, and which is the next free one with the same date and category?
 * Requesters can't see other people's requests, so the check reads all numbers with the service client
 * and returns only "taken" and the next free number, nothing about the request that holds it.
 */
export async function checkRequestNoAction(no: string, excludeId?: string): Promise<{ taken: boolean; next: string } | null> {
  const v = (no ?? "").trim().toUpperCase();
  const m = v.match(NO);
  if (!m) return null;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const prefix = `DNMH_${m[1]}_${m[2]}_`;
  const admin = createAdminClient();
  let q = admin.from("requests").select("id, request_no").like("request_no", `${prefix}%`);
  if (excludeId && /^[0-9a-f-]{36}$/i.test(excludeId)) q = q.neq("id", excludeId);
  const { data, error } = await q.limit(1000);
  if (error) return null;
  const used = new Set((data ?? []).map((r) => r.request_no as string));
  let n = 1;
  while (used.has(prefix + String(n).padStart(3, "0")) && n < 999) n++;
  return { taken: used.has(v), next: prefix + String(n).padStart(3, "0") };
}
