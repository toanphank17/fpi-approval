import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { one, pick } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Money } from "@/components/money";
import { EntityDialog } from "@/components/admin/entity-dialog";
import { updateRuleAction } from "@/server/actions/admin";

const CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;

export default async function RulesPage() {
  await requirePerm("admin.workflow");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const tcl = await getTranslations("classification");
  const trt = await getTranslations("requestType");
  const locale = await getLocale();
  const supabase = await createClient();
  const { data } = await supabase.from("approval_rules").select("id, request_type, priority, name, classifications, min_amount, max_amount, is_active, template:workflow_templates(code, name_vi, name_en)").order("request_type").order("priority");
  return (
    <>
      <PageHeader title={t("rulesTitle")} />
      <Alert tone="info" className="mb-3">{t("rulesNote")}</Alert>
      <Card>
        <Table>
          <THead><TR><TH>{tc("type")}</TH><TH>{t("priority")}</TH><TH>{t("classifications")}</TH><TH className="text-right">{t("minAmount")}</TH><TH className="text-right">{t("maxAmount")}</TH><TH>{t("template")}</TH><TH /><TH /></TR></THead>
          <TBody>
            {(data ?? []).map((r) => {
              const tpl = one(r.template as never) as { code: string; name_vi: string; name_en: string } | null;
              return (
                <TR key={r.id} className={r.is_active ? undefined : "opacity-60"}>
                  <TD>{trt(r.request_type as "purchase")}</TD>
                  <TD className="tabular">{r.priority}</TD>
                  <TD><div className="flex flex-wrap gap-1">{r.classifications?.length ? r.classifications.map((c: string) => <Badge key={c} tone="emerald">{tcl(c as "other")}</Badge>) : <Badge tone="slate">{tc("all")}</Badge>}</div></TD>
                  <TD className="text-right">{r.min_amount !== null ? <Money value={r.min_amount} /> : "—"}</TD>
                  <TD className="text-right">{r.max_amount !== null ? <Money value={r.max_amount} /> : "—"}</TD>
                  <TD>{pick(tpl, locale)} <Badge tone="slate">{tpl?.code}</Badge></TD>
                  <TD>{r.is_active ? <Badge tone="green">{tc("active")}</Badge> : <Badge tone="slate">{tc("inactive")}</Badge>}</TD>
                  <TD>
                    <EntityDialog mode="edit" title={`${r.name}`} fixed={{ rule: r.id }} action={updateRuleAction}
                      initial={{ classifications: r.classifications ?? [], min: r.min_amount !== null ? String(Number(r.min_amount)) : "", max: r.max_amount !== null ? String(Number(r.max_amount)) : "", active: r.is_active }}
                      fields={[{ name: "classifications", label: t("classifications"), type: "multiselect", options: CLASSES.map((c) => ({ value: c, label: tcl(c) })), hint: tc("all") + " = ∅" },
                        { name: "min", label: t("minAmount"), type: "number" }, { name: "max", label: t("maxAmount"), type: "number" }, { name: "active", label: tc("active"), type: "checkbox" }]} />
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
