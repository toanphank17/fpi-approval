import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { getRefData } from "@/server/queries";
import { PageHeader } from "@/components/ui/misc";
import { Card, CardContent } from "@/components/ui/card";
import { NewRequestForm } from "./new-request-form";
import { createClient } from "@/lib/supabase/server";
import { requestNoSuggestions } from "@/server/po-code";

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const session = await requirePerm("request.create");
  const { type: rawType } = await searchParams;
  const type = rawType === "payment" ? "payment" : "purchase";
  const t = await getTranslations("form");
  const locale = await getLocale();
  const ref = await getRefData();
  // Tom (2026-12-24): Đại Phát (Mua hàng, Kế toán, Hành chính nhân sự, Sản xuất) first, then FPI; anyone allowed
  // to create requests in a company may choose any of its active departments
  const scopes = session.permissionScopes.filter((s) => s.permission === "request.create");
  const DEPT_ORDER = ["PUR", "ACC", "HR", "PROD"];
  const companies = ref.companies
    .filter((c) => scopes.some((s) => s.companyId === null || s.companyId === c.id))
    .sort((a, b) => (a.code === "DAI_PHAT" ? 0 : 1) - (b.code === "DAI_PHAT" ? 0 : 1));
  const options = companies.flatMap((c) => {
    const short = c.code === "DAI_PHAT" ? "Đại Phát" : c.code;
    const depts = ref.departments.filter((d) => d.company_id === c.id && d.is_active)
      .sort((a, b) => (DEPT_ORDER.indexOf(a.code) + 1 || 99) - (DEPT_ORDER.indexOf(b.code) + 1 || 99));
    return depts.map((d) => ({
      companyId: c.id, departmentId: d.id,
      label: d.code === c.code ? short : `${short} — ${locale === "vi" ? d.name_vi : d.name_en}`,
    }));
  });
  const noSuggest = type === "purchase" ? await requestNoSuggestions(await createClient()) : {};
  return (
    <>
      <PageHeader title={t(`createTitle_${type}`)} description={t("createIntro")} />
      <Card className="max-w-2xl">
        <CardContent>
          <NewRequestForm type={type} options={options} noSuggest={noSuggest} />
        </CardContent>
      </Card>
    </>
  );
}
