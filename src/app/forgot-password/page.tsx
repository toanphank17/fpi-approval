import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "./form";

export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth");
  return (
    <AuthShell title={t("forgotTitle")} subtitle={t("forgotSubtitle")}>
      <ForgotPasswordForm />
      <p className="mt-4 text-sm"><Link href="/login" className="text-primary hover:underline">{t("backToSignIn")}</Link></p>
    </AuthShell>
  );
}
