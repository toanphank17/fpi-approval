"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseDbError, type ActionResult } from "@/lib/errors";
import { env } from "@/lib/env";
import { getSession, hasPerm } from "@/server/session";

const uuid = z.string().uuid();
const nul = (v: unknown) => (v === "" || v === undefined ? null : v);
const bad = (detail?: string): ActionResult<never> => ({ ok: false, error: { code: "INVALID_ACTION", detail } });

async function rpc<T>(fn: string, args: Record<string, unknown>, path: string): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: parseDbError(error) };
  revalidatePath(path);
  return { ok: true, data: data as T };
}

// ----- Organization ----------------------------------------------------------
export async function updateCompanyAction(input: { id: string; name_vi: string; name_en: string; tax_code: string; address: string; phone: string }) {
  const p = z.object({ id: uuid, name_vi: z.string().trim().min(2).max(300), name_en: z.string().trim().min(2).max(300), tax_code: z.string().max(30), address: z.string().max(500), phone: z.string().max(50) }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<null>("admin_update_company", { p_company: d.id, p_name_vi: d.name_vi, p_name_en: d.name_en, p_tax_code: d.tax_code, p_address: d.address, p_phone: d.phone }, "/admin/organization");
}

export async function upsertDepartmentAction(input: { company: string; id?: string | null; code: string; name_vi: string; name_en: string; active: boolean }) {
  const p = z.object({ company: uuid, id: uuid.nullish(), code: z.string().trim().min(1).max(30), name_vi: z.string().trim().min(2).max(200), name_en: z.string().trim().min(2).max(200), active: z.boolean() }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<string>("admin_upsert_department", { p_company: d.company, p_id: d.id ?? null, p_code: d.code, p_name_vi: d.name_vi, p_name_en: d.name_en, p_active: d.active }, "/admin/organization");
}

export async function upsertPositionAction(input: { company: string; id?: string | null; code: string; name_vi: string; name_en: string }) {
  const p = z.object({ company: uuid, id: uuid.nullish(), code: z.string().trim().min(1).max(30), name_vi: z.string().trim().min(2).max(200), name_en: z.string().trim().min(2).max(200) }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<string>("admin_upsert_position", { p_company: d.company, p_id: d.id ?? null, p_code: d.code, p_name_vi: d.name_vi, p_name_en: d.name_en }, "/admin/organization");
}

export async function setCompanyPolicyAction(company: string, enabled: boolean) {
  if (!uuid.safeParse(company).success) return bad();
  return rpc<null>("admin_set_company_policy", { p_company: company, p_quotation_exception_enabled: enabled }, "/admin/settings");
}

// ----- Users -----------------------------------------------------------------
const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254), full_name: z.string().trim().min(2).max(200), employee_code: z.string().trim().max(50).optional(),
  company: uuid, department: uuid.or(z.literal("")).optional(), role: z.string().regex(/^[a-z_]{2,40}$/).or(z.literal("")).optional(),
  // optional initial password: when given, the account is created already confirmed and no e-mail is sent
  password: z.string().min(10).max(72).or(z.literal("")).optional(),
});

/**
 * Creates the auth user through the service role (invitation email from Supabase Auth), then the profile,
 * membership and first role through the caller's own session so the database enforces admin permissions.
 */
export async function inviteUserAction(input: z.input<typeof inviteSchema>): Promise<ActionResult<string>> {
  const session = await getSession();
  if (!session || !hasPerm(session, "admin.users")) return { ok: false, error: { code: "NOT_AUTHORIZED" } };
  const p = inviteSchema.safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  const admin = createAdminClient();
  const redirectTo = `${env().APP_BASE_URL}/auth/callback?next=/auth/set-password`;
  const { data, error } = d.password
    ? await admin.auth.admin.createUser({
        email: d.email, password: d.password, email_confirm: true,
        user_metadata: { full_name: d.full_name }, app_metadata: { created_by_admin: true, must_change_password: true },
      })
    : await admin.auth.admin.inviteUserByEmail(d.email, { redirectTo, data: { full_name: d.full_name } });
  if (error || !data.user) return { ok: false, error: { code: /already|exists/i.test(error?.message ?? "") ? "USER_EXISTS" : error?.code === "weak_password" ? "VALIDATION" : "INVITE_FAILED" } };
  const userId = data.user.id;
  const supabase = await createClient();
  const steps: [string, Record<string, unknown>][] = [
    ["admin_create_profile", { p_user: userId, p_email: d.email, p_full_name: d.full_name, p_employee_code: d.employee_code || null }],
    ["admin_set_membership", { p_user: userId, p_company: d.company, p_department: d.department || null, p_position: null, p_primary: true, p_active: true }],
  ];
  if (d.role) steps.push(["admin_grant_role", { p_user: userId, p_role_code: d.role, p_company: d.company, p_department: null }]);
  for (const [fn, args] of steps) {
    const { error: e } = await supabase.rpc(fn, args);
    if (e) {
      // roll back the auth user if the profile could not be created (keeps auth and profiles consistent)
      if (fn === "admin_create_profile") await admin.auth.admin.deleteUser(userId);
      return { ok: false, error: parseDbError(e) };
    }
  }
  revalidatePath("/admin/users");
  return { ok: true, data: userId };
}

