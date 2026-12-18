import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { BadgeCheck, ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/domain/format";
import { LanguageSwitcher } from "@/components/shell/language-switcher";

export const metadata = { robots: { index: false, follow: false } };

export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("verify");
  const ts = await getTranslations("status");
  const trt = await getTranslations("requestType");
  const locale = (await getLocale()) as "vi" | "en";
  type Row = { request_no: string; request_type: string; revision_no: number; status: string; approved_at: string | null; is_current_revision: boolean };
  let row: Row | null = null;
  if (/^[0-9a-f]{36}$/.test(token)) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("verify_document", { p_token: token });
    row = (data as Row[] | null)?.[0] ?? null;
  }
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between"><p className="text-sm font-semibold text-primary">FPI Approval System</p><LanguageSwitcher current={locale} /></div>
        <h1 className="text-lg font-semibold">{t("title")}</h1>
        {row ? (
          <div className="mt-4">
            <p className="flex items-center gap-2 font-medium text-green-700"><BadgeCheck className="size-5" />{t("valid")}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{t("number")}</dt><dd className="font-medium">{row.request_no} · {trt(row.request_type as "purchase")}</dd>
              <dt className="text-muted-foreground">{t("revision")}</dt><dd>{row.revision_no}</dd>
              <dt className="text-muted-foreground">{t("status")}</dt><dd>{ts(row.status as "approved")}</dd>
              <dt className="text-muted-foreground">{t("approvedAt")}</dt><dd>{formatDateTime(row.approved_at, locale)}</dd>
            </dl>
            <p className={`mt-3 text-sm ${row.is_current_revision ? "text-green-700" : "text-amber-700"}`}>{row.is_current_revision ? t("current") : t("notCurrent")}</p>
          </div>
        ) : (
          <p className="mt-4 flex items-center gap-2 font-medium text-red-700"><ShieldAlert className="size-5" />{t("invalid")}</p>
        )}
        <p className="mt-6 text-xs text-muted-foreground">{t("privacy")}</p>
        <Link href="/login" className="mt-3 inline-block text-sm text-primary hover:underline">→ Login</Link>
      </div>
    </main>
  );
}
