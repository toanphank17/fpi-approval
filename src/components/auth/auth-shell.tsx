import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/shell/language-switcher";

/** Two-column frame shared by the sign-in, sign-up and password-reset pages. */
export async function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  const tApp = await getTranslations("app");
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
          <h1 className="text-xl font-semibold">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          {children}
        </div>
      </section>
    </main>
  );
}
