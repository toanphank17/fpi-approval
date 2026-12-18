import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData, one, pick } from "@/server/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ActionButton, EntityDialog } from "@/components/admin/entity-dialog";
import { cloneVersionAction, discardDraftAction, publishVersionAction, updateStageAction } from "@/server/actions/admin";

type Stage = { id: string; version_id: string; stage_key: string; seq: number; name_vi: string; name_en: string; stage_kind: string; is_enabled: boolean;
  assignment_company: string; allowed_actions: string[]; sla_hours: number | null; role: { code: string; name_vi: string; name_en: string } | null;
  fields: { party: string; field_key: string }[] };

export default async function WorkflowsPage() {
  await requirePerm("admin.workflow");
  const t = await getTranslations("admin");
  const td = await getTranslations("decision");
  const tr = await getTranslations("route");
  const locale = await getLocale();
  const ref = await getRefData();
  const supabase = await createClient();
  const [{ data: templates }, { data: versions }, { data: stages }] = await Promise.all([
    supabase.from("workflow_templates").select("id, code, request_type, route_code, name_vi, name_en").order("code"),
    supabase.from("workflow_versions").select("id, template_id, version_no, status, post_review_enabled, published_at, notes").order("version_no", { ascending: false }),
    supabase.from("workflow_stages").select("id, version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_company, allowed_actions, sla_hours, role:roles(code, name_vi, name_en), fields:workflow_field_permissions(party, field_key)").order("seq"),
  ]);
  const st = (stages ?? []).map((s) => ({ ...s, role: one(s.role as never) })) as unknown as Stage[];
  const roleOptions = ref.roles.filter((r) => !r.is_administrative).map((r) => ({ value: r.code, label: pick(r, locale) }));
  const companyOptions = ["request", "parent", "any"].map((v) => ({ value: v, label: t(`company_${v}` as "company_any") }));
  const order = ["PR_S", "PAY_S", "PR_A", "PAY_A", "PR_B", "PAY_B"];
  const sorted = [...(templates ?? [])].sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
  const VTONE = { draft: "amber", active: "green", retired: "slate" } as const;
  return (
    <>
      <PageHeader title={t("workflowsTitle")} />
      <Alert tone="info" className="mb-4">{t("versionNote")}</Alert>
      <div className="grid gap-4 2xl:grid-cols-2">
        {sorted.map((tpl) => {
          const vs = (versions ?? []).filter((v) => v.template_id === tpl.id && v.status !== "retired");
          const hasDraft = vs.some((v) => v.status === "draft");
          return (
            <Card key={tpl.id}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">{pick(tpl, locale)} <Badge tone="slate">{tpl.code}</Badge> <Badge tone="emerald">{tr(tpl.route_code as "A")}</Badge></CardTitle>
                {!hasDraft ? <ActionButton label={t("cloneVersion")} action={cloneVersionAction} args={[tpl.id]} /> : null}
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {vs.map((v) => (
                  <section key={v.id}>
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold">{t("version")} {v.version_no}</span>
                      <Badge tone={VTONE[v.status as keyof typeof VTONE]}>{t(`versionStatus_${v.status}` as "versionStatus_draft")}</Badge>
                      {v.post_review_enabled ? <Badge tone="blue">{t("postReviewEnabled")}</Badge> : null}
                      {v.status === "draft" ? <span className="ml-auto flex gap-1">
                        <ActionButton label={t("publish")} variant="default" action={publishVersionAction} args={[v.id]} confirmText={t("publish") + "?"} />
                        <ActionButton label={t("discardDraft")} variant="ghost" action={discardDraftAction} args={[v.id]} confirmText="?" />
                      </span> : null}
                    </div>
                    <Table className="text-sm">
                      <THead><TR><TH>{t("seq")}</TH><TH>{t("stages")}</TH><TH>{t("assignee")}</TH><TH>{t("sla")}</TH><TH>{t("allowedActions")}</TH><TH /></TR></THead>
                      <TBody>
                        {st.filter((s) => s.version_id === v.id).map((s) => (
                          <TR key={s.id} className={s.is_enabled ? undefined : "opacity-60"}>
                            <TD className="tabular">{s.seq}</TD>
                            <TD><p className="font-medium">{pick(s, locale)}</p><p className="text-xs text-muted-foreground">{t(`kind_${s.stage_kind}` as "kind_review")}{!s.is_enabled ? ` · ${t("stageDisabled")}` : ""}</p>
                              {s.fields.length && s.stage_kind !== "submission" ? <p className="text-xs text-muted-foreground">{t("editableFields")}: {s.fields.map((f) => f.field_key).join(", ")}</p> : null}</TD>
                            <TD>{s.role ? pick(s.role, locale) : "—"}<p className="text-xs text-muted-foreground">{t(`company_${s.assignment_company}` as "company_any")}</p></TD>
                            <TD className="tabular">{s.sla_hours ?? "—"}</TD>
                            <TD><div className="flex flex-wrap gap-1">{s.allowed_actions.filter((a) => !["save_draft", "upload", "comment"].includes(a)).map((a) => <Badge key={a} tone="slate">{td.has(a as "approve") ? td(a as "approve") : a}</Badge>)}</div></TD>
                            <TD>{v.status === "draft" && s.stage_kind !== "submission" ? (
                              <EntityDialog mode="edit" title={pick(s, locale)} action={updateStageAction} fixed={{ stage: s.id }}
                                initial={{ name_vi: s.name_vi, name_en: s.name_en, enabled: s.is_enabled, sla: s.sla_hours, role: s.role?.code ?? "", company: s.assignment_company }}
                                fields={[{ name: "name_vi", label: t("stageNameVi"), required: true, wide: true }, { name: "name_en", label: t("stageNameEn"), required: true, wide: true },
                                  { name: "role", label: t("assignee"), type: "select", options: roleOptions }, { name: "company", label: t("assignmentCompany"), type: "select", options: companyOptions },
                                  { name: "sla", label: t("sla"), type: "number" }, { name: "enabled", label: "✓", type: "checkbox" }]} />
                            ) : null}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </section>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
