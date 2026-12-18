import { getTranslations } from "next-intl/server";
import { LoginForm } from "./login-form";
import { isDemoMode } from "@/lib/env";
import { LanguageSwitcher } from "@/components/shell/language-switcher";
import { getLocale } from "next-intl/server";

const DEMO_ACCOUNTS = [
  ["requester", "Requester (Đại Phát)"], ["pm", "Project Manager → Requester"], ["deputy", "Deputy Director"],
  ["accountant", "Factory Accountant"], ["fm", "Factory Manager"], ["fpiteam", "FPI Team / FC"], ["fpidirector", "FPI Director"],
  ["dpdirector", "Đại Phát Director"], ["storekeeper", "Storekeeper"], ["qc", "Quality Control"], ["viewer", "Viewer"],
  ["auditor", "Auditor"], ["admin", "Admin"], ["superadmin", "Super Admin"],
] as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const t = await getTranslations("auth");
  const tApp = await getTranslations("app");
  const { next } = await searchParams;
  const demo = isDemoMode();
  const locale = await getLocale();
  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-2 text-lg font-semibold text-white">
          <span className="grid size-8 place-items-center rounded-md bg-accent text-sm font-bold text-sidebar">FA</span>
          {tApp("name")}
        </div>
        <div>
          <p className="max-w-md text-2xl font-semibold leading-snug text-white">{tApp("tagline")}</p>
          <p className="mt-3 max-w-md text-sm text-sidebar-muted">SOP-PUR-01 · SOP-PAY-01 · ĐNMH · ĐNTT</p>
        </div>
        <p className="text-xs text-sidebar-muted">© FPI – Đại Phát</p>
      </section>
      <section className="flex flex-col items-center justify-center p-6">
        <div className="mb-6 flex w-full max-w-sm justify-end">
          <LanguageSwitcher current={locale as "vi" | "en"} />
        </div>
        <div className="w-full max-w-sm">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
          <LoginForm next={next} demoAccounts={demo ? DEMO_ACCOUNTS.map(([k, label]) => ({ email: `${k}@fpi-demo.test`, label })) : []} />
        </div>
      </section>
    </main>
  );
}
