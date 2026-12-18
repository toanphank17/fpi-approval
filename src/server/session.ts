import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Permission =
  | "request.create" | "request.view_company" | "request.view_all" | "request.comment" | "request.export"
  | "supplier.manage" | "purchase.record_execution" | "payment.record" | "payment.confirm" | "post_review.perform"
  | "audit.view" | "admin.users" | "admin.roles_admin" | "admin.org" | "admin.workflow" | "admin.settings";

export interface SessionInfo {
  userId: string;
  email: string;
  fullName: string;
  locale: "vi" | "en";
  permissions: Set<Permission>;
  /** company ids where the user holds a permission (null = all companies) */
  permissionScopes: { permission: Permission; companyId: string | null }[];
  memberships: { companyId: string; departmentId: string | null; companyName: { vi: string; en: string }; departmentName: { vi: string; en: string } | null }[];
  roles: { code: string; companyId: string | null; nameVi: string; nameEn: string }[];
}

/** Loads the signed-in user's profile and permission set once per request. Returns null when signed out or disabled. */
export const getSession = cache(async (): Promise<SessionInfo | null> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const [{ data: profile }, { data: perms }, { data: prefs }, { data: memberships }, { data: roles }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, is_active").eq("id", auth.user.id).maybeSingle(),
    supabase.rpc("my_permissions"),
    supabase.from("user_preferences").select("locale").eq("user_id", auth.user.id).maybeSingle(),
    supabase.from("company_memberships")
      .select("company_id, department_id, companies(name_vi, name_en), departments(name_vi, name_en)")
      .eq("user_id", auth.user.id).eq("is_active", true),
    supabase.from("user_roles").select("company_id, roles(code, name_vi, name_en)").eq("user_id", auth.user.id).eq("is_active", true),
  ]);
  if (!profile || !profile.is_active) return null;
  const scopes = ((perms ?? []) as { permission: Permission; company_id: string | null }[]).map((p) => ({ permission: p.permission, companyId: p.company_id }));
  type Named = { name_vi: string; name_en: string };
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
  return {
    userId: profile.id,
    email: profile.email,
    fullName: profile.full_name,
    locale: prefs?.locale === "en" ? "en" : "vi",
    permissions: new Set(scopes.map((s) => s.permission)),
    permissionScopes: scopes,
    memberships: (memberships ?? []).map((m) => {
      const c = one(m.companies as Named | Named[] | null);
      const d = one(m.departments as Named | Named[] | null);
      return {
        companyId: m.company_id, departmentId: m.department_id,
        companyName: { vi: c?.name_vi ?? "", en: c?.name_en ?? "" },
        departmentName: d ? { vi: d.name_vi, en: d.name_en } : null,
      };
    }),
    roles: (roles ?? []).map((r) => {
      const role = one(r.roles as unknown as { code: string; name_vi: string; name_en: string } | null);
      return { code: role?.code ?? "", companyId: r.company_id, nameVi: role?.name_vi ?? "", nameEn: role?.name_en ?? "" };
    }),
  };
});

export async function requireSession(): Promise<SessionInfo> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export function hasPerm(s: SessionInfo, ...p: Permission[]) {
  return p.some((x) => s.permissions.has(x));
}

/** Page guard: renders 404 for users without any of the permissions (never reveals admin pages). */
export async function requirePerm(...p: Permission[]) {
  const s = await requireSession();
  if (!hasPerm(s, ...p)) {
    const { notFound } = await import("next/navigation");
    notFound();
  }
  return s;
}
