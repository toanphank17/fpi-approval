import { getTranslations } from "next-intl/server";
import { requireSession } from "@/server/session";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { ChangePasswordForm } from "./form";

export default async function AccountPage() {
  const session = await requireSession();
  const t = await getTranslations("auth");
  return (
    <>
      <PageHeader title={t("accountTitle")} description={`${session.fullName} · ${session.email}`} />
      <Card className="max-w-md p-5">
        <h2 className="text-base font-semibold">{t("changePassword")}</h2>
        <ChangePasswordForm />
      </Card>
    </>
  );
}
