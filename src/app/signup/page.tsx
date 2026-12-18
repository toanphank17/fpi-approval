import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "./form";

export default async function SignUpPage() {
  const t = await getTranslations("auth");
  return (
    <AuthShell title={t("signUpTitle")} subtitle={t("signUpSubtitle")}>
      <SignUpForm />
      <p className="mt-4 text-sm">
        {t("haveAccount")} <Link href="/login" className="text-primary hover:underline">{t("signIn")}</Link>
      </p>
    </AuthShell>
  );
}