export async function updateProfileAction(input: { user: string; full_name: string; phone: string; employee_code: string; active?: boolean }) {
  const p = z.object({ user: uuid, full_name: z.string().trim().min(2).max(200), phone: z.string().max(50), employee_code: z.string().max(50), active: z.boolean().default(true) }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<null>("admin_update_profile", { p_user: d.user, p_full_name: d.full_name, p_phone: d.phone, p_employee_code: d.employee_code, p_active: d.active }, "/admin/users");
}

export async function setMembershipAction(input: { user: string; company: string; department: string | null; position: string | null; primary: boolean; active: boolean }) {
  const p = z.object({ user: uuid, company: uuid, department: z.preprocess(nul, uuid.nullable()), position: z.preprocess(nul, uuid.nullable()), primary: z.boolean(), active: z.boolean() }).safeParse(input);
  if (!p.success) return bad();
  const d = p.data;
  return rpc<string>("admin_set_membership", { p_user: d.user, p_company: d.company, p_department: d.department, p_position: d.position, p_primary: d.primary, p_active: d.active }, "/admin/users");
}

export async function grantRoleAction(input: { user: string; role: string; company: string | null; department: string | null }) {
  const p = z.object({ user: uuid, role: z.string().regex(/^[a-z_]{2,40}$/), company: z.preprocess(nul, uuid.nullable()), department: z.preprocess(nul, uuid.nullable()) }).safeParse(input);
  if (!p.success) return bad();
  const d = p.data;
  return rpc<string>("admin_grant_role", { p_user: d.user, p_role_code: d.role, p_company: d.company, p_department: d.department }, "/admin/users");
}

export async function revokeRoleAction(userRole: string) {
  if (!uuid.safeParse(userRole).success) return bad();
  return rpc<null>("admin_revoke_role", { p_user_role: userRole }, "/admin/users");
}

// ----- Workflows & rules -----------------------------------------------------
export async function cloneVersionAction(template: string) {
  if (!uuid.safeParse(template).success) return bad();
  return rpc<string>("admin_clone_workflow_version", { p_template: template }, "/admin/workflows");
}
export async function publishVersionAction(version: string) {
  if (!uuid.safeParse(version).success) return bad();
  return rpc<null>("admin_publish_workflow_version", { p_version: version }, "/admin/workflows");
}
export async function discardDraftAction(version: string) {
  if (!uuid.safeParse(version).success) return bad();
  return rpc<null>("admin_discard_workflow_draft", { p_version: version }, "/admin/workflows");
}
export async function updateStageAction(input: { stage: string; name_vi: string; name_en: string; enabled: boolean; sla: number | string | null; role: string; company: string }) {
  const p = z.object({ stage: uuid, name_vi: z.string().trim().min(2).max(200), name_en: z.string().trim().min(2).max(200), enabled: z.boolean(),
    sla: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : Number(v)), z.number().int().min(1).max(2000).nullable()), role: z.string().max(40), company: z.enum(["request", "parent", "any"]) }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<null>("admin_update_stage", { p_stage: d.stage, p_name_vi: d.name_vi, p_name_en: d.name_en, p_enabled: d.enabled, p_sla_hours: d.sla, p_role_code: d.role, p_assignment_company: d.company }, "/admin/workflows");
}
export async function updateRuleAction(input: { rule: string; classifications: string[] | null; min: string | null; max: string | null; active: boolean }) {
  const amount = z.preprocess(nul, z.string().regex(/^\d{1,15}$/).nullable());
  const p = z.object({ rule: uuid, classifications: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? null : v), z.array(z.enum(["steel", "carton", "subcontract_sewing", "other"])).nullable()), min: amount, max: amount, active: z.boolean() }).safeParse(input);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const d = p.data;
  return rpc<null>("admin_update_approval_rule", { p_rule: d.rule, p_classifications: d.classifications, p_min: d.min, p_max: d.max, p_active: d.active }, "/admin/rules");
}

// ----- Settings ----------------------------------------------------------------
export async function setSystemSettingAction(key: string, raw: string) {
  if (!/^[a-z_]{2,60}$/.test(key)) return bad();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return bad("json"); }
  return rpc<null>("admin_set_system_setting", { p_key: key, p_value: value }, "/admin/settings");
}

export async function runEmailWorkerAction(): Promise<ActionResult<{ claimed: number; sent: number; failed: number; suppressed: number }>> {
  const session = await getSession();
  if (!session || !hasPerm(session, "admin.settings")) return { ok: false, error: { code: "NOT_AUTHORIZED" } };
  const { processEmailBatch } = await import("@/server/email/worker");
  const r = await processEmailBatch(50);
  revalidatePath("/admin/settings");
  return { ok: true, data: r };
}
