import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LoginForm } from "./login-form";
import { isDemoMode } from "@/lib/env";
import { AuthShell } from "@/components/auth/auth-shell";
import { Alert } from "@/components/ui/misc";

const DEMO_ACCOUNTS = [
  ["requester", "Requester (Đại Phát)"], ["pm", "Project Manager → Requester"], ["deputy", "Deputy Director"],
  ["accountant", "Factory Accountant"], ["fm", "Factory Manager"], ["fpiteam", "FPI Team / FC"], ["fpidirector", "FPI Director"],
  ["dpdirector", "Đại Phát Director"], ["storekeeper", "Storekeeper"], ["qc", "Quality Control"], ["viewer", "Viewer"],
  ["auditor", "Auditor"], ["admin", "Admin"], ["superadmin", "Super Admin"],
] as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string; verified?: string }> }) {
  const t = await getTranslations("auth");
  const { next, error, verified } = await searchParams;
  const demo = isDemoMode();
  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")}>
      {verified ? <Alert tone="success" className="mt-4">{t("emailVerified")}</Alert> : null}
      {error === "link" ? <Alert tone="error" className="mt-4">{t("linkInvalid")}</Alert> : null}
      <LoginForm next={next} demoAccounts={demo ? DEMO_ACCOUNTS.map(([k, label]) => ({ email: `${k}@fpi-demo.test`, label })) : []} />
      <div className="mt-4 flex justify-between text-sm">
        <Link href="/forgot-password" className="text-primary hover:underline">{t("forgotPassword")}</Link>
        <Link href="/signup" className="text-primary hover:underline">{t("createAccount")}</Link>
      </div>
    </AuthShell>
  );
}
