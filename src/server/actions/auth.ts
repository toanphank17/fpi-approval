"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { LOCALE_COOKIE } from "@/i18n/request";

const loginSchema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200), next: z.string().optional() });

// In-memory throttle per IP+email as a first line of defence; Supabase Auth also rate-limits sign-ins.
const attempts = new Map<string, { n: number; at: number }>();

export async function signIn(_prev: { error?: string } | undefined, formData: FormData): Promise<{ error?: string }> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "invalid" };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const k = `${ip}:${parsed.data.email.toLowerCase()}`;
  const now = Date.now();
  const a = attempts.get(k);
  if (a && now - a.at < 15 * 60_000 && a.n >= 10) return { error: "rateLimited" };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: parsed.data.email, password: parsed.data.password });
  if (error || !data.user) {
    attempts.set(k, { n: (a && now - a.at < 15 * 60_000 ? a.n : 0) + 1, at: a?.at && now - a.at < 15 * 60_000 ? a.at : now });
    return { error: error?.status === 429 ? "rateLimited" : "invalid" };
  }
  attempts.delete(k);
  const { data: profile } = await supabase.from("profiles").select("is_active").eq("id", data.user.id).maybeSingle();
  if (!profile?.is_active) {
    await supabase.auth.signOut();
    return { error: "disabled" };
  }
  const { data: prefs } = await supabase.from("user_preferences").select("locale").eq("user_id", data.user.id).maybeSingle();
  (await cookies()).set(LOCALE_COOKIE, prefs?.locale === "en" ? "en" : "vi", { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const next = parsed.data.next;
  // only allow relative, same-site redirects (no open redirect)
  redirect(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function setLocale(locale: "vi" | "en") {
  if (locale !== "vi" && locale !== "en") return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) await supabase.rpc("set_my_preferences", { p_locale: locale });
}

export async function setPassword(_prev: { error?: string; ok?: boolean } | undefined, formData: FormData) {
  const pw = String(formData.get("password") ?? "");
  if (pw.length < 10) return { error: "short" };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: pw });
  if (error) return { error: "failed" };
  redirect("/dashboard");
}
