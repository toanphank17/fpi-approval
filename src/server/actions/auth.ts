"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { LOCALE_COOKIE } from "@/i18n/request";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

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
    return { error: error?.status === 429 ? "rateLimited" : error?.code === "email_not_confirmed" ? "notConfirmed" : "invalid" };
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
  const { data: me } = await supabase.auth.getUser();
  const { error } = await supabase.auth.updateUser({ password: pw });
  if (error) return { error: "failed" };
  // an account created by an administrator with an initial password must change it once (Tom, 2026-12-24)
  if (me.user?.app_metadata?.must_change_password) {
    await createAdminClient().auth.admin.updateUserById(me.user.id, { app_metadata: { ...me.user.app_metadata, must_change_password: false } });
    await supabase.auth.refreshSession();
  }
  redirect("/dashboard");
}

const signUpSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(200),
  password_confirm: z.string(),
});

/** Self-registration. The account gets no role: a user administrator must grant access after the e-mail is verified. */
export async function signUp(_prev: { error?: string; ok?: boolean } | undefined, formData: FormData): Promise<{ error?: string; ok?: boolean }> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const f = parsed.error.issues[0]?.path[0];
    return { error: f === "password" ? "passwordRule" : f === "full_name" ? "nameRequired" : "invalidEmail" };
  }
  if (parsed.data.password !== parsed.data.password_confirm) return { error: "passwordMismatch" };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const k = `signup:${ip}`;
  const now = Date.now();
  const a = attempts.get(k);
  if (a && now - a.at < 60 * 60_000 && a.n >= 5) return { error: "rateLimited" };
  attempts.set(k, { n: (a && now - a.at < 60 * 60_000 ? a.n : 0) + 1, at: a && now - a.at < 60 * 60_000 ? a.at : now });

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { full_name: parsed.data.full_name }, emailRedirectTo: `${env().APP_BASE_URL}/auth/callback?next=/dashboard` },
  });
  if (error) console.error("signUp failed", error.status, error.code, error.message);
  if (error) return { error: error.status === 429 ? "rateLimited" : error.code === "weak_password" ? "passwordRule" : error.code === "email_address_invalid" ? "invalidEmail" : "signupFailed" };
  // Same answer whether or not the address already had an account (no account enumeration).
  return { ok: true };
}

/** Sends a password-reset link. Always answers the same way so it never reveals whether an account exists. */
export async function requestPasswordReset(_prev: { error?: string; ok?: boolean } | undefined, formData: FormData): Promise<{ error?: string; ok?: boolean }> {
  const email = z.string().trim().toLowerCase().email().max(254).safeParse(formData.get("email"));
  if (!email.success) return { error: "invalidEmail" };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const k = `reset:${ip}`;
  const now = Date.now();
  const a = attempts.get(k);
  if (a && now - a.at < 60 * 60_000 && a.n >= 5) return { error: "rateLimited" };
  attempts.set(k, { n: (a && now - a.at < 60 * 60_000 ? a.n : 0) + 1, at: a && now - a.at < 60 * 60_000 ? a.at : now });
  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(email.data, { redirectTo: `${env().APP_BASE_URL}/auth/callback?next=/auth/set-password` });
  return { ok: true };
}

/** Change password while signed in: the current password is checked first. */
export async function changePassword(_prev: { error?: string; ok?: boolean } | undefined, formData: FormData): Promise<{ error?: string; ok?: boolean }> {
  const current = String(formData.get("current_password") ?? "");
  const pw = String(formData.get("password") ?? "");
  if (pw.length < 10 || pw.length > 200) return { error: "passwordRule" };
  if (pw !== String(formData.get("password_confirm") ?? "")) return { error: "passwordMismatch" };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user?.email) redirect("/login");
  const check = await supabase.auth.signInWithPassword({ email: data.user.email, password: current });
  if (check.error) return { error: "currentInvalid" };
  const { error } = await supabase.auth.updateUser({ password: pw });
  if (error) return { error: "failed" };
  if (data.user.app_metadata?.must_change_password) {
    await createAdminClient().auth.admin.updateUserById(data.user.id, { app_metadata: { ...data.user.app_metadata, must_change_password: false } });
    await supabase.auth.refreshSession();
    redirect("/dashboard");
  }
  return { ok: true };
}
