import { getLocale, getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { getRefData } from "@/server/queries";
import { PageHeader } from "@/components/ui/misc";
import { Card, CardContent } from "@/components/ui/card";
import { NewRequestForm } from "./new-request-form";

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const session = await requirePerm("request.create");
  const { type: rawType } = await searchParams;
  const type = rawType === "payment" ? "payment" : "purchase";
  const t = await getTranslations("form");
  const locale = await getLocale();
  const ref = await getRefData();
  // only memberships in companies where the user may create requests
  const scopes = session.permissionScopes.filter((s) => s.permission === "request.create");
  const options = session.memberships
    .filter((m) => scopes.some((s) => s.companyId === null || s.companyId === m.companyId))
    .flatMap((m) => {
      const depts = m.departmentId ? ref.departments.filter((d) => d.id === m.departmentId) : ref.departments.filter((d) => d.company_id === m.companyId);
      return depts.filter((d) => d.is_active).map((d) => ({
        companyId: m.companyId, departmentId: d.id,
        label: `${locale === "vi" ? m.companyName.vi : m.companyName.en} — ${locale === "vi" ? d.name_vi : d.name_en}`,
      }));
    });
  return (
    <>
      <PageHeader title={t(`createTitle_${type}`)} description={t("createIntro")} />
      <Card className="max-w-2xl">
        <CardContent>
          <NewRequestForm type={type} options={options} />
        </CardContent>
      </Card>
    </>
  );
}
