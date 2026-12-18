import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm, hasPerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData, one, pick } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, PageHeader } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ActionButton, EntityDialog } from "@/components/admin/entity-dialog";
import { grantRoleAction, inviteUserAction, revokeRoleAction, setMembershipAction, updateProfileAction } from "@/server/actions/admin";

const PAGE = 25;

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const sp = await searchParams;
  const session = await requirePerm("admin.users");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const locale = await getLocale();
  const ref = await getRefData();
  const supabase = await createClient();
  const page = Math.max(1, Number(sp.page) || 1);
  let q = supabase.from("profiles").select("id, email, full_name, employee_code, phone, is_active, is_demo", { count: "exact" }).order("full_name").range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.q) { const s = sp.q.replace(/[%_\\,()]/g, ""); q = q.or(`full_name.ilike.%${s}%,email.ilike.%${s}%,employee_code.ilike.%${s}%`); }
  const { data: users, count } = await q;
  const ids = (users ?? []).map((u) => u.id);
  const [{ data: roles }, { data: mems }, { data: positions }] = await Promise.all([
    ids.length ? supabase.from("user_roles").select("id, user_id, company_id, department_id, is_active, role:roles(code, name_vi, name_en, is_administrative)").in("user_id", ids).eq("is_active", true) : Promise.resolve({ data: [] }),
    ids.length ? supabase.from("company_memberships").select("id, user_id, company_id, department_id, position_id, is_primary, is_active").in("user_id", ids) : Promise.resolve({ data: [] }),
    supabase.from("positions").select("id, company_id, code, name_vi, name_en"),
  ]);
  const { data: pendingRaw } = await supabase.rpc("pending_users");
  const pendingUsers = (pendingRaw ?? []) as { id: string; email: string; full_name: string; created_at: string }[];
  const canAdminRoles = hasPerm(session, "admin.roles_admin");
  const roleOptions = ref.roles.filter((r) => canAdminRoles || !r.is_administrative).map((r) => ({ value: r.code, label: pick(r, locale) }));
  const companyOptions = ref.companies.map((c) => ({ value: c.id, label: c.code }));
  const deptOptions = [{ value: "", label: "—" }, ...ref.departments.map((d) => ({ value: d.id, label: `${ref.companies.find((c) => c.id === d.company_id)?.code} · ${pick(d, locale)}` }))];
  const cname = (id: string | null) => (id ? ref.companies.find((c) => c.id === id)?.code ?? "?" : t("scopeAll"));
  const dname = (id: string | null) => (id ? pick(ref.departments.find((d) => d.id === id), locale) : null);
  const pname = (id: string | null) => (id ? pick((positions ?? []).find((p) => p.id === id), locale) : null);

  return (
    <>
      <PageHeader title={t("usersTitle")} description={tc("results", { count: count ?? 0 })} actions={
        <EntityDialog title={t("inviteUser")} note={t("inviteNote")} action={inviteUserAction}
          initial={{ company: ref.companies[0]?.id ?? "", role: "requester" }}
          fields={[{ name: "full_name", label: t("fullName"), required: true }, { name: "email", label: "Email", type: "email", required: true },
            { name: "password", label: t("initialPassword"), type: "password", hint: t("initialPasswordHint") },
            { name: "employee_code", label: t("employeeCode") }, { name: "company", label: tc("company"), type: "select", options: companyOptions, required: true },
            { name: "department", label: tc("department"), type: "select", options: deptOptions }, { name: "role", label: t("grantRole"), type: "select", options: [{ value: "", label: "—" }, ...roleOptions] }]} />
      } />
      <Alert tone="info" className="mb-3">{t("adminNoApproval")}</Alert>
      {pendingUsers.length ? (
        <Card className="mb-3 border-amber-300 p-4">
          <h2 className="text-sm font-semibold">{t("pendingUsers", { count: pendingUsers.length })}</h2>
          <p className="mb-2 text-xs text-muted-foreground">{t("pendingUsersHint")}</p>
          <ul className="flex flex-wrap gap-2">
            {pendingUsers.map((u) => (
              <li key={u.id}>
                <a href={`/admin/users?q=${encodeURIComponent(u.email)}`} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm hover:bg-muted">
                  <span className="font-medium">{u.full_name}</span><span className="text-xs text-muted-foreground">{u.email}</span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card>
        <form className="flex gap-2 border-b border-border p-3" action="/admin/users">
          <Input name="q" defaultValue={sp.q} placeholder={tc("search")} aria-label={tc("search")} className="w-72" />
          <Button type="submit" variant="outline" size="sm">{tc("search")}</Button>
        </form>
        <Table>
          <THead><TR><TH>{t("fullName")}</TH><TH>{t("memberships")}</TH><TH>{t("roles")}</TH><TH /></TR></THead>
          <TBody>
            {(users ?? []).map((u) => {
              const self = u.id === session.userId;
              return (
                <TR key={u.id} className={u.is_active ? undefined : "opacity-60"}>
                  <TD className="align-top">
                    <p className="font-medium">{u.full_name} {u.is_demo ? <Badge tone="amber">DEMO</Badge> : null} {!u.is_active ? <Badge tone="slate">{tc("inactive")}</Badge> : null}</p>
                    <p className="text-xs text-muted-foreground">{u.email}{u.employee_code ? ` · ${u.employee_code}` : ""}</p>
                  </TD>
                  <TD className="align-top">
                    <ul className="flex flex-col gap-1 text-sm">
                      {(mems ?? []).filter((m) => m.user_id === u.id).map((m) => (
                        <li key={m.id} className={m.is_active ? undefined : "line-through opacity-60"}>
                          <Badge tone="slate">{cname(m.company_id)}</Badge> {dname(m.department_id)}{m.position_id ? ` · ${pname(m.position_id)}` : ""}{m.is_primary ? ` (${t("primary")})` : ""}
                        </li>
                      ))}
                    </ul>
                    <EntityDialog title={t("addMembership")} triggerLabel={t("addMembership")} mode="edit" action={setMembershipAction} fixed={{ user: u.id, position: null }}
                      initial={{ company: ref.companies[0]?.id, department: "", primary: false, active: true }}
                      fields={[{ name: "company", label: tc("company"), type: "select", options: companyOptions, required: true },
                        { name: "department", label: tc("department"), type: "select", options: deptOptions },
                        { name: "primary", label: t("primary"), type: "checkbox" }, { name: "active", label: tc("active"), type: "checkbox" }]} />
                  </TD>
                  <TD className="align-top">
                    <ul className="flex flex-col gap-1">
                      {(roles ?? []).filter((r) => r.user_id === u.id).map((r) => {
                        const role = one(r.role as never) as { code: string; name_vi: string; name_en: string; is_administrative: boolean } | null;
                        return (
                          <li key={r.id} className="flex items-center gap-2 text-sm">
                            <Badge tone={role?.is_administrative ? "violet" : "emerald"}>{pick(role, locale)}</Badge>
                            <span className="text-xs text-muted-foreground">{cname(r.company_id)}{r.department_id ? ` · ${dname(r.department_id)}` : ""}</span>
                            {!self && (canAdminRoles || !role?.is_administrative) ? <ActionButton label={t("revoke")} variant="ghost" action={revokeRoleAction} args={[r.id]} confirmText="?" /> : null}
                          </li>
                        );
                      })}
                    </ul>
                    {!self ? (
                      <EntityDialog title={t("grantRole")} triggerLabel={t("grantRole")} mode="edit" action={grantRoleAction} fixed={{ user: u.id }}
                        initial={{ role: "requester", company: ref.companies[0]?.id ?? "", department: "" }}
                        fields={[{ name: "role", label: t("roles"), type: "select", options: roleOptions, required: true },
                          { name: "company", label: t("scopeCompany"), type: "select", options: [{ value: "", label: t("scopeAll") }, ...companyOptions] },
                          { name: "department", label: t("scopeDepartment"), type: "select", options: deptOptions }]} />
                    ) : null}
                  </TD>
                  <TD className="align-top">
                    <EntityDialog title={tc("edit")} mode="edit" action={updateProfileAction} fixed={{ user: u.id }}
                      initial={{ full_name: u.full_name, phone: u.phone ?? "", employee_code: u.employee_code ?? "", active: u.is_active }}
                      fields={[{ name: "full_name", label: t("fullName"), required: true, wide: true }, { name: "phone", label: t("phone") }, { name: "employee_code", label: t("employeeCode") },
                        ...(self ? [] : [{ name: "active", label: t("accountActive"), type: "checkbox" as const }])]} />
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
        <Pagination page={page} pageCount={Math.max(1, Math.ceil((count ?? 0) / PAGE))} params={sp as Record<string, string>} basePath="/admin/users" />
      </Card>
    </>
  );
}
