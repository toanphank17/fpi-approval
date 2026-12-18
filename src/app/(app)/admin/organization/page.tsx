import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData, pick } from "@/server/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { KeyValue, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EntityDialog } from "@/components/admin/entity-dialog";
import { updateCompanyAction, upsertDepartmentAction, upsertPositionAction } from "@/server/actions/admin";

export default async function OrganizationPage() {
  await requirePerm("admin.org");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const locale = await getLocale();
  const ref = await getRefData();
  const supabase = await createClient();
  const { data: positions } = await supabase.from("positions").select("id, company_id, code, name_vi, name_en").order("code");
  const deptFields = [
    { name: "code", label: t("code"), required: true }, { name: "name_vi", label: t("nameVi"), required: true }, { name: "name_en", label: t("nameEn"), required: true },
    { name: "active", label: tc("active"), type: "checkbox" as const },
  ];
  const posFields = deptFields.slice(0, 3);
  return (
    <>
      <PageHeader title={t("orgTitle")} />
      <div className="flex flex-col gap-4">
        {ref.companies.map((c) => (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">{pick(c, locale)}<Badge tone={c.company_type === "parent" ? "emerald" : "slate"}>{c.company_type === "parent" ? t("parent") : t("subsidiary")}</Badge></CardTitle>
              <EntityDialog mode="edit" title={tc("edit")} triggerLabel={tc("edit")} action={updateCompanyAction} fixed={{ id: c.id }}
                initial={{ name_vi: c.name_vi, name_en: c.name_en, tax_code: c.tax_code ?? "", address: c.address ?? "", phone: c.phone ?? "" }}
                fields={[{ name: "name_vi", label: t("nameVi"), required: true, wide: true }, { name: "name_en", label: t("nameEn"), required: true, wide: true },
                  { name: "tax_code", label: t("taxCode") }, { name: "phone", label: t("phone") }, { name: "address", label: t("address"), wide: true }]} />
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <dl className="grid gap-3 sm:grid-cols-4">
                <KeyValue label={t("code")}>{c.code}</KeyValue><KeyValue label={t("taxCode")}>{c.tax_code ?? "—"}</KeyValue>
                <KeyValue label={t("phone")}>{c.phone ?? "—"}</KeyValue><KeyValue label={t("address")}>{c.address ?? "—"}</KeyValue>
              </dl>
              <div className="grid gap-4 lg:grid-cols-2">
                <section>
                  <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">{t("departments")}</h3>
                    <EntityDialog title={t("addDepartment")} fields={deptFields} fixed={{ company: c.id, id: null }} action={upsertDepartmentAction} initial={{ active: true }} /></div>
                  <Table><THead><TR><TH>{t("code")}</TH><TH>{tc("name")}</TH><TH /><TH /></TR></THead><TBody>
                    {ref.departments.filter((d) => d.company_id === c.id).map((d) => (
                      <TR key={d.id}><TD className="tabular">{d.code}</TD><TD>{pick(d, locale)}</TD><TD>{d.is_active ? null : <Badge tone="slate">{tc("inactive")}</Badge>}</TD>
                        <TD><EntityDialog mode="edit" title={tc("edit")} fields={deptFields} fixed={{ company: c.id, id: d.id }} action={upsertDepartmentAction}
                          initial={{ code: d.code, name_vi: d.name_vi, name_en: d.name_en, active: d.is_active }} /></TD></TR>
                    ))}
                  </TBody></Table>
                </section>
                <section>
                  <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">{t("positions")}</h3>
                    <EntityDialog title={t("addPosition")} fields={posFields} fixed={{ company: c.id, id: null }} action={upsertPositionAction} /></div>
                  <Table><THead><TR><TH>{t("code")}</TH><TH>{tc("name")}</TH><TH /></TR></THead><TBody>
                    {(positions ?? []).filter((p) => p.company_id === c.id).map((p) => (
                      <TR key={p.id}><TD className="tabular">{p.code}</TD><TD>{pick(p, locale)}</TD>
                        <TD><EntityDialog mode="edit" title={tc("edit")} fields={posFields} fixed={{ company: c.id, id: p.id }} action={upsertPositionAction} initial={{ code: p.code, name_vi: p.name_vi, name_en: p.name_en }} /></TD></TR>
                    ))}
                  </TBody></Table>
                </section>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
