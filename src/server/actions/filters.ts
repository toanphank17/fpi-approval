"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({ name: z.string().trim().min(1).max(80), filters: z.record(z.string(), z.string().max(200)) });

export async function saveFilter(name: string, filters: Record<string, string>) {
  const parsed = schema.safeParse({ name, filters });
  if (!parsed.success) return { ok: false };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { ok: false };
  await supabase.from("saved_filters").delete().eq("user_id", data.user.id).eq("scope", "requests").eq("name", parsed.data.name);
  const { error } = await supabase.from("saved_filters").insert({ user_id: data.user.id, scope: "requests", name: parsed.data.name, filters: parsed.data.filters });
  return { ok: !error };
}
